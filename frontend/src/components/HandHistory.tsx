// Beneath the standings, scrolling independently. Newest first — the API
// already sorts descending, so no client-side sort. docs-initial-build/04-frontend.md
// § Hand history. Each hand's points always show; only running totals are secret
// during play (D31). `onEdit` is passed only while hands can be corrected (D36).

import { faanLabel, t } from '../i18n/terms.ts';
import type { Lang } from '../i18n/terms.ts';
import { elapsed, formatLength, time } from '../gameTime.ts';
import { handLengths } from '../timeline.ts';
import type { GameStatePayload, Hand } from '../types.ts';

interface HandHistoryProps {
  payload: GameStatePayload;
  lang: Lang;
  onEdit?: (hand: Hand) => void;
}

export function HandHistory({ payload, lang, onEdit }: HandHistoryProps) {
  const { hands, seats, pauses } = payload;
  const lengths = handLengths(payload);
  const playerById = new Map(seats.map((s) => [s.player.id, s.player]));
  const nameOf = (id: number | null): string => (id === null ? '' : (playerById.get(id)?.name ?? `#${id}`));

  // Finished breaks, newest first like the hands, each between the two hands it
  // came between (D38). `after` is the hand before it, or null at the start.
  const breaksAfter = (after: Hand | null) =>
    pauses
      .filter((p) => p.resumed_at !== null && (hands.find((h) => h.created_at <= p.paused_at) ?? null) === after)
      .reverse()
      .map((p) => (
        <li class="break-row" key={`break-${p.id}`}>
          <span>
            {p.note ?? 'Break'} · {formatLength(elapsed(p.paused_at, p.resumed_at!))} at {time(new Date(p.paused_at))}
          </span>
        </li>
      ));

  return (
    <div class="hand-history-panel">
      <h2>Hand history</h2>
      <ul class="hand-history-list">
        {hands.map((hand) => [
          ...breaksAfter(hand),
          <li class="hand-row" key={hand.id}>
            <div class="hand-main">
              <span class="hand-number">#{hand.hand_number}</span>
              {describeHand(hand, nameOf, lang)}
              <div class="hand-deltas">
                {seats.map((seat) => {
                  const delta = hand.scores[String(seat.player.id)] ?? 0;
                  return (
                    <span key={seat.player.id} class={delta < 0 ? 'negative' : 'positive'} style={{ marginRight: '0.7em' }}>
                      {seat.player.name} {signed(delta)}
                    </span>
                  );
                })}
              </div>
            </div>
            <span class="hand-length">{formatLength(lengths.get(hand.id)!)}</span>
            {onEdit && (
              <button type="button" class="hand-edit-btn" aria-label={`Edit hand ${hand.hand_number}`} onClick={() => onEdit(hand)}>
                Edit
              </button>
            )}
          </li>,
        ])}
        {breaksAfter(null)}
      </ul>
    </div>
  );
}

/** Points won or lost, always with a sign: "+48", "−16", "+0". */
export function signed(points: number): string {
  return `${points < 0 ? '−' : '+'}${Math.abs(points)}`;
}

export function describeHand(hand: Hand, nameOf: (id: number | null) => string, lang: Lang) {
  if (hand.outcome === 'draw') {
    return <span>{t('draw', lang)}</span>;
  }

  if (hand.outcome === 'penalty') {
    return (
      <span>
        {t('penalty', lang)} {nameOf(hand.offender_player_id)}{' '}
        {hand.penalty_per_player === 0 ? '(no points)' : `pays ${hand.penalty_per_player} each`}
      </span>
    );
  }

  const winner = nameOf(hand.winner_player_id);
  const faan = faanLabel(hand.faan ?? 0, lang);

  if (hand.win_type === 'discard') {
    return (
      <span>
        {winner} {faan} ◂ {t('discard', lang)} {nameOf(hand.discarder_player_id)}
        {hand.liable_player_id !== null && <span class="hand-bao-badge">{t('bao', lang)}</span>}
      </span>
    );
  }

  return (
    <span>
      {winner} {faan} ● {t('selfPick', lang)}
      {hand.liable_player_id !== null && (
        <>
          {' · '}
          <span class="hand-bao-badge">
            {t('bao', lang)} {nameOf(hand.liable_player_id)}
          </span>
        </>
      )}
    </span>
  );
}
