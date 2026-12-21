import { flux, metro } from '@unbound-app/api';
import { findLyrics, lineAt, fitStatus, type LyricLine } from './lyrics';

type SpotifyActivity = {
  name?: string;
  type?: number;
  application_id?: string;
  details?: string;
  state?: string;
  sync_id?: string;
  party?: { id?: string };
  timestamps?: { start?: number; end?: number };
  assets?: { large_text?: string };
};

type PresenceStoreLike = {
  getActivities?: (userId: string) => SpotifyActivity[] | undefined;
};

type UserStoreLike = {
  getCurrentUser?: () => { id?: string } | undefined;
};

type CustomStatus = {
  text: string;
  emojiId: string;
  emojiName: string;
  expiresAtMs: string;
  createdAtMs: string;
};

type CustomStatusSetting = {
  getSetting(): Partial<CustomStatus> | undefined;
  updateSetting(status: CustomStatus): void;
};

const POLL_MS = 1200;
const PresenceStore = flux.getStore('Presence') as PresenceStoreLike;
const SelfPresenceStore = flux.getStore('SelfPresence') as PresenceStoreLike;
const UserStore = flux.getStore('User') as UserStoreLike;

let timer: ReturnType<typeof setInterval> | undefined;
let controller: AbortController | undefined;
let activeKey = '';
let activeLines: LyricLine[] | null = null;
let busy = false;
let lastText = '';
let originalStatus: Partial<CustomStatus> | undefined;
let statusSetting: CustomStatusSetting | undefined;

function getStatusSetting(): CustomStatusSetting | undefined {
  return metro.findByProps('CustomStatusSetting')?.CustomStatusSetting as CustomStatusSetting | undefined;
}

function readSpotifyActivity(): SpotifyActivity | undefined {
  // SelfPresence is the primary source on mobile. Do not make it depend on
  // UserStore being available: some Unbound builds expose the self activities
  // before the current-user store is ready.
  const userId = UserStore.getCurrentUser?.()?.id;
  const selfActivities = SelfPresenceStore.getActivities?.() ?? [];
  const userActivities = userId ? (PresenceStore.getActivities?.(userId) ?? []) : [];
  const activities = [...selfActivities, ...userActivities];

  const spotify = activities.find(activity => {
    const name = activity?.name?.toLowerCase() ?? '';
    const isSpotify = name === 'spotify' || name.includes('spotify') ||
      (!!userId && activity?.party?.id === `spotify:${userId}`);
    // Discord's LISTENING activity type is 2. Accept this as a fallback
    // because mobile activity payloads may omit Spotify's name/party fields.
    const isListeningTrack = activity?.type === 2 && !!activity?.details;
    return !!activity?.details && (isSpotify || isListeningTrack);
  });

  if (!spotify) {
    logger.warn('[Spotify Lyrics] No matching Spotify activity. Activities:', activities.map(activity => ({
      name: activity?.name,
      type: activity?.type,
      application_id: activity?.application_id,
      details: activity?.details,
      state: activity?.state,
      sync_id: activity?.sync_id,
      party_id: activity?.party?.id,
    })));
  } else {
    logger.info('[Spotify Lyrics] Detected track:', spotify.details, '—', spotify.state ?? '');
  }

  return spotify;
}

function positionOf(activity: SpotifyActivity): number {
  const start = activity.timestamps?.start ?? 0;
  const end = activity.timestamps?.end ?? 0;
  if (!start || !end || end <= start) return 0;
  const now = Date.now();
  const startMs = start < 10_000_000_000 ? start * 1000 : start;
  const endMs = end < 10_000_000_000 ? end * 1000 : end;
  return Math.max(0, Math.min(endMs - startMs, now - startMs));
}

function updateProfileStatus(text: string): void {
  if (!statusSetting || text === lastText) return;
  const current = statusSetting.getSetting?.() ?? {};
  statusSetting.updateSetting({
    text: fitStatus(text),
    emojiId: current.emojiId ?? originalStatus?.emojiId ?? '0',
    emojiName: current.emojiName ?? originalStatus?.emojiName ?? '',
    expiresAtMs: originalStatus?.expiresAtMs ?? '0',
    createdAtMs: String(Date.now()),
  });
  lastText = text;
}

function restoreProfileStatus(): void {
  if (!statusSetting || !originalStatus) return;
  statusSetting.updateSetting({
    text: originalStatus.text ?? '',
    emojiId: originalStatus.emojiId ?? '0',
    emojiName: originalStatus.emojiName ?? '',
    expiresAtMs: originalStatus.expiresAtMs ?? '0',
    createdAtMs: originalStatus.createdAtMs ?? String(Date.now()),
  });
  lastText = '';
}

async function poll(): Promise<void> {
  if (busy) return;

  const activity = readSpotifyActivity();
  if (!activity) {
    controller?.abort();
    controller = undefined;
    activeKey = '';
    activeLines = null;
    return;
  }

  const title = activity.details!;
  const artist = activity.state ?? '';
  const album = activity.assets?.large_text ?? '';
  const duration = Math.max(0, (activity.timestamps?.end ?? 0) - (activity.timestamps?.start ?? 0));
  const key = [activity.sync_id, title, artist, album, duration].join('|');

  if (key !== activeKey) {
    controller?.abort();
    controller = new AbortController();
    activeKey = key;
    activeLines = null;
    busy = true;
    try {
      activeLines = await findLyrics(title, artist, album, duration, controller.signal);
      if (!activeLines) logger.warn(`No synchronized lyrics found for: ${title} — ${artist}`);
    } catch (error) {
      logger.warn('Could not load Spotify lyrics:', error);
    } finally {
      busy = false;
    }
  }

  if (controller?.signal.aborted) return;
  if (!activeLines) {
    logger.warn(`[Spotify Lyrics] No synced lyrics available for: ${title} — ${artist}`);
    return;
  }
  const current = lineAt(activeLines, positionOf(activity));
  if (current?.text) updateProfileStatus(current.text);
  else logger.info(`[Spotify Lyrics] Waiting for first lyric line: ${title}`);
}

export function startLyricsPresence(): void {
  if (timer) return;
  logger.info('[Spotify Lyrics] Plugin start() called; checking Discord stores and Custom Status API.');
  logger.info('[Spotify Lyrics] Store availability:', {
    userStore: !!UserStore,
    selfPresenceStore: !!SelfPresenceStore,
    presenceStore: !!PresenceStore,
    selfGetActivities: typeof SelfPresenceStore.getActivities,
    presenceGetActivities: typeof PresenceStore.getActivities,
  });
  statusSetting = getStatusSetting();
  if (!statusSetting?.getSetting || !statusSetting?.updateSetting) {
    logger.error('[Spotify Lyrics] CustomStatusSetting unavailable; plugin stopped before polling.');
    return;
  }
  originalStatus = { ...(statusSetting.getSetting() ?? {}) };
  logger.info('[Spotify Lyrics] Custom Status API ready; starting Spotify polling.');
  timer = setInterval(() => {
    void poll().catch(error => logger.warn('Spotify lyrics status update failed:', error));
  }, POLL_MS);
  void poll().catch(error => logger.warn('Initial Spotify lyrics lookup failed:', error));
}

export function stopLyricsPresence(): void {
  if (timer) clearInterval(timer);
  timer = undefined;
  controller?.abort();
  controller = undefined;
  activeKey = '';
  activeLines = null;
  busy = false;
  restoreProfileStatus();
  originalStatus = undefined;
  statusSetting = undefined;
}
