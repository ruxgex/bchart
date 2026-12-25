// Bars on polar axes: rings around the centre or rays from it.
import { parsePercent } from '../../util/number.ts';
import { isDimensionStacked } from '../../model/series.ts';
import { bandWidth } from '../../coord/axis.ts';
import { PRIORITY, registerLayout } from '../../core/registry.ts';
import { barStart, byBaseAxis, stackOf } from './layout.ts';

/** Shares a band among stacks; polar bars have wider gaps and no smallest width. */
function columnsOf(axis: any, list: any[]) {
  const band = bandWidth(axis, 'bar', 1).w, columns = new Map<string, { width: number; max: number }>();
  let left = band, gapOption: any = '30%', categoryOption: any = '20%';
  for (const series of list) {
    const stack = stackOf(series);
    if (!columns.has(stack)) columns.set(stack, { width: 0, max: 0 });
    const column = columns.get(stack), width = parsePercent(series.get('barWidth'), band);
    if (width && !column.width) left -= column.width = Math.min(left, width);
    column.max = parsePercent(series.get('barMaxWidth'), band) || column.max;
    gapOption = series.get('barGap') ?? gapOption;
    categoryOption = series.get('barCategoryGap') ?? categoryOption;
  }
  const between = parsePercent(categoryOption, band), gap = parsePercent(gapOption, 1);
  let open = columns.size;
  const share = () => Math.max((left - between) / (open + (open - 1) * gap), 0);
  let width = share();
  for (const column of columns.values()) {
    if (!column.max || column.max >= width) continue;
    column.width = Math.min(column.max, left, column.width || Infinity);
    left -= column.width;
    open--;
  }
  width = share();
  let total = 0, last = 0;
  for (const column of columns.values()) {
    last = column.width ||= width;
    total += last * (1 + gap);
  }
  let offset = -(total - last * gap) / 2;
  const out = new Map<string, { offset: number; width: number }>();
  columns.forEach((column, stack) => { out.set(stack, { offset, width: column.width }); offset += column.width * (1 + gap); });
  return out;
}

registerLayout(PRIORITY.VISUAL.LAYOUT, (ecModel: any) => {
  byBaseAxis(ecModel, 'bar', 'polar').forEach((list, base) => {
    const columns = columnsOf(base, list), reached = new Map<string, Map<number, { p: number; n: number }>>();
    for (const series of list) {
      const data = series.getData(), stack = stackOf(series), { offset, width } = columns.get(stack), polar = series.coordinateSystem;
      const value = polar.getOtherAxis(base), valueDim = data.mapDimension(value.dim), baseDim = data.mapDimension(base.dim);
      const stacked = isDimensionStacked(data, valueDim), start = barStart(value), clamp = base.dim !== 'radius' || !series.get('roundCap', true);
      const leastHeight = series.get('barMinHeight') || 0, leastAngle = series.get('barMinAngle') || 0;
      if (!reached.has(stack)) reached.set(stack, new Map());
      const ends = reached.get(stack);
      for (let i = 0; i < data.count(); i++) {
        const v = data.get(valueDim, i), at = data.get(baseDim, i), sign = v >= 0 ? 'p' : 'n';
        if (!ends.has(at)) ends.set(at, { p: start, n: start });
        const end = ends.get(at), from = stacked ? end[sign] : start;
        const radial = value.dim === 'radius', least = radial ? leastHeight : leastAngle;
        let span = value.dataToCoord(v, radial ? false : clamp) - start;
        if (Math.abs(span) < least) span = span < 0 ? -least : least;
        const centre = base.dataToCoord(at), to = from + span;
        const [r0, r, a, b] = radial ? [from, to, centre - offset, centre - offset - width] : [centre + offset, centre + offset + width, from, to];
        if (stacked) end[sign] = to;
        data.setItemLayout(i, { cx: polar.cx, cy: polar.cy, r0, r, startAngle: -a * Math.PI / 180, endAngle: -b * Math.PI / 180, clockwise: a >= b });
      }
    }
  });
});
