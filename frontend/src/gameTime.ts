// When a game was played, in the browser's own time zone (D33), and for how long.

interface GameTimes {
  started_at: string;
  ended_at: string | null;
}

function dateTime(d: Date): string {
  return `${d.toLocaleDateString()} ${time(d)}`;
}

function time(d: Date): string {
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

/** Time between two API timestamps, e.g. "42 min" or "1h 5m". */
export function duration(from: string, to: string): string {
  const ms = new Date(to).getTime() - new Date(from).getTime();
  const minutes = Math.max(0, Math.round(ms / 60000));
  if (minutes < 60) return `${minutes} min`;
  return `${Math.floor(minutes / 60)}h ${minutes % 60}m`;
}
