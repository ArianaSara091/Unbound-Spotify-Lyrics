import { flux } from '@unbound-app/api';
import { startLyricsPresence, stopLyricsPresence } from './presence';

export function start(): void {
  startLyricsPresence();
}

export function stop(): void {
  stopLyricsPresence();
  flux.dispatch({ type: 'LOCAL_ACTIVITY_UPDATE', activity: null, socketId: 'spotify-lyrics-status' });
}
