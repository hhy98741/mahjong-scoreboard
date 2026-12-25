// #/game/:id — the main screen. docs-initial-build/04-frontend.md § The Scoreboard.

import { useEffect, useState } from 'preact/hooks';
import { Confirm } from '../components/Confirm.tsx';
import { EditHandModal } from '../components/EditHandModal.tsx';
import { EntryBar } from '../components/EntryBar.tsx';
import { HandHistory } from '../components/HandHistory.tsx';
import { PauseModal } from '../components/PauseModal.tsx';
import { SeatingDiamond } from '../components/SeatingDiamond.tsx';
import { Standings } from '../components/Standings.tsx';
import { api, ApiError } from '../api.ts';
import { navigate } from '../router.ts';
import { WinnerPodium } from '../components/WinnerPodium.tsx';
import { currentGame, lang } from '../store.ts';

interface ScoreboardProps {
  id: number;
}

export function Scoreboard({ id }: ScoreboardProps) {
  const [error, setError] = useState<string | null>(null);
  const [endConfirmOpen, setEndConfirmOpen] = useState(false);
  const [ending, setEnding] = useState(false);
  const [editingId, setEditingId] = useState<number | null>(null);
  // Totals stay hidden during play, like chips in a drawer (D31). Deliberately
  // not persisted: every visit to the board starts hidden.
  const [peeking, setPeeking] = useState(false);
  // Whether a completed game may show its result. True for a game that was
  // already complete when opened; false once we have seen it running, so the
  // hand that completes it waits for the table to accept it (D32).
  const [revealed, setRevealed] = useState(true);
  // The podium shows once, as the game ends on this board; never for a game
  // that was already over when opened (D37).
  const [celebrating, setCelebrating] = useState(false);

  useEffect(() => {
    let cancelled = false;
    currentGame.value = null;
    setError(null);
    setPeeking(false);
    setEditingId(null);
    setCelebrating(false);
    setRevealed(true);

    // Every read replaces the store wholesale — never patched locally
    // (docs-initial-build/04-frontend.md § State discipline).
    api.game(id).then(
      (payload) => {
        if (!cancelled) currentGame.value = payload;
      },
      (err: unknown) => {
        if (cancelled) return;
        if (err instanceof ApiError && err.status === 404) {
          navigate('#/');
        } else {
          setError(err instanceof ApiError ? err.message : 'Failed to load game.');
        }
      }
    );

    return () => {
      cancelled = true;
    };
  }, [id]);

  const payload = currentGame.value;
  const isRunning = payload?.game.id === id && !payload.state.is_complete;
  useEffect(() => {
    if (isRunning) setRevealed(false);
  }, [isRunning]);

  if (error) {
    return <div class="centered-page form-error">{error}</div>;
  }
  if (!payload || payload.game.id !== id) {
    return <div class="centered-page">Loading…</div>;
  }

  // An early finish was already confirmed in its own dialog; only a game that
  // ran out its four rounds has a last hand to accept.
  const awaitingReveal = payload.state.is_complete && payload.game.status === 'completed' && !revealed;
  const isOver = !awaitingReveal && (payload.state.is_complete || payload.game.status !== 'in_progress');
  const showPoints = isOver || peeking;
  // Hands can be corrected only while the game runs (D36); the server agrees.
  const canEdit = payload.game.status === 'in_progress';
  // The hand that completed a game stays correctable until it is accepted (D40).
  const editingHand = canEdit || awaitingReveal ? (payload.hands.find((h) => h.id === editingId) ?? null) : null;

  const openPause = payload.pauses.find((p) => p.resumed_at === null) ?? null;

  // Manual early finish (menu bar -> End game). "abandoned", not
  // "completed" — bin/verify.php asserts completed => replay says complete,
  // and a manual stop is by definition before that (.claude/memory).
  async function endGame(): Promise<void> {
    setEndConfirmOpen(false);
    setEnding(true);
    try {
      const ended = await api.endGame(id, 'abandoned');
      currentGame.value = ended;
      setCelebrating(ended.hands.length > 0);
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'Failed to end game.');
    } finally {
      setEnding(false);
    }
  }

  return (
    <div class="scoreboard-page">
      <header class="scoreboard-menu">
        <span class="game-name">{payload.game.name ?? `Game #${payload.game.id}`}</span>
        <nav>
          {!isOver && (
            <button type="button" aria-pressed={peeking} onClick={() => setPeeking(!peeking)}>
              {peeking ? 'Hide points' : 'Show points'}
            </button>
          )}
          <button disabled={payload.game.status !== 'in_progress' || ending} onClick={() => setEndConfirmOpen(true)}>
            End game
          </button>
        </nav>
      </header>

      <div class="diamond-region">
        <SeatingDiamond
          seats={payload.seats}
          playerCount={payload.game.player_count}
          dealerWindIndex={payload.state.dealer_wind_index}
          roundWind={payload.state.round_wind}
          dealInRound={payload.state.deal_in_round}
          lang={lang.value}
        />
      </div>

      <div class="right-region">
        <Standings
          seats={payload.seats}
          hands={payload.hands}
          startingPoints={payload.game.starting_points}
          isOver={isOver}
          showPoints={showPoints}
        />
        <HandHistory
          payload={payload}
          lang={lang.value}
          onEdit={canEdit ? (hand) => setEditingId(hand.id) : undefined}
        />
      </div>

      <div class="entry-region">
        <EntryBar
          payload={payload}
          lang={lang.value}
          awaitingReveal={awaitingReveal}
          onReveal={() => {
            setRevealed(true);
            setCelebrating(true);
          }}
          onEditHand={(hand) => setEditingId(hand.id)}
          dialogOpen={editingHand !== null || celebrating || openPause !== null}
        />
      </div>

      {editingHand && (
        <EditHandModal
          key={editingHand.id}
          hand={editingHand}
          payload={payload}
          lang={lang.value}
          onClose={() => setEditingId(null)}
        />
      )}

      {openPause && (
        <PauseModal key={openPause.id} gameId={id} pause={openPause} onEndGame={() => setEndConfirmOpen(true)} />
      )}

      {celebrating && isOver && (
        <WinnerPodium seats={payload.seats} startingPoints={payload.game.starting_points} onClose={() => setCelebrating(false)} />
      )}

      {endConfirmOpen && (
        <Confirm
          message={`End this game now? The game and its scores stay recorded, but it will be marked as ended early rather than completed.${
            openPause ? ' It will count as having ended when this break started.' : ''
          }`}
          confirmLabel="End game"
          danger
          onConfirm={() => void endGame()}
          onCancel={() => setEndConfirmOpen(false)}
        />
      )}
    </div>
  );
}
