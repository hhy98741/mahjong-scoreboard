// A row of seated-player buttons with avatars, used for the winner,
// discarder and 包 liable-player pickers in EntryBar.tsx — one click each,
// not a <select> (docs-initial-build/04-frontend.md § Entry area).

import { initials, initialsBackground } from '../avatar.ts';
import type { Seat } from '../types.ts';

interface PlayerPickerProps {
  seats: Seat[];
  exclude?: number | null;
  value: number | null;
  onSelect: (playerId: number) => void;
  label?: string;
}

export function PlayerPicker({ seats, exclude, value, onSelect, label }: PlayerPickerProps) {
  const ordered = [...seats].sort((a, b) => a.chair - b.chair);
  return (
    <div class="player-picker" role="group" aria-label={label}>
      {ordered
        .filter((seat) => seat.player.id !== exclude)
        .map((seat) => {
          const isDefault = seat.player.avatar_url === '/default.svg';
          return (
            <button
              type="button"
              key={seat.player.id}
              class={`player-btn${value === seat.player.id ? ' selected' : ''}`}
              aria-pressed={value === seat.player.id}
              style={{ '--player-color': seat.player.color } as Record<string, string>}
              onClick={() => onSelect(seat.player.id)}
            >
              <span class="player-btn-avatar">
                <img src={seat.player.avatar_url} alt="" />
                {isDefault && (
                  <span class="player-btn-initials" style={{ background: initialsBackground(seat.player.color) }}>
                    {initials(seat.player.name)}
                  </span>
                )}
              </span>
              <span class="player-btn-name">{seat.player.name}</span>
            </button>
          );
        })}
    </div>
  );
}
