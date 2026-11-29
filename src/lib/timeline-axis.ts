export type AxisMarker = { x: number; halfWidth: number };
export type TimelineAxis = { project: (x: number) => number; unproject: (x: number) => number };
export type TimelineView = { axis: TimelineAxis; fit: (width: number, height: number) => number };

const identity = (x: number) => x;
export const linearAxis: TimelineAxis = { project: identity, unproject: identity };

/** Leave room for fixed-size icons on each row. Positions between markers still
 * interpolate continuously, so the same mapping works for bars, buffs and drops. */
export function spaceIconRows(rows: AxisMarker[][], zoom: number): TimelineAxis {
  const gaps = new Map<number, { from: number; pixels: number }[]>();
  for (const row of rows) {
    const widths = new Map<number, number>();
    for (const { x, halfWidth } of row) widths.set(x, Math.max(halfWidth, widths.get(x) ?? 0));
    let previous: AxisMarker | undefined;
    for (const [x, halfWidth] of [...widths].sort(([a], [b]) => a - b)) {
      const constraints = gaps.get(x) ?? [];
      if (previous) constraints.push({ from: previous.x, pixels: previous.halfWidth + halfWidth });
      gaps.set(x, constraints);
      previous = { x, halfWidth };
    }
  }
  let extra = 0;
  const positions = new Map<number, number>();
  const points = [...gaps.keys()].sort((a, b) => a - b).map(base => {
    let view = base + extra;
    for (const { from, pixels } of gaps.get(base)!) view = Math.max(view, positions.get(from)! + pixels / zoom);
    positions.set(base, view);
    extra = view - base;
    return { base, view };
  });
  if (!extra) return linearAxis;
  function interpolate(x: number, from: "base" | "view", to: "base" | "view") {
    let lo = 0, hi = points.length;
    while (lo < hi) {
      const mid = (lo + hi) >>> 1;
      if (points[mid][from] <= x) lo = mid + 1;
      else hi = mid;
    }
    const left = points[lo - 1], right = points[lo];
    if (!left) return x;
    if (!right) return left[to] + x - left[from];
    return left[to] + (x - left[from]) * (right[to] - left[to]) / (right[from] - left[from]);
  }
  return { project: x => interpolate(x, "base", "view"), unproject: x => interpolate(x, "view", "base") };
}
