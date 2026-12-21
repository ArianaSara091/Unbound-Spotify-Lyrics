import { startLyricsPresence, stopLyricsPresence } from './presence';

export function start(): void {
  startLyricsPresence();
}

export function stop(): void {
  stopLyricsPresence();
}
