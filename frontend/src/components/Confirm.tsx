// Generic confirmation dialog. Used by deleting a hand ("always names what it will
// remove and confirms first" — docs-initial-build/04-frontend.md § Entry area) and by
// End game.

import { useLayoutEffect, useRef } from 'preact/hooks';

interface ConfirmProps {
  message: string;
  warning?: string; // consequence, on its own line; also makes Cancel the default button
  confirmLabel?: string;
  cancelLabel?: string;
  danger?: boolean;
  onConfirm: () => void;
  onCancel: () => void;
}

export function Confirm({ message, warning, confirmLabel = 'Confirm', cancelLabel = 'Cancel', danger, onConfirm, onCancel }: ConfirmProps) {
  // The autofocus attribute is ignored once the page already has focus, which
  // it does after the click that opened this dialog. Layout effect, so no
  // keypress can land before focus moves.
  const cancelButton = useRef<HTMLButtonElement>(null);
  useLayoutEffect(() => {
    if (warning) cancelButton.current?.focus();
  }, []);

  return (
    <div class="modal-backdrop" onClick={onCancel}>
      <div class="modal-card confirm-card" onClick={(e) => e.stopPropagation()}>
        <p class="confirm-message">{message}</p>
        {warning && <p class="confirm-warning">{warning}</p>}
        <div class="modal-actions">
          <button type="button" ref={cancelButton} onClick={onCancel}>
            {cancelLabel}
          </button>
          <button type="button" class={danger ? 'danger-btn' : 'primary-btn'} onClick={onConfirm} autoFocus={!warning}>
            {confirmLabel}
          </button>
        </div>
      </div>
    </div>
  );
}
