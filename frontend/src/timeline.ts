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

/** Finished breaks taken once exactly `count` of these hands had been recorded. */
function breaksAfter(count: number, hands: Hand[], pauses: Pause[]): Pause[] {
  return pauses.filter((p) => p.resumed_at !== null && hands.filter((h) => h.created_at <= p.paused_at).length === count);
}

/**
 * How long each hand took, by hand id: the time since the one before it was
 * recorded (or the game started), less any breaks. Only the moment a hand is
 * recorded is stored, so this includes shuffling and dealing.
 */
export function handLengths({ game, hands: newestFirst, pauses }: GameStatePayload): Map<number, number> {
  const hands = [...newestFirst].reverse();
  return new Map(
    hands.map((hand, i) => {
      const paused = breaksAfter(i, hands, pauses).reduce((sum, p) => sum + elapsed(p.paused_at, p.resumed_at!), 0);
      return [hand.id, Math.max(0, elapsed(hands[i - 1]?.created_at ?? game.started_at, hand.created_at) - paused)];
    })
  );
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
    for (const pause of breaksAfter(i, hands, pauses)) {
      play(pause.paused_at, 0);
      const ms = elapsed(pause.paused_at, pause.resumed_at!);
      if (isNoticeable(ms)) {
        const from = x;
        x += Math.min(ms / 60000, MAX_STRETCH_MIN);
        line.breaks.push({ from, to: x, pause, ms, cut: ms / 60000 > MAX_STRETCH_MIN });
      }
      clock = pause.resumed_at!;
    }
    const hand = hands[i];
    if (!hand) break; // only a break after the last hand can come here
    const breakWidth = line.breaks.filter((b) => b.from >= before).reduce((sum, b) => sum + b.to - b.from, 0);
    play(hand.created_at, Math.max(0, MIN_HAND_MIN - (x - before - breakWidth)));
    line.handAt.push(x);
  }
  return line;
}
