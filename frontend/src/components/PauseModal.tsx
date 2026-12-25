// Covers the board while the game is paused (D38). The break itself lives on the
// server, so a reload comes straight back here; only the unsent note is local.
// No backdrop or Esc dismissal: play resumes only on purpose.

import { useEffect, useRef, useState } from 'preact/hooks';
import { api, ApiError } from '../api.ts';
import { elapsed, time } from '../gameTime.ts';
import { currentGame } from '../store.ts';
import type { GameStatePayload, Pause } from '../types.ts';

interface PauseModalProps {
  gameId: number;
  pause: Pause;
  onEndGame: () => void; // asks for confirmation first
}

/** "4:07", or "1:04:07" from an hour up. */
function clock(ms: number): string {
  const total = Math.floor(ms / 1000);
  const pad = (n: number): string => String(n).padStart(2, '0');
  const hours = Math.floor(total / 3600);
  const minutes = Math.floor(total / 60) % 60;
  return `${hours > 0 ? `${hours}:${pad(minutes)}` : minutes}:${pad(total % 60)}`;
}

export function PauseModal({ gameId, pause, onEndGame }: PauseModalProps) {
  const draftKey = `pause-note-${pause.id}`;
  const [note, setNote] = useState(() => sessionStorage.getItem(draftKey) ?? '');
  const [now, setNow] = useState(() => new Date().toISOString());
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const card = useRef<HTMLDivElement>(null);
  useEffect(() => card.current?.focus(), []);
  useEffect(() => {
    const timer = setInterval(() => setNow(new Date().toISOString()), 1000);
    return () => clearInterval(timer);
  }, []);

  // Either way back to the game: resuming keeps the break, cancelling drops it.
  async function leave(request: () => Promise<GameStatePayload>): Promise<void> {
    setBusy(true);
    setError(null);
    try {
      const updated = await request();
      sessionStorage.removeItem(draftKey);
      currentGame.value = updated;
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'Failed to resume the game.');
      setBusy(false);
    }
  }

  return (
    <div class="modal-backdrop">
      <div class="modal-card pause-card" role="dialog" aria-modal="true" aria-label="Game paused" tabIndex={-1} ref={card}>
        <h2>Game paused</h2>
        <p class="pause-clock">{clock(elapsed(pause.paused_at, now))}</p>
        <p class="text-dim">Since {time(new Date(pause.paused_at))}</p>
        <div class="field">
          <label for="pause-note">What for? (optional)</label>
          <input
            id="pause-note"
            value={note}
            maxLength={100}
            placeholder="Dinner"
            onInput={(e) => {
              const value = (e.target as HTMLInputElement).value;
              setNote(value);
              sessionStorage.setItem(draftKey, value);
            }}
          />
        </div>
        {error && <div class="entry-error">{error}</div>}
        <div class="modal-actions">
          <button type="button" disabled={busy} onClick={onEndGame}>
            End game
          </button>
          <button
            type="button"
            disabled={busy}
            title="Carry on as if the game was never paused"
            onClick={() => void leave(() => api.cancelPause(gameId))}
          >
            Cancel pause
          </button>
          <button type="button" class="primary-btn" disabled={busy} onClick={() => void leave(() => api.resumeGame(gameId, note))}>
            Resume game
          </button>
        </div>
      </div>
    </div>
  );
}
