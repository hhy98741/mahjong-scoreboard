// The board's per-player keys: one keyboard row per question, each mapping a
// key to a chair (0=East 1=South 2=West 3=North).

export const WINNER_KEYS: Record<string, number> = { q: 0, w: 1, e: 2, r: 3 };
export const DISCARD_KEYS: Record<string, number> = { a: 0, s: 1, d: 2, f: 3 };
export const LIABLE_KEYS: Record<string, number> = { z: 0, x: 1, c: 2, v: 3 };
