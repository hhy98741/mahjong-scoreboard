// #/history/game/:id — docs-initial-build/04-frontend.md § Routes, docs-initial-build/06-history-reports.md
// Tier 1 #2: the full hand-by-hand log (reusing the scoreboard's
// HandHistory component) plus a score curve — one line per seated player of
// cumulative points across hands, round boundaries marked.

import { useEffect, useState } from 'preact/hooks';
import { api, ApiError } from '../api.ts';
import { describeHand, HandHistory, signed } from '../components/HandHistory.tsx';
import { ScoreChart } from '../components/ScoreChart.tsx';
import type { ChartGap, ChartSection } from '../components/ScoreChart.tsx';
import { elapsed, formatDuration, gameSpan, isNoticeable } from '../gameTime.ts';
import { roundLabel } from '../i18n/terms.ts';
import type { Lang } from '../i18n/terms.ts';
import { lang } from '../store.ts';
import { gameStatusLabel } from '../types.ts';
import type { GameCurve, GameStatePayload } from '../types.ts';

interface GameDetailProps {
  id: number;
}

// One section per round played. Each point is the score after a hand, so a round
// runs from the previous round's last point to its own last point. Its time runs
// the same way: from when the previous round's last hand was recorded (or the
// game started) to when its own last hand was, less any breaks. A break always
// falls between two hands, so it belongs to exactly one round (D38).
function roundSections(game: GameStatePayload, curve: GameCurve, lang: Lang): ChartSection[] {
  const hands = [...game.hands].reverse(); // the API lists newest first
  const starts = [0, ...curve.round_boundaries.map((hn) => hands.findIndex((h) => h.hand_number === hn))];
  return starts.map((start, i) => {
    const last = (starts[i + 1] ?? hands.length) - 1;
    const startedAt = hands[start - 1]?.created_at ?? game.game.started_at;
    const endedAt = hands[last]!.created_at;
    const paused = game.pauses
      .filter((p) => p.resumed_at !== null && p.paused_at >= startedAt && p.paused_at < endedAt)
      .reduce((sum, p) => sum + elapsed(p.paused_at, p.resumed_at!), 0);
    return {
      from: Math.max(0, start - 1),
      to: last,
      label: roundLabel(hands[start]!.round_wind, lang),
      detail: formatDuration(elapsed(startedAt, endedAt) - paused),
    };
  });
}

// The finished breaks, each in the gap between the hands it came between;
// breaks in the same gap are added together.
function breakGaps(game: GameStatePayload): ChartGap[] {
  const byGap = new Map<number, { names: string[]; ms: number }>();
  for (const p of game.pauses) {
    if (p.resumed_at === null) continue;
    const after = game.hands.filter((h) => h.created_at <= p.paused_at).length - 1;
    const gap = byGap.get(after) ?? { names: [], ms: 0 };
    if (p.note !== null && !gap.names.includes(p.note)) gap.names.push(p.note);
    gap.ms += elapsed(p.paused_at, p.resumed_at);
    byGap.set(after, gap);
  }
  return [...byGap]
    .filter(([, { ms }]) => isNoticeable(ms))
    .sort(([a], [b]) => a - b)
    .map(([after, { names, ms }]) => ({
      after,
      name: names.join(', '),
      detail: names.length > 0 ? formatDuration(ms) : `${formatDuration(ms)} break`,
    }));
}

// The graph's pop-up: what happened on one hand, and where it left everyone.
function HandDetail({ game, handNumber, totals }: { game: GameStatePayload; handNumber: number; totals: Record<string, number> }) {
  const hand = game.hands.find((h) => h.hand_number === handNumber);
  if (!hand) return null;
  const nameOf = (id: number | null): string => game.seats.find((s) => s.player.id === id)?.player.name ?? '';
  return (
    <>
      <div class="hand-detail-title">
        Hand #{hand.hand_number} · {roundLabel(hand.round_wind, lang.value)}
      </div>
      <div>{describeHand(hand, nameOf, lang.value)}</div>
      <table>
        <tbody>
          {game.seats.map(({ player }) => {
            const delta = hand.scores[String(player.id)] ?? 0;
            return (
              <tr key={player.id}>
                <td>
                  <span style={{ color: player.color }}>●</span> {player.name}
                </td>
                <td class={delta === 0 ? 'text-dim' : delta < 0 ? 'negative' : 'positive'}>{signed(delta)}</td>
                <td>{game.game.starting_points + (totals[String(player.id)] ?? 0)}</td>
              </tr>
            );
          })}
        </tbody>
      </table>
    </>
  );
}

export function GameDetail({ id }: GameDetailProps) {
  const [game, setGame] = useState<GameStatePayload | null>(null);
  const [curve, setCurve] = useState<GameCurve | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let cancelled = false;
    setGame(null);
    setCurve(null);
    setError(null);

    Promise.all([api.game(id), api.gameCurve(id)])
      .then(([g, c]) => {
        if (cancelled) return;
        setGame(g);
        setCurve(c);
      })
      .catch((err: unknown) => {
        if (!cancelled) setError(err instanceof ApiError ? err.message : 'Failed to load game.');
      });

    return () => {
      cancelled = true;
    };
  }, [id]);

  return (
    <div class="history-page">
      <header class="top-toolbar">
        <h1>{game?.game.name ?? `Game #${id}`}</h1>
      </header>

      <div class="history-body">
        {error && <p class="form-error">{error}</p>}
        {!error && !game && <p class="text-dim">Loading…</p>}

        {game && (
          <>
            <p class="text-dim">
              {gameSpan(game.game)} · {game.game.player_count} players · {gameStatusLabel(game.game.status)}
            </p>

            {curve && curve.points.length > 0 && (
              <section class="chart-section">
                <h2>Score curve</h2>
                <ScoreChart
                  series={curve.players.map((p) => ({
                    id: p.id,
                    name: p.name,
                    color: p.color,
                    points: curve.points.map((pt) => game.game.starting_points + (pt.totals[String(p.id)] ?? 0)),
                  }))}
                  sections={roundSections(game, curve, lang.value)}
                  gaps={breakGaps(game)}
                  baseline={game.game.starting_points}
                  renderDetail={(i) => {
                    const point = curve.points[i];
                    return point && <HandDetail game={game} handNumber={point.hand_number} totals={point.totals} />;
                  }}
                />
                <div class="chart-legend">
                  {curve.players.map((p) => (
                    <span key={p.id}>
                      <span style={{ color: p.color }}>●</span> {p.name}
                    </span>
                  ))}
                </div>

                <div class="table-scroll">
                  <table class="curve-table">
                    <thead>
                      <tr>
                        <th>Hand</th>
                        {curve.players.map((p) => (
                          <th key={p.id}>
                            {p.name}
                          </th>
                        ))}
                      </tr>
                    </thead>
                    <tbody>
                      {curve.points.map((pt) => (
                        <tr key={pt.hand_number}>
                          <td>#{pt.hand_number}</td>
                          {curve.players.map((p) => (
                            <td key={p.id}>{game.game.starting_points + (pt.totals[String(p.id)] ?? 0)}</td>
                          ))}
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </section>
            )}

            <HandHistory hands={game.hands} seats={game.seats} pauses={game.pauses} lang={lang.value} />
          </>
        )}
      </div>
    </div>
  );
}
