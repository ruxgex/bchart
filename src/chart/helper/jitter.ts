// Moves the markers of a category, or on a single axis, sideways so that they do not hide each
// other: by chance, or just as far as needed to lie side by side like a swarm.
import { chance } from '../../util/number.ts';
import { registerLayout, PRIORITY } from '../../core/registry.ts';
import { bandWidth } from '../../coord/axis.ts';
import { symbolSizeOf } from '../../render/symbol.ts';

interface Dot { fixed: number; free: number; r: number }
const CELL = 32;

/** The markers placed so far, found by where they are along the values. */
class Swarm {
  private cells = new Map<number, Dot[]>();
  private largest = 0;
  add(dot: Dot) {
    const key = Math.floor(dot.fixed / CELL), cell = this.cells.get(key);
    if (cell) cell.push(dot); else this.cells.set(key, [dot]);
    this.largest = Math.max(this.largest, dot.r);
  }
  /** The free place nearest to `free` for a marker of radius `r`. */
  nearest(fixed: number, free: number, r: number, margin: number): number {
    const reach = r + this.largest + margin, taken: number[][] = [];
    for (let key = Math.floor((fixed - reach) / CELL), last = Math.floor((fixed + reach) / CELL); key <= last; key++) {
      for (const dot of this.cells.get(key) || []) {
        const apart = r + dot.r + margin, dx = fixed - dot.fixed, half = apart * apart - dx * dx;
        if (half > 0) taken.push([dot.free - Math.sqrt(half), dot.free + Math.sqrt(half)]);
      }
    }
    let up = free, down = free;
    for (const [lo, hi] of taken.sort((a, b) => a[0] - b[0])) if (lo < up && hi > up) up = hi;
    for (const [lo, hi] of taken.sort((a, b) => b[1] - a[1])) if (lo < down && hi > down) down = lo;
    return up - free < free - down ? up : down;
  }
}


registerLayout(PRIORITY.VISUAL.POST_CHART_LAYOUT, (ecModel: any) => {
  const swarms = new Map<any, Swarm>();
  ecModel.eachSeriesByType('scatter', (series: any) => {
    const system = series.coordinateSystem, axis = system?.getBaseAxis?.(), named = axis?.scale.type === 'ordinal';
    if (!axis || !(system.type === 'single' || (system.type === 'cartesian2d' && named))) return;
    const jitter = axis.model.get('jitter'), overlap = axis.model.get('jitterOverlap'), margin = axis.model.get('jitterMargin') || 0;
    const data = series.getData(), points: Float32Array = data.getLayout('points')?.slice();
    if (!(jitter > 0) || !points) return;
    data.setLayout({ points, places: null });
    // Along the axis when it has bands, across it when it is a line.
    const free = axis.isHorizontal() === (system.type === 'cartesian2d' || named) ? 0 : 1, band = named ? bandWidth(axis).w : null;
    if (!overlap && !swarms.has(axis)) swarms.set(axis, new Swarm());
    for (let i = 0; i < data.count(); i++) {
      const at = points[i * 2 + free], fixed = points[i * 2 + 1 - free], [width, height] = symbolSizeOf(data.getItemVisual(i, 'symbolSize')), r = (width + height) / 4;
      if (!(at === at && fixed === fixed)) continue;
      let to: number = null;
      if (!overlap) {
        const swarm = swarms.get(axis), place = swarm.nearest(fixed, at, r, margin), distance = Math.abs(place - at);
        if (distance <= jitter / 2 && !(band && distance > band / 2 - r)) swarm.add({ fixed, free: to = place, r });
      }
      // No room left: anywhere will do.
      points[i * 2 + free] = to ?? at + chance(series.seriesIndex * 7919 + data.getRawIndex(i)) * (band === null ? jitter : Math.min(jitter, band - r * 2));
    }
  });
});
