// When a game was played, in the browser's own time zone (D33), and for how long.

interface GameTimes {
  started_at: string;
  ended_at: string | null;
}

function dateTime(d: Date): string {
  return `${d.toLocaleDateString()} ${time(d)}`;
}

/** The time of day alone. */
export function time(d: Date): string {
  return d.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
}

/** The start time alone. */
export function gameWhen(game: GameTimes): string {
  return dateTime(new Date(game.started_at));
}

/** Start and end; the end repeats the date only if play ran past midnight. */
export function gameSpan(game: GameTimes): string {
  if (game.ended_at === null) return gameWhen(game);
  const end = new Date(game.ended_at);
  const sameDay = end.toDateString() === new Date(game.started_at).toDateString();
  return `${gameWhen(game)} – ${sameDay ? time(end) : dateTime(end)}`;
}

/** Milliseconds between two API timestamps, never negative. */
export function elapsed(from: string, to: string): number {
  return Math.max(0, new Date(to).getTime() - new Date(from).getTime());
}

/** A length of time to the nearest minute, e.g. "42 min" or "1h 5m". */
export function formatDuration(ms: number): string {
  const minutes = Math.max(0, Math.round(ms / 60000));
  if (minutes < 60) return `${minutes} min`;
  return `${Math.floor(minutes / 60)}h ${minutes % 60}m`;
}

/** As formatDuration, but never "0 min". */
export function formatLength(ms: number): string {
  return isNoticeable(ms) ? formatDuration(ms) : 'under a minute';
}

/** Whether a break is long enough to be worth showing: not "0 min". */
export function isNoticeable(ms: number): boolean {
  return Math.round(ms / 60000) > 0;
}
