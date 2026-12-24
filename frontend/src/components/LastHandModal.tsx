// Shown when the hand that finishes the fourth round is recorded. The points
// stay hidden until the table accepts that hand, so a mis-entry can be undone
// without revealing the result (D32). No backdrop or Esc dismissal, and neither
// button takes focus: the Enter that recorded the hand must not also accept it.

import { useEffect, useRef } from 'preact/hooks';
import type { Lang } from '../i18n/terms.ts';
import type { Hand, Seat } from '../types.ts';
import { describeHand } from './HandHistory.tsx';

interface LastHandModalProps {
  hand: Hand;
  seats: Seat[];
  lang: Lang;
  busy: boolean;
  error: string | null;
  onUndo: () => void;
  onAccept: () => void;
}

export function LastHandModal({ hand, seats, lang, busy, error, onUndo, onAccept }: LastHandModalProps) {
  const card = useRef<HTMLDivElement>(null);
  useEffect(() => card.current?.focus(), []);

  const nameOf = (id: number | null): string => (id === null ? '' : (seats.find((s) => s.player.id === id)?.player.name ?? `#${id}`));

  return (
    <div class="modal-backdrop">
      <div class="modal-card last-hand-card" role="dialog" aria-modal="true" aria-label="Last hand played" tabIndex={-1} ref={card}>
        <h2>Last hand played</h2>
        <p class="last-hand-summary">
          <span class="hand-number">#{hand.hand_number}</span>
          {describeHand(hand, nameOf, lang, false)}
        </p>
        <p class="confirm-message">All four rounds are done. If this hand is right, end the game to see the final standings.</p>
        {error && <div class="entry-error">{error}</div>}
        <div class="modal-actions">
          <button type="button" disabled={busy} onClick={onUndo}>
            Undo last hand
          </button>
          <button type="button" class="primary-btn" disabled={busy} onClick={onAccept}>
            End game
          </button>
        </div>
      </div>
    </div>
  );
}
