// Angles and radii of pie slices.
import { linearMap } from '../../util/number.ts';
import { getCircleLayout } from '../../util/layout.ts';
import { normalizeArc } from '../../render/path.ts';
import { registerLayout } from '../../core/registry.ts';

const DEGREE = Math.PI / 180;

function layoutPie(series: any, api: any) {
  const data = series.getData(), dim = data.mapDimension('value'), count = data.count();
  const { cx, cy, r, r0, viewRect } = getCircleLayout(series, api);
  const clockwise = series.get('clockwise'), dir = clockwise ? 1 : -1, rose = series.get('roseType');
  const from = -series.get('startAngle') * DEGREE, until = series.get('endAngle');
  const [startAngle, endAngle] = normalizeArc(from, until === 'auto' ? from - Math.PI * 2 : -until * DEGREE, !clockwise);
  const range = Math.abs(endAngle - startAngle), gap = series.get('padAngle') * DEGREE, least = series.get('minAngle') * DEGREE + gap;
  data.setLayout({ viewRect, r, cx, cy, r0, startAngle, endAngle, clockwise });

  const values: number[] = data.mapArray(dim, (value: number) => value);
  const valid = values.filter(value => !isNaN(value)).length, sum = data.getSum(dim), extent = [0, data.getDataExtent(dim)[1]];
  const even = sum === 0 && series.get('stillShowZeroSum'), unit = Math.PI * 2 / (sum || valid);

  // Slices that would be too small get `minAngle`; the others share what is left.
  let left = range, rest = 0;
  let angles = values.map(value => {
    if (isNaN(value)) return NaN;
    const angle = rose === 'area' ? range / valid : even ? unit : value * unit;
    if (angle < least) { left -= least; return least; }
    rest += value;
    return angle;
  });
  const crowded = left < Math.PI * 2 && left <= 1e-3;
  if (left < Math.PI * 2 && valid) angles = angles.map((angle, i) => isNaN(angle) ? NaN : crowded ? range / valid : angle === least ? least : values[i] * left / rest);

  let at = startAngle;
  for (let i = 0; i < count; i++) {
    const angle = angles[i], value = values[i];
    if (isNaN(angle)) {
      data.setItemLayout(i, { angle: NaN, startAngle: NaN, endAngle: NaN, clockwise, cx, cy, r0, r: rose ? NaN : r });
      continue;
    }
    const begin = crowded ? startAngle + dir * i * angle : at, thin = gap > angle, inset = dir * (thin ? angle : gap) / 2;
    data.setItemLayout(i, {
      angle, clockwise, cx, cy, r0, r: rose ? linearMap(value, extent, [r0, r]) : r,
      startAngle: begin + inset, endAngle: thin ? begin + inset : begin + dir * angle - inset,
    });
    at = begin + dir * angle;
  }
}
registerLayout((ecModel: any, api: any) => ecModel.eachSeriesByType('pie', (series: any) => layoutPie(series, api)));
