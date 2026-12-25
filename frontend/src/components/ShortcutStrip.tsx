// The board's keyboard shortcuts along the very bottom, with this game's own
// players against their keys. Shown or hidden from the entry bar; the `?`
// overlay (KeyboardHelp.tsx) explains the scheme in full.

import { t } from '../i18n/terms.ts';
import type { Lang } from '../i18n/terms.ts';
import { DISCARD_KEYS, LIABLE_KEYS, WINNER_KEYS } from '../shortcuts.ts';
import type { Seat } from '../types.ts';

interface ShortcutStripProps {
  seats: Seat[];
  lang: Lang;
}

function Shortcut({ keys, does }: { keys: string; does: string }) {
  return (
    <span class="shortcut">
      <kbd class="kbd-key">{keys}</kbd>
      <span class="shortcut-does">{does}</span>
    </span>
  );
}

export function ShortcutStrip({ seats, lang }: ShortcutStripProps) {
  // Only occupied chairs have a live key.
  const perPlayer = (keys: Record<string, number>) =>
    Object.entries(keys).map(([key, chair]) => {
      const seat = seats.find((s) => s.chair === chair);
      return seat && <Shortcut key={key} keys={key.toUpperCase()} does={seat.player.name} />;
    });

  return (
    <div class="shortcut-strip" role="note" aria-label="Keyboard shortcuts">
      <div class="shortcut-group">
        <span class="shortcut-title">{t('win', lang)}</span>
        {perPlayer(WINNER_KEYS)}
      </div>
      <div class="shortcut-group">
        <span class="shortcut-title">{t('discard', lang)} by</span>
        {perPlayer(DISCARD_KEYS)}
        <Shortcut keys="G" does={t('selfPick', lang)} />
      </div>
      <div class="shortcut-group">
        <span class="shortcut-title">{t('bao', lang)}</span>
        <Shortcut keys="B" does="On / off" />
        <span class="shortcut-does">or, on a {t('selfPick', lang)}:</span>
        {perPlayer(LIABLE_KEYS)}
      </div>
      <div class="shortcut-group">
        <Shortcut keys="0–9" does={t('faan', lang)} />
        <Shortcut keys="Enter" does="Record hand" />
        <Shortcut keys="Y" does={`${t('draw', lang)} (records at once)`} />
        <Shortcut keys="P" does={t('penalty', lang)} />
        <Shortcut keys="Esc" does="Clear" />
      </div>
    </div>
  );
}
