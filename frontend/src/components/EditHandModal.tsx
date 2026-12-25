// Corrects a hand that was entered wrongly, while the game is still running
// (D36). Same rules as EntryBar: 包 on a discard win is always the discarder
// (V11), on a self-pick the liable player must be named. The server replays the
// whole game afterwards, so a changed winner also corrects every later deal.
// The newest hand can also be deleted, for one that was never played (D40).

import { useEffect, useRef, useState } from 'preact/hooks';
import { api, ApiError } from '../api.ts';
import { t } from '../i18n/terms.ts';
import type { Lang } from '../i18n/terms.ts';
import { currentGame } from '../store.ts';
import type { GameStatePayload, Hand, HandRequest, Outcome, WinType } from '../types.ts';
import { Confirm } from './Confirm.tsx';
import { FaanPicker } from './FaanPicker.tsx';
import { PlayerPicker } from './PlayerPicker.tsx';

interface EditHandModalProps {
  hand: Hand;
  payload: GameStatePayload;
  lang: Lang;
  onClose: () => void;
}

const OUTCOMES: Outcome[] = ['win', 'draw', 'penalty'];

export function EditHandModal({ hand, payload, lang, onClose }: EditHandModalProps) {
  const { game, ruleset, seats, hands, state } = payload;

  const [outcome, setOutcome] = useState<Outcome>(hand.outcome);
  const [winnerId, setWinnerId] = useState(hand.winner_player_id);
  const [faan, setFaan] = useState(hand.faan);
  const [winType, setWinType] = useState<WinType | null>(hand.win_type);
  const [discarderId, setDiscarderId] = useState(hand.discarder_player_id);
  const [baoOn, setBaoOn] = useState(hand.liable_player_id !== null);
  const [liableId, setLiableId] = useState(hand.win_type === 'self_pick' ? hand.liable_player_id : null);
  const [offenderId, setOffenderId] = useState(hand.offender_player_id);
  const [pointsEach, setPointsEach] = useState(String(hand.penalty_per_player ?? ruleset.penalty_default));
  const [note, setNote] = useState(hand.note ?? '');
  const [saving, setSaving] = useState(false);
  const [confirmingDelete, setConfirmingDelete] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const card = useRef<HTMLDivElement>(null);
  useEffect(() => card.current?.focus(), []);
  useEffect(() => {
    function onKeyDown(e: KeyboardEvent): void {
      if (e.key !== 'Escape') return;
      if (confirmingDelete) setConfirmingDelete(false);
      else onClose();
    }
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [onClose, confirmingDelete]);

  // With two players the only possible discarder is the other one.
  const soleOpponent = (winner: number | null): number | null =>
    seats.length === 2 && winner !== null ? (seats.find((s) => s.player.id !== winner)?.player.id ?? null) : null;

  function selectWinner(id: number): void {
    setWinnerId(id);
    // Nobody can discard to, or be liable to, themselves (V2, V3).
    if (discarderId === id || discarderId === null) setDiscarderId(soleOpponent(id));
    if (liableId === id) setLiableId(null);
  }

  function selectWinType(type: WinType): void {
    setWinType(type);
    if (type === 'discard' && discarderId === null) setDiscarderId(soleOpponent(winnerId));
  }

  function buildRequest(): HandRequest | null {
    const trimmedNote = note.trim() === '' ? null : note.trim();
    if (outcome === 'draw') return { outcome, note: trimmedNote };
    if (outcome === 'penalty') {
      const points = pointsEach.trim() === '' ? NaN : Number(pointsEach); // 0 is allowed, blank is not
      if (offenderId === null || !Number.isInteger(points) || points < 0) return null;
      return { outcome, offender_player_id: offenderId, penalty_per_player: points, note: trimmedNote };
    }
    if (winnerId === null || faan === null || winType === null) return null;
    const discarder = winType === 'discard' ? discarderId : null;
    if (winType === 'discard' && discarder === null) return null;
    const liable = !baoOn ? null : winType === 'discard' ? discarder : liableId;
    if (baoOn && liable === null) return null;
    return {
      outcome,
      winner_player_id: winnerId,
      faan,
      win_type: winType,
      discarder_player_id: discarder,
      liable_player_id: liable,
      note: trimmedNote,
    };
  }

  const body = buildRequest();

  // The deal passes only when someone other than the dealer wins.
  const dealerId = seats.find((s) => s.chair === hand.dealer_wind_index)?.player.id ?? null;
  const dealPassed = hand.outcome === 'win' && hand.winner_player_id !== dealerId;
  const dealWillPass = outcome === 'win' && winnerId !== dealerId;
  const shiftsLaterDeals = body !== null && dealPassed !== dealWillPass;
  const hasLaterHands = (hands[0]?.hand_number ?? 0) > hand.hand_number;

  async function submit(request: () => Promise<GameStatePayload>): Promise<void> {
    if (saving) return;
    setSaving(true);
    setError(null);
    try {
      currentGame.value = await request();
      onClose();
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'Failed to change the hand.');
      setSaving(false);
    }
  }

  return (
    <>
      <div class="modal-backdrop" onClick={onClose}>
        <div
          class="modal-card edit-hand-card"
          role="dialog"
          aria-modal="true"
          aria-label={`Edit hand ${hand.hand_number}`}
          tabIndex={-1}
          ref={card}
          onClick={(e) => e.stopPropagation()}
        >
          <h2>Edit hand #{hand.hand_number}</h2>

          <div class="field">
            <label>Result</label>
            <div class="edit-hand-options">
              {OUTCOMES.map((o) => (
                <label class="radio-label" key={o}>
                  <input type="radio" name="edit-outcome" checked={outcome === o} onChange={() => setOutcome(o)} />
                  {t(o, lang)}
                </label>
              ))}
            </div>
          </div>

          {outcome === 'win' && (
            <>
              <div class="field">
                <label>Winner</label>
                <PlayerPicker seats={seats} value={winnerId} onSelect={selectWinner} label="Winner" />
              </div>
              <div class="field">
                <label>{t('faan', lang)}</label>
                <FaanPicker minFaan={game.min_faan} maxFaan={game.max_faan} value={faan} onSelect={setFaan} lang={lang} />
              </div>
              <div class="field">
                <label>Won by</label>
                <div class="edit-hand-options">
                  <label class="radio-label">
                    <input type="radio" name="edit-win-type" checked={winType === 'self_pick'} onChange={() => selectWinType('self_pick')} />
                    {t('selfPick', lang)}
                  </label>
                  <label class="radio-label">
                    <input type="radio" name="edit-win-type" checked={winType === 'discard'} onChange={() => selectWinType('discard')} />
                    {t('discard', lang)}
                  </label>
                  <label class="checkbox-label">
                    <input type="checkbox" checked={baoOn} onChange={() => setBaoOn(!baoOn)} />
                    {t('bao', lang)}
                  </label>
                </div>
              </div>
              {winType === 'discard' && (
                <div class="field">
                  <label>Discarded by</label>
                  <PlayerPicker seats={seats} exclude={winnerId} value={discarderId} onSelect={setDiscarderId} label="Discarder" />
                </div>
              )}
              {winType === 'self_pick' && baoOn && (
                <div class="field">
                  <label>Who pays all</label>
                  <PlayerPicker seats={seats} exclude={winnerId} value={liableId} onSelect={setLiableId} label="Liable player" />
                </div>
              )}
            </>
          )}

          {outcome === 'penalty' && (
            <>
              <div class="field">
                <label>Offender</label>
                <PlayerPicker seats={seats} value={offenderId} onSelect={setOffenderId} label="Offender" />
              </div>
              <div class="field">
                <label for="edit-penalty-points">Points each</label>
                <input
                  id="edit-penalty-points"
                  type="number"
                  min={0}
                  step={1}
                  value={pointsEach}
                  onInput={(e) => setPointsEach((e.target as HTMLInputElement).value)}
                />
              </div>
              <div class="field">
                <label for="edit-penalty-note">Note (optional)</label>
                <input id="edit-penalty-note" value={note} onInput={(e) => setNote((e.target as HTMLInputElement).value)} />
              </div>
            </>
          )}

          {shiftsLaterDeals && (
            <p class="edit-hand-notice">
              {state.is_complete
                ? 'With this change the fourth round is not over yet, so the game will carry on.'
                : `This changes whether the deal passed, so the dealer and round ${hasLaterHands ? 'of every later hand ' : ''}will be worked out again.`}
            </p>
          )}
          {error && <div class="entry-error">{error}</div>}

          <div class="modal-actions">
            {!hasLaterHands && (
              <button type="button" class="edit-hand-delete" disabled={saving} onClick={() => setConfirmingDelete(true)}>
                Delete hand
              </button>
            )}
            <button type="button" onClick={onClose}>
              Cancel
            </button>
            <button type="button" class="primary-btn" disabled={body === null || saving} onClick={() => body && void submit(() => api.editHand(game.id, hand.id, body))}>
              Save changes
            </button>
          </div>
        </div>
      </div>
      {confirmingDelete && (
        <Confirm
          message={`Delete hand #${hand.hand_number}? Do this only if it was never played.`}
          warning="This can't be undone."
          confirmLabel="Delete hand"
          danger
          onConfirm={() => {
            setConfirmingDelete(false);
            void submit(() => api.deleteLastHand(game.id));
          }}
          onCancel={() => setConfirmingDelete(false)}
        />
      )}
    </>
  );
}
