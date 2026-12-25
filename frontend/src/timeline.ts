// Lays a game out along the score graph's x axis in proportion to time (D39).
// Positions are drawn minutes from the start of the game: real minutes, except
// that one very long stretch is shortened and a very quick hand is widened.

import { elapsed, isNoticeable } from './gameTime.ts';
import type { GameStatePayload, Hand, Pause } from './types.ts';

/** Any single stretch longer than this, a break or one hand's play, is cut to it. */
export const MAX_STRETCH_MIN = 30;
/** Keeps hands entered seconds apart from landing on top of each other. */
const MIN_HAND_MIN = 1;

export interface TimelineBreak {
  from: number;
  to: number;
  pause: Pause;
  ms: number; // its real length
  cut: boolean;
}

export interface Timeline {
  hands: Hand[]; // oldest first
  handAt: number[]; // where each hand was recorded
  breaks: TimelineBreak[]; // finished breaks worth showing, in order
  playCuts: number[]; // middles of stretches of play that were shortened
}

export function buildTimeline({ game, hands: newestFirst, pauses }: GameStatePayload): Timeline {
  const hands = [...newestFirst].reverse();
  const line: Timeline = { hands, handAt: [], breaks: [], playCuts: [] };
  let x = 0;
  let clock = game.started_at; // real time reached so far

  function play(until: string, atLeast: number): void {
    const minutes = elapsed(clock, until) / 60000;
    const drawn = Math.max(atLeast, Math.min(minutes, MAX_STRETCH_MIN));
    if (minutes > MAX_STRETCH_MIN) line.playCuts.push(x + drawn / 2);
    x += drawn;
    clock = until;
  }

  for (let i = 0; i <= hands.length; i++) {
    const before = x;
    // Breaks taken once i hands had been recorded.
    for (const pause of pauses) {
      if (pause.resumed_at === null || hands.filter((h) => h.created_at <= pause.paused_at).length !== i) continue;
      play(pause.paused_at, 0);
      const ms = elapsed(pause.paused_at, pause.resumed_at);
      if (isNoticeable(ms)) {
        const from = x;
        x += Math.min(ms / 60000, MAX_STRETCH_MIN);
        line.breaks.push({ from, to: x, pause, ms, cut: ms / 60000 > MAX_STRETCH_MIN });
      }
      clock = pause.resumed_at;
    }
    const hand = hands[i];
    if (!hand) break; // only a break after the last hand can come here
    const breakWidth = line.breaks.filter((b) => b.from >= before).reduce((sum, b) => sum + b.to - b.from, 0);
    play(hand.created_at, Math.max(0, MIN_HAND_MIN - (x - before - breakWidth)));
    line.handAt.push(x);
  }
  return line;
}
