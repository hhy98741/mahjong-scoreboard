// Hand-rolled inline SVG line chart (docs-initial-build/04-frontend.md § Setup: "Charts
// and the diamond are inline SVG" — no charting library). Used for the
// game-detail score curve and the player-detail career chart
// (docs-initial-build/06-history-reports.md #2, #4). Every chart needs a table fallback
// beneath it per that spec — callers render one, this component only draws.

import { useRef, useState } from 'preact/hooks';
import type { ComponentChildren } from 'preact';

interface Series {
  id: number;
  name: string;
  color: string;
  points: number[]; // y-values, one per point
}

// Positions along the x axis are in whatever unit `xs` uses, starting from 0;
// without `xs` that is simply the point's index.

/** A labelled stretch of the x axis, e.g. one round of a game. */
export interface ChartSection {
  from: number; // a dotted line marks every start but the first
  to: number;
  label: string;
  detail: string;
}

/** A stretch during which nothing changed, e.g. a break. Lines run flat across it. */
export interface ChartGap {
  from: number;
  to: number;
  name: string; // may be empty
  detail: string;
}

const AXIS_LABEL_HEIGHT = 13; // keeps the y-axis labels from overlapping
const LABEL_WIDTH = 115; // room for the longest section label, in viewBox units
const GAP_LABEL_ROOM = 18; // extra height for the gap labels under the plot
const GAP_NAME_MAX = 18; // characters

/** Rough width of an 11px label; Chinese characters are about twice as wide. */
function gapLabelWidth(text: string): number {
  return [...text].reduce((sum, ch) => sum + (ch > '\u2e80' ? 11 : 6.2), 10);
}

/**
 * Centers for a row of labels: each as near its wanted center as it can be
 * without overlapping a neighbor or leaving 0..rowWidth. Needs them to fit.
 */
function placeLabels(wanted: number[], widths: number[], rowWidth: number): number[] {
  const centers = [...wanted];
  let edge = 0;
  for (let i = 0; i < centers.length; i++) {
    centers[i] = Math.max(centers[i]!, edge + widths[i]! / 2);
    edge = centers[i]! + widths[i]! / 2;
  }
  edge = rowWidth;
  for (let i = centers.length - 1; i >= 0; i--) {
    centers[i] = Math.min(centers[i]!, edge - widths[i]! / 2);
    edge = centers[i]! - widths[i]! / 2;
  }
  return centers;
}

interface ScoreChartProps {
  series: Series[];
  sections?: ChartSection[]; // left to right
  gaps?: ChartGap[]; // left to right
  xs?: number[]; // ascending position of each point; evenly spaced if absent
  cuts?: number[]; // positions to mark as not drawn to scale
  height?: number;
  // Contents of the pop-up shown while pointing at x position `index`. Without
  // it the chart does not respond to the pointer.
  renderDetail?: (index: number) => ComponentChildren;
  // Reference line + forced-into-domain value: 0 for a cumulative net-points
  // chart (PlayerDetail), starting_points for a single game's absolute score
  // curve (GameDetail) — see D30.
  baseline?: number;
}

export function ScoreChart({ series, sections = [], gaps = [], xs: givenXs, cuts = [], height: plainHeight = 240, baseline = 0, renderDetail }: ScoreChartProps) {
  const width = 800;
  const gapRoom = gaps.length > 0 ? GAP_LABEL_ROOM : 0;
  const height = plainHeight + gapRoom;
  const padding = { top: sections.length > 0 ? 48 : 12, right: 12, bottom: 12 + gapRoom, left: 44 };
  const innerWidth = width - padding.left - padding.right;
  const innerHeight = height - padding.top - padding.bottom;

  const xs = givenXs ?? Array.from({ length: Math.max(1, ...series.map((s) => s.points.length)) }, (_, i) => i);
  const span = Math.max(xs[xs.length - 1] ?? 0, gaps[gaps.length - 1]?.to ?? 0);
  const allValues = series.flatMap((s) => s.points);
  const dataMax = allValues.length > 0 ? Math.max(...allValues, baseline) : baseline;
  const dataMin = allValues.length > 0 ? Math.min(...allValues, baseline) : baseline;
  const range = dataMax - dataMin || 1;

  const xAt = (x: number): number => padding.left + (span === 0 ? 0 : (x / span) * innerWidth);
  const yAt = (v: number): number => padding.top + innerHeight - ((v - dataMin) / range) * innerHeight;

  const baselineY = yAt(baseline);
  // Sits on its line, nudged only when the highest or lowest label is in the way.
  const baselineLabelY = Math.min(Math.max(baselineY, yAt(dataMax) + AXIS_LABEL_HEIGHT), yAt(dataMin) - AXIS_LABEL_HEIGHT);

  const labelX = placeLabels(
    sections.map(({ from, to }) => (xAt(from) + xAt(to)) / 2),
    sections.map(() => LABEL_WIDTH),
    width
  );

  const bands = gaps.map(({ from, to }) => ({ left: xAt(from), right: xAt(to) }));
  const fullLabels = gaps.map(({ name, detail }) => {
    const short = name.length > GAP_NAME_MAX ? `${name.slice(0, GAP_NAME_MAX - 1).trimEnd()}…` : name;
    return short === '' ? detail : `${short} · ${detail}`;
  });
  const namesFit = fullLabels.reduce((sum, l) => sum + gapLabelWidth(l), 0) <= width;
  const gapLabels = namesFit ? fullLabels : gaps.map((g) => g.detail);
  const gapLabelX = placeLabels(
    bands.map(({ left, right }) => (left + right) / 2),
    gapLabels.map(gapLabelWidth),
    width
  );

  // Path steps that keep a line level from point i to the end of the last gap
  // before the next point, so no score seems to move during a break.
  function holdAfter(i: number, value: number): string {
    const last = gaps.filter((g) => g.from >= xs[i]! && (i === xs.length - 1 || g.to <= xs[i + 1]!)).pop();
    return last ? ` L ${xAt(last.to)} ${yAt(value)}` : '';
  }

  // The point nearest the pointer, and where the pointer is inside the wrapper.
  const [hover, setHover] = useState<{ index: number; x: number; y: number; width: number } | null>(null);
  const wrap = useRef<HTMLDivElement>(null);

  function onPointer(e: PointerEvent): void {
    const box = wrap.current?.getBoundingClientRect();
    if (!renderDetail || !box) return;
    const x = e.clientX - box.left;
    const distance = (i: number): number => Math.abs(xAt(xs[i]!) - (x / box.width) * width);
    const index = xs.reduce((best, _, i) => (distance(i) < distance(best) ? i : best), 0);
    setHover({ index, x, y: e.clientY - box.top, width: box.width });
  }

  const hovered = renderDetail && hover && hover.index < xs.length ? hover : null;
  const onRight = hovered !== null && hovered.x > hovered.width / 2;

  return (
    <div
      class="score-chart-wrap"
      ref={wrap}
      onPointerDown={onPointer}
      onPointerMove={onPointer}
      // Lifting a finger also "leaves"; keep the pop-up so it can be read.
      onPointerLeave={(e) => e.pointerType !== 'touch' && setHover(null)}
    >
      <svg viewBox={`0 0 ${width} ${height}`} class="score-chart" role="img" aria-label="Cumulative points chart">
        <line x1={padding.left} y1={baselineY} x2={width - padding.right} y2={baselineY} class="score-chart-zero" />
        {bands.map(({ left, right }, i) => (
          <g key={i} class="score-chart-gap">
            <rect x={left} y={padding.top} width={right - left} height={innerHeight} />
            <line x1={left} y1={padding.top} x2={left} y2={height - padding.bottom} />
            <line x1={right} y1={padding.top} x2={right} y2={height - padding.bottom} />
            <text x={gapLabelX[i]} y={height - 9}>
              {gapLabels[i]}
            </text>
          </g>
        ))}
        {sections.slice(1).map(({ from }) => (
          <line key={from} x1={xAt(from)} y1={padding.top} x2={xAt(from)} y2={height - padding.bottom} class="score-chart-boundary" />
        ))}
        {sections.map(({ from, label, detail }, i) => (
          <text key={from} x={labelX[i]} y={18} class="score-chart-section">
            {label}
            <tspan x={labelX[i]} dy={15} class="score-chart-section-detail">
              {detail}
            </tspan>
          </text>
        ))}
        <text x={4} y={yAt(dataMax) + 4} class="score-chart-axis-label">
          {Math.round(dataMax)}
        </text>
        <text x={4} y={yAt(dataMin) + 4} class="score-chart-axis-label">
          {Math.round(dataMin)}
        </text>
        {baseline !== dataMax && baseline !== dataMin && (
          <text x={4} y={baselineLabelY + 4} class="score-chart-axis-label">
            {baseline}
          </text>
        )}
        {series.map((s) => {
          const d = s.points.map((v, i) => `${i === 0 ? 'M' : 'L'} ${xAt(xs[i]!)} ${yAt(v)}${holdAfter(i, v)}`).join(' ');
          return <path key={s.id} d={d} fill="none" stroke={s.color} stroke-width="2.5" />;
        })}
        {cuts.map((x) => (
          // The usual "//" across the axis where it has been cut short.
          <path key={x} class="score-chart-cut" d={`M ${xAt(x) - 6} ${height - padding.bottom + 6} l 5 -12 m 3 0 l -5 12`} />
        ))}
        {hovered && (
          <g class="score-chart-hover">
            <line x1={xAt(xs[hovered.index]!)} y1={padding.top} x2={xAt(xs[hovered.index]!)} y2={height - padding.bottom} />
            {series.map((s) => {
              const v = s.points[hovered.index];
              return v === undefined ? null : <circle key={s.id} cx={xAt(xs[hovered.index]!)} cy={yAt(v)} r={5} fill={s.color} />;
            })}
          </g>
        )}
      </svg>
      {hovered && (
        <div
          class="score-chart-detail"
          style={{
            top: `${hovered.y + 14}px`,
            ...(onRight ? { right: `${hovered.width - hovered.x + 14}px` } : { left: `${hovered.x + 14}px` }),
          }}
        >
          {renderDetail!(hovered.index)}
        </div>
      )}
    </div>
  );
}
