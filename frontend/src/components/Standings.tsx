// While the game is running: ranked by hands won, with points hidden unless
// the table peeks. Once it is over: ranked by net points (D13, D31).
// FLIP transition on rank change.
// docs-initial-build/04-frontend.md § Standings.

import { useLayoutEffect, useRef } from 'preact/hooks';
import type { Hand, Seat } from '../types.ts';

interface StandingsProps {
  seats: Seat[];
  hands: Hand[];
  startingPoints: number;
  isOver: boolean;
  showPoints: boolean;
}

interface Row {
  seat: Seat;
  handsWon: number;
  rank: number;
}

function rankRows(seats: Seat[], hands: Hand[], isOver: boolean): Row[] {
  const rows = seats.map((seat) => ({
    seat,
    handsWon: hands.filter((h) => h.outcome === 'win' && h.winner_player_id === seat.player.id).length,
  }));

  // Stable sorts keep chair order for ties (seats already arrives
  // chair-ordered) — breaking a hands-won tie on points would leak them.
  if (isOver) {
    return rows.sort((a, b) => b.seat.total - a.seat.total).map((r) => ({ ...r, rank: r.seat.rank }));
  }
  // Dense, like the API's points rank: ties share a rank, no gaps after.
  const distinct = [...new Set(rows.map((r) => r.handsWon))].sort((a, b) => b - a);
  return rows.sort((a, b) => b.handsWon - a.handsWon).map((r) => ({ ...r, rank: distinct.indexOf(r.handsWon) + 1 }));
}

function initials(name: string): string {
  const parts = name.trim().split(/\s+/).filter(Boolean);
  const first = parts[0] ?? '';
  const second = parts[1];
  if (parts.length <= 1) return first.slice(0, 2).toUpperCase() || '?';
  return `${first.charAt(0)}${(second ?? '').charAt(0)}`.toUpperCase();
}

export function Standings({ seats, hands, startingPoints, isOver, showPoints }: StandingsProps) {
  const ordered = rankRows(seats, hands, isOver);

  const rowEls = useRef(new Map<number, HTMLLIElement>());
  const prevTops = useRef(new Map<number, number>());

  useLayoutEffect(() => {
    const nextTops = new Map<number, number>();
    for (const [id, el] of rowEls.current) {
      nextTops.set(id, el.getBoundingClientRect().top);
    }

    for (const [id, el] of rowEls.current) {
      const prevTop = prevTops.current.get(id);
      const nextTop = nextTops.get(id);
      if (prevTop === undefined || nextTop === undefined) continue;
      const delta = prevTop - nextTop;
      if (delta === 0) continue;

      el.style.transition = 'none';
      el.style.transform = `translateY(${delta}px)`;
      requestAnimationFrame(() => {
        el.style.transition = 'transform 0.4s ease';
        el.style.transform = '';
      });
    }

    prevTops.current = nextTops;
  });

  return (
    <div class="standings-panel">
      <h2 class="standings-heading">
        <span>{isOver ? 'Final standings' : 'Standings'}</span>
        <span>{showPoints ? 'Hands won (points)' : 'Hands won'}</span>
      </h2>
      <ul class="standings-list">
        {ordered.map(({ seat, handsWon, rank }) => {
          const isDefault = seat.player.avatar_url === '/default.svg';
          return (
            <li
              key={seat.player.id}
              class="standings-row"
              ref={(el) => {
                if (el) rowEls.current.set(seat.player.id, el);
                else rowEls.current.delete(seat.player.id);
              }}
            >
              <span class="standings-rank">{rank}</span>
              <span class="standings-avatar" style={{ '--player-color': seat.player.color } as Record<string, string>}>
                <img src={seat.player.avatar_url} alt="" />
                {isDefault && (
                  <span class="avatar-initials-overlay" style={{ color: seat.player.color }}>
                    {initials(seat.player.name)}
                  </span>
                )}
              </span>
              <span class="standings-name" style={{ color: seat.player.color }}>
                {seat.player.name}
              </span>
              <span class="standings-hands-won">{handsWon}</span>
              {showPoints && (
                <span class={`standings-total ${seat.total < 0 ? 'negative' : 'positive'}`}>({startingPoints + seat.total})</span>
              )}
            </li>
          );
        })}
      </ul>
    </div>
  );
}
