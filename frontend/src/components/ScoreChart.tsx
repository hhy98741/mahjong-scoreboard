// Hand-rolled inline SVG line chart (docs-initial-build/04-frontend.md § Setup: "Charts
// and the diamond are inline SVG" — no charting library). Used for the
// game-detail score curve and the player-detail career chart
// (docs-initial-build/06-history-reports.md #2, #4). Every chart needs a table fallback
// beneath it per that spec — callers render one, this component only draws.

interface Series {
  id: number;
  name: string;
  color: string;
  points: number[]; // y-values, one per x position 0..n-1
}

/** A labelled stretch of the x axis, e.g. one round of a game. */
export interface ChartSection {
  from: number; // x position (index) where it starts; a dotted line marks every start but the first
  to: number;
  label: string;
  detail: string;
}

const AXIS_LABEL_HEIGHT = 13; // keeps the y-axis labels from overlapping
const LABEL_WIDTH = 115; // room for the longest section label, in viewBox units

interface ScoreChartProps {
  series: Series[];
  sections?: ChartSection[]; // left to right
  height?: number;
  // Reference line + forced-into-domain value: 0 for a cumulative net-points
  // chart (PlayerDetail), starting_points for a single game's absolute score
  // curve (GameDetail) — see D30.
  baseline?: number;
}

export function ScoreChart({ series, sections = [], height = 240, baseline = 0 }: ScoreChartProps) {
  const width = 800;
  const padding = { top: sections.length > 0 ? 48 : 12, right: 12, bottom: 12, left: 44 };
  const innerWidth = width - padding.left - padding.right;
  const innerHeight = height - padding.top - padding.bottom;

  const maxLen = Math.max(1, ...series.map((s) => s.points.length));
  const allValues = series.flatMap((s) => s.points);
  const dataMax = allValues.length > 0 ? Math.max(...allValues, baseline) : baseline;
  const dataMin = allValues.length > 0 ? Math.min(...allValues, baseline) : baseline;
  const range = dataMax - dataMin || 1;

  const xAt = (i: number): number => padding.left + (maxLen <= 1 ? 0 : (i / (maxLen - 1)) * innerWidth);
  const yAt = (v: number): number => padding.top + innerHeight - ((v - dataMin) / range) * innerHeight;

  const baselineY = yAt(baseline);
  // Sits on its line, nudged only when the highest or lowest label is in the way.
  const baselineLabelY = Math.min(Math.max(baselineY, yAt(dataMax) + AXIS_LABEL_HEIGHT), yAt(dataMin) - AXIS_LABEL_HEIGHT);

  // Center each label over its section, then nudge left, from the last one
  // back, wherever a short section would push it off the edge or into the next.
  const labelX: number[] = [];
  let limit = width - LABEL_WIDTH / 2;
  for (let i = sections.length - 1; i >= 0; i--) {
    const { from, to } = sections[i]!;
    labelX[i] = Math.max(LABEL_WIDTH / 2, Math.min((xAt(from) + xAt(to)) / 2, limit));
    limit = labelX[i]! - LABEL_WIDTH;
  }

  return (
    <svg viewBox={`0 0 ${width} ${height}`} class="score-chart" role="img" aria-label="Cumulative points chart">
      <line x1={padding.left} y1={baselineY} x2={width - padding.right} y2={baselineY} class="score-chart-zero" />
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
        const d = s.points.map((v, i) => `${i === 0 ? 'M' : 'L'} ${xAt(i)} ${yAt(v)}`).join(' ');
        return <path key={s.id} d={d} fill="none" stroke={s.color} stroke-width="2.5" />;
      })}
    </svg>
  );
}
