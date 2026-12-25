// #/history/game/:id — docs-initial-build/04-frontend.md § Routes, docs-initial-build/06-history-reports.md
// Tier 1 #2: the full hand-by-hand log (reusing the scoreboard's
// HandHistory component) plus a score curve — one line per seated player of
// cumulative points across hands, round boundaries marked.

import { useEffect, useState } from 'preact/hooks';
import { api, ApiError } from '../api.ts';
import { describeHand, HandHistory, signed } from '../components/HandHistory.tsx';
import { ScoreChart } from '../components/ScoreChart.tsx';
import type { ChartSection } from '../components/ScoreChart.tsx';
import { elapsed, formatDuration, formatLength, gameSpan, time } from '../gameTime.ts';
import { roundLabel } from '../i18n/terms.ts';
import type { Lang } from '../i18n/terms.ts';
import { lang } from '../store.ts';
import { buildTimeline, handLengths, MAX_STRETCH_MIN } from '../timeline.ts';
import type { Timeline } from '../timeline.ts';
import { gameStatusLabel } from '../types.ts';
import type { GameCurve, GameStatePayload } from '../types.ts';

interface GameDetailProps {
  id: number;
}

// One section per round played, from the previous round's last hand (or the
// start of the game) to its own last hand. Its time is the same stretch less any
// breaks. A break always falls between two hands, so it belongs to exactly one
// round (D38).
function roundSections(game: GameStatePayload, curve: GameCurve, line: Timeline, lang: Lang): ChartSection[] {
  const { hands, handAt } = line;
  const starts = [0, ...curve.round_boundaries.map((hn) => hands.findIndex((h) => h.hand_number === hn))];
  return starts.map((start, i) => {
    const last = (starts[i + 1] ?? hands.length) - 1;
    const startedAt = hands[start - 1]?.created_at ?? game.game.started_at;
    const endedAt = hands[last]!.created_at;
    const paused = game.pauses
      .filter((p) => p.resumed_at !== null && p.paused_at >= startedAt && p.paused_at < endedAt)
      .reduce((sum, p) => sum + elapsed(p.paused_at, p.resumed_at!), 0);
    return {
      from: handAt[start - 1] ?? 0,
      to: handAt[last]!,
      label: roundLabel(hands[start]!.round_wind, lang),
      detail: formatDuration(elapsed(startedAt, endedAt) - paused),
    };
  });
}

function GameChart({ game, curve }: { game: GameStatePayload; curve: GameCurve }) {
  const start = game.game.starting_points;
  const line = buildTimeline(game);
  const cuts = [...line.playCuts, ...line.breaks.filter((b) => b.cut).map((b) => (b.from + b.to) / 2)];
  return (
    <>
      <ScoreChart
        // Everyone begins level, so the first point is the start of the game.
        xs={[0, ...line.handAt]}
        series={curve.players.map((p) => ({
          id: p.id,
          name: p.name,
          color: p.color,
          points: [start, ...curve.points.map((pt) => start + (pt.totals[String(p.id)] ?? 0))],
        }))}
        sections={roundSections(game, curve, line, lang.value)}
        gaps={line.breaks.map(({ from, to, pause, ms }) => ({
          from,
          to,
          name: pause.note ?? '',
          detail: pause.note === null ? `${formatDuration(ms)} break` : formatDuration(ms),
        }))}
        cuts={cuts}
        baseline={start}
        renderDetail={(i) => {
          const point = curve.points[i - 1];
          return point ? (
            <HandDetail game={game} handNumber={point.hand_number} totals={point.totals} />
          ) : (
            <div class="hand-detail-title">
              Start · {start} each · {time(new Date(game.game.started_at))}
            </div>
          );
        }}
      />
      {cuts.length > 0 && <p class="chart-cut-note">{'//'} Longer than {MAX_STRETCH_MIN} min, so drawn shorter than it was</p>}
    </>
  );
}

// The graph's pop-up: what happened on one hand, and where it left everyone.
function HandDetail({ game, handNumber, totals }: { game: GameStatePayload; handNumber: number; totals: Record<string, number> }) {
  const hand = game.hands.find((h) => h.hand_number === handNumber);
  if (!hand) return null;
  const nameOf = (id: number | null): string => game.seats.find((s) => s.player.id === id)?.player.name ?? '';
  return (
    <>
      <div class="hand-detail-title">
        Hand #{hand.hand_number} · {roundLabel(hand.round_wind, lang.value)} · {time(new Date(hand.created_at))}
      </div>
      <div>{describeHand(hand, nameOf, lang.value)}</div>
      <div class="text-dim">Took {formatLength(handLengths(game).get(hand.id)!)}</div>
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
                <GameChart game={game} curve={curve} />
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

            <HandHistory payload={game} lang={lang.value} />
          </>
        )}
      </div>
    </div>
  );
}
