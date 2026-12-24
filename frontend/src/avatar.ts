// What a player without an uploaded picture gets: their initials in their own
// color, on whichever tile background that color can be read against.

/** First letters of the first two words, or the first two letters of a single word. */
export function initials(name: string): string {
  const parts = name.trim().split(/\s+/).filter(Boolean);
  const first = parts[0] ?? '';
  const second = parts[1];
  if (parts.length <= 1) return first.slice(0, 2).toUpperCase() || '?';
  return `${first.charAt(0)}${(second ?? '').charAt(0)}`.toUpperCase();
}

const LIGHT = '#f2ead8'; // --tile-bone
const DARK = '#12201b'; // --felt
const MIN_CONTRAST = 3; // WCAG's minimum for large or bold text

/** WCAG relative luminance of a #rrggbb color: 0 is black, 1 is white. */
function luminance(hex: string): number {
  const [r, g, b] = [1, 3, 5].map((i) => {
    const c = parseInt(hex.slice(i, i + 2), 16) / 255;
    return c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
  }) as [number, number, number];
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}

export function contrast(a: string, b: string): number {
  const la = luminance(a);
  const lb = luminance(b);
  return (Math.max(la, lb) + 0.05) / (Math.min(la, lb) + 0.05);
}

/** Bone, like a tile face, unless the player's color is too light to read on it. */
export function initialsBackground(color: string): string {
  return contrast(color, LIGHT) >= MIN_CONTRAST ? LIGHT : DARK;
}
