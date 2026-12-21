import { flux } from '@unbound-app/api';
import { findLyrics, lineAt, fitStatus, type LyricLine } from './lyrics';

type SpotifyActivity = {
  name?: string;
  type?: number;
  application_id?: string;
  details?: string;
  state?: string;
  sync_id?: string;
  timestamps?: { start?: number; end?: number };
  assets?: { large_text?: string };
};

type PresenceStoreLike = {
  getActivities?: (userId: string) => SpotifyActivity[] | undefined;
};

type UserStoreLike = {
  getCurrentUser?: () => { id?: string } | undefined;
};

const SOCKET_ID = 'spotify-lyrics-status';
const POLL_MS = 1500;
const PresenceStore = flux.getStore('Presence') as PresenceStoreLike;
const SelfPresenceStore = flux.getStore('SelfPresence') as PresenceStoreLike;
const UserStore = flux.getStore('User') as UserStoreLike;

let timer: ReturnType<typeof setInterval> | undefined;
let controller: AbortController | undefined;
let activeKey = '';
let activeLines: LyricLine[] | null = null;
let lastText = '';
let lastUpdate = 0;
let busy = false;

function getSpotifyActivity(): SpotifyActivity | undefined {
  const userId = UserStore.getCurrentUser?.()?.id;
  const activities = [
    ...(SelfPresenceStore.getActivities?.() ?? []),
    ...(userId ? PresenceStore.getActivities?.(userId) ?? [] : []),
  ];
  return activities.find(activity =>
    activity && (activity.name?.toLowerCase() === 'spotify' || activity.application_id === 'spotify')
  );
}

function getPosition(activity: SpotifyActivity): { position: number; duration: number } {
  const start = activity.timestamps?.start ?? 0;
  const end = activity.timestamps?.end ?? 0;
  const now = Date.now();
  const duration = Math.max(0, end - start);
  return {
    position: start > 0 ? Math.max(0, Math.min(duration, now - start)) : 0,
    duration,
  };
}

function publish(text: string, activity: SpotifyActivity): void {
  const lyric = fitStatus(text);
  if (lyric === lastText || Date.now() - lastUpdate < 900) return;

  lastText = lyric;
  lastUpdate = Date.now();
  const track = activity.details ?? 'Spotify';
  const artist = activity.state ?? '';

  void flux.dispatch({
    type: 'LOCAL_ACTIVITY_UPDATE',
    socketId: SOCKET_ID,
    activity: {
      application_id: activity.application_id,
      name: 'Spotify',
      type: 2,
      details: lyric,
      state: [artist, track].filter(Boolean).join(' — '),
      timestamps: activity.timestamps,
      flags: 1,
    },
  });
}

function clearPublished(): void {
  if (!lastText) return;
  lastText = '';
  void flux.dispatch({ type: 'LOCAL_ACTIVITY_UPDATE', activity: null, socketId: SOCKET_ID });
}

async function poll(): Promise<void> {
  if (busy) return;
  const activity = getSpotifyActivity();

  if (!activity?.details) {
    controller?.abort();
    controller = undefined;
    activeKey = '';
    activeLines = null;
    clearPublished();
    return;
  }

  const title = activity.details;
  const artist = activity.state ?? '';
  const album = activity.assets?.large_text ?? '';
  const { position, duration } = getPosition(activity);
  const key = [title, artist, album, duration].join('|');

  if (key !== activeKey) {
    controller?.abort();
    controller = new AbortController();
    activeKey = key;
    activeLines = null;
    clearPublished();
    busy = true;
    try {
      activeLines = await findLyrics(title, artist, album, duration, controller.signal);
    } catch (error) {
      logger.warn('Could not load lyrics:', error);
    } finally {
      busy = false;
    }
  }

  if (!activeLines || controller?.signal.aborted) {
    clearPublished();
    return;
  }
  const current = lineAt(activeLines, position);
  if (current?.text) publish(current.text, activity);
  else clearPublished();
}

export function startLyricsPresence(): void {
  if (timer) return;
  // Delay the first lookup until after Discord has finished its initial render.
  timer = setInterval(() => {
    void poll().catch(error => logger.warn('Lyrics status update failed:', error));
  }, POLL_MS);
  void poll().catch(error => logger.warn('Initial lyrics status update failed:', error));
}

export function stopLyricsPresence(): void {
  if (timer) clearInterval(timer);
  timer = undefined;
  controller?.abort();
  controller = undefined;
  activeKey = '';
  activeLines = null;
  busy = false;
  clearPublished();
}
