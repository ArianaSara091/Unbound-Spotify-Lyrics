export interface LyricLine {
  at: number;
  text: string | null;
}

interface LrcLibResult {
  trackName?: unknown;
  artistName?: unknown;
  duration?: unknown;
  instrumental?: unknown;
  syncedLyrics?: unknown;
}

const API = 'https://lrclib.net/api';
const MAX_LRC_LENGTH = 200_000;
const MAX_LINES = 3000;
const MAX_REPLY_BYTES = 2 * 1024 * 1024;
const MAX_STATUS_LENGTH = 128;
// LRC timestamps: [mm:ss.xx]
const TIME = /\[(\d{1,4}):(\d{1,2}(?:\.\d{1,3})?)\]/g;
const cache = new Map<string, LyricLine[] | null>();

export function parseLrc(lrc: string): LyricLine[] {
  const lines: LyricLine[] = [];
  for (const raw of lrc.slice(0, MAX_LRC_LENGTH).split('\n')) {
    const times = [...raw.matchAll(TIME)];
    if (!times.length) continue;
    const text = raw.replace(TIME, '').trim().slice(0, MAX_STATUS_LENGTH * 2);
    for (const [, minutes, seconds] of times) {
      lines.push({
        at: Math.round((Number(minutes) * 60 + Number(seconds)) * 1000),
        text: text === '' || text === '♪' ? null : text,
      });
      if (lines.length >= MAX_LINES) break;
    }
    if (lines.length >= MAX_LINES) break;
  }
  return lines.sort((a, b) => a.at - b.at);
}

function usableLines(song: LrcLibResult | null): LyricLine[] | null {
  if (!song || typeof song.syncedLyrics !== 'string' || !song.syncedLyrics || song.instrumental === true) return null;
  const lines = parseLrc(song.syncedLyrics);
  return lines.filter(line => line.text).length >= 4 ? lines : null;
}

function closestLyrics(results: unknown, seconds: number): LyricLine[] | null {
  if (!Array.isArray(results)) return null;
  const candidates = results
    .slice(0, 50)
    .filter((item): item is LrcLibResult => !!item && typeof item === 'object')
    // Spotify's mobile duration can differ from LRCLIB's recording duration.
    // Keep valid search matches even when the duration differs; rank closest first.
    .sort((a, b) => {
      if (seconds <= 0) return 0;
      const da = typeof a.duration === 'number' ? Math.abs(a.duration - seconds) : Number.MAX_SAFE_INTEGER;
      const db = typeof b.duration === 'number' ? Math.abs(b.duration - seconds) : Number.MAX_SAFE_INTEGER;
      return da - db;
    });

  for (const candidate of candidates) {
    const lines = usableLines(candidate);
    if (lines) return lines;
  }
  return null;
}

async function request(path: string, params: Record<string, string>, signal: AbortSignal): Promise<unknown> {
  const url = new URL(`${API}/${path}`);
  for (const [key, value] of Object.entries(params)) url.searchParams.set(key, value);

  const response = await fetch(url.toString(), { signal });
  if (response.status === 404) return null;
  if (!response.ok) throw new Error(`LRCLIB returned HTTP ${response.status}`);

  const declaredLength = Number(response.headers.get('content-length') ?? 0);
  if (declaredLength > MAX_REPLY_BYTES) throw new Error('LRCLIB response is too large');

  const text = await response.text();
  if (new TextEncoder().encode(text).byteLength > MAX_REPLY_BYTES) throw new Error('LRCLIB response is too large');
  return JSON.parse(text);
}

export async function findLyrics(
  title: string,
  artist: string,
  album: string,
  durationMs: number,
  signal: AbortSignal,
): Promise<LyricLine[] | null> {
  const duration = Math.max(0, Math.round(durationMs / 1000));
  const key = `${title.toLowerCase()}|${artist.toLowerCase()}|${duration}`;
  if (cache.has(key)) return cache.get(key) ?? null;

  let failed = false;
  const ask = async (path: string, params: Record<string, string>) => {
    try {
      return await request(path, params, signal);
    } catch (error) {
      if (!signal.aborted) {
        failed = true;
        logger.warn('LRCLIB request failed:', error);
      }
      return null;
    }
  };

  let lines: LyricLine[] | null = null;
  if (duration > 0) {
    const exact = await ask('get', {
      track_name: title,
      artist_name: artist,
      album_name: album,
      duration: String(duration),
    });
    lines = usableLines(exact as LrcLibResult | null);
  }

  if (!lines && !signal.aborted) {
    const results = await ask('search', { track_name: title, artist_name: artist });
    lines = closestLyrics(results, duration);
  }

  if (signal.aborted || (!lines && failed)) return lines;
  cache.set(key, lines);
  if (cache.size > 60) cache.delete(cache.keys().next().value as string);
  return lines;
}

export function lineAt(lines: LyricLine[] | null, at: number): LyricLine | undefined {
  let current: LyricLine | undefined;
  for (const line of lines ?? []) {
    if (line.at > at) break;
    current = line;
  }
  return current;
}

export function fitStatus(text: string): string {
  if (text.length <= MAX_STATUS_LENGTH) return text;
  let end = MAX_STATUS_LENGTH - 1;
  const last = text.charCodeAt(end - 1);
  if (last >= 0xd800 && last <= 0xdbff) end--;
  return `${text.slice(0, end)}…`;
}

export function clearLyricsCache(): void {
  cache.clear();
}
