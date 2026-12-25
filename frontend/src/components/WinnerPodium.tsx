// The end-of-game reveal (D37): first, second and third on a podium, fourth
// standing beside it, confetti behind. Ties share a step, because ranks come
// from the API dense (1, 1, 2), so fewer steps may be occupied.

import { useEffect, useRef } from 'preact/hooks';
import { initials, initialsBackground } from '../avatar.ts';
import type { Seat } from '../types.ts';
import { Confetti } from './Confetti.tsx';

interface WinnerPodiumProps {
  seats: Seat[];
  startingPoints: number;
  onClose: () => void;
}

const PLACES = [2, 1, 3, 4]; // left to right
const ORDINALS: Record<number, string> = { 1: '1st', 2: '2nd', 3: '3rd', 4: '4th' };

function joinNames(names: string[]): string {
  return names.length < 2 ? (names[0] ?? '') : `${names.slice(0, -1).join(', ')} and ${names[names.length - 1]}`;
}

export function WinnerPodium({ seats, startingPoints, onClose }: WinnerPodiumProps) {
  // Focus the card, not the button: the Enter that ended the game must not
  // also dismiss its result.
  const card = useRef<HTMLDivElement>(null);
  useEffect(() => card.current?.focus(), []);
  useEffect(() => {
    function onKeyDown(e: KeyboardEvent): void {
      if (e.key === 'Escape') onClose();
    }
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [onClose]);

  const winners = seats.filter((s) => s.rank === 1).map((s) => s.player.name);
  const title =
    winners.length === 1 ? `${winners[0]} wins!` : winners.length === seats.length ? "It's a tie!" : `${joinNames(winners)} tie for first!`;

  return (
    <div class="modal-backdrop podium-backdrop">
      <Confetti />
      <div class="modal-card podium-card" role="dialog" aria-modal="true" aria-label="Final result" tabIndex={-1} ref={card}>
        <h2>{title}</h2>
        <div class="podium">
          {PLACES.map((place) => {
            const here = seats.filter((s) => s.rank === place);
            if (here.length === 0) return null;
            return (
              <div class={`podium-place podium-place-${place}`} key={place}>
                <div class="podium-players">
                  {here.map(({ player, total }) => (
                    <div class="podium-player" key={player.id}>
                      <span class="podium-avatar" style={{ borderColor: player.color }}>
                        {player.avatar_url === '/default.svg' ? (
                          <span class="podium-initials" style={{ color: player.color, background: initialsBackground(player.color) }}>
                            {initials(player.name)}
                          </span>
                        ) : (
                          <img src={player.avatar_url} alt="" />
                        )}
                      </span>
                      <span class="podium-name">{player.name}</span>
                      <span class="podium-points">{startingPoints + total}</span>
                    </div>
                  ))}
                </div>
                <div class="podium-step">{ORDINALS[place]}</div>
              </div>
            );
          })}
        </div>
        <div class="modal-actions">
          <button type="button" class="primary-btn" onClick={onClose}>
            See final standings
          </button>
        </div>
      </div>
    </div>
  );
}
