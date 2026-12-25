// What an axis runs from and to: the data, the options, zooming, and rounding to nice ticks.
import { isFunction, isArray } from '../util/util.ts';
import { round, parsePercent, nice, NICE_MODE_MIN, quantity, getAcceptableTickPrecision } from '../util/number.ts';
import { isDimensionStacked } from '../model/series.ts';
import { Scale, IntervalScale, LogScale, TimeScale, validExtent, increaseInterval, intervalPrecision } from './scale.ts';
import { Axis, isOrdinal, isOnBand, bandSeries, bandWidth } from './axis.ts';

const usable = (v: any): v is number => typeof v === 'number' && isFinite(v);

/** The range of an axis before rounding. Filled in once per update; data zoom narrows it. */
export class AxisRange {
  /** Range of the data itself. */
  data: number[];
  /** Range after the options, before zooming. */
  whole: number[];
  zoom: number[] = [null, null];
  fixed = [false, false];
  zoomFixed = [false, false];
  startValue: number = null;
  blank: boolean;
  includeZero: boolean;
  flipped = false;

  constructor(private scale: Scale, model: any, data: number[], needsStart: boolean, readonly containShape: boolean) {
    const ordinal = isOrdinal(scale);
    const parse = (v: any): number => v == null ? null : typeof v === 'number' && isNaN(v) ? NaN : scale.parse(v);
    const categories = ordinal ? model.getCategories().length : 0;
    const given = ordinal && model.getCategories(true), emptyList = !!given && !given.length;
    data = data.slice();
    if (!ordinal) {
      const lo = parse(model.get('dataMin', true)), hi = parse(model.get('dataMax', true));
      if (usable(lo) && lo < data[0]) data[0] = lo;
      if (usable(hi) && hi > data[1]) data[1] = hi;
    }
    if (!(data[0] <= data[1])) data = [NaN, NaN];
    this.data = data;

    const whole: number[] = this.whole = [null, null];
    (['min', 'max'] as const).forEach((end, i) => {
      const option = model.get(end, true);
      if (option === (i ? 'dataMax' : 'dataMin')) { whole[i] = data[i]; this.fixed[i] = true; return; }
      const value = parse(isFunction(option) ? option({ min: data[0], max: data[1] }) : option);
      if (usable(value)) { whole[i] = value; this.fixed[i] = true; }
    });
    if (ordinal) {
      if (whole[0] == null) whole[0] = emptyList ? data[0] : categories ? 0 : NaN;
      if (whole[1] == null) whole[1] = emptyList ? data[1] : categories ? categories - 1 : NaN;
    }
    else {
      const option = model.get('boundaryGap');
      const gaps = (isArray(option) ? option : [option, option]).map(gap => typeof gap === 'boolean' ? 0 : parsePercent(gap, 1) || 0);
      const span = data[1] - data[0] || Math.abs(data[0]);
      if (whole[0] == null) whole[0] = data[0] - gaps[0] * span;
      if (whole[1] == null) whole[1] = data[1] + gaps[1] * span;
    }
    for (const i of [0, 1]) if (!usable(whole[i])) whole[i] = NaN;
    this.blank = emptyList || isNaN(whole[0]) || isNaN(whole[1]) || (ordinal && !categories);

    const numeric = scale.type === 'interval';
    this.includeZero = numeric && !!model.needIncludeZero && model.needIncludeZero();
    if (this.includeZero) {
      if (whole[0] > 0 && whole[1] > 0 && !this.fixed[0]) whole[0] = 0;
      if (whole[0] < 0 && whole[1] < 0 && !this.fixed[1]) whole[1] = 0;
    }
    if (whole[0] > whole[1]) { whole.reverse(); this.flipped = true; }

    let start = parse(model.get('startValue', true));
    const asked = start != null;
    if (!usable(start) && needsStart) start = scale.defaultStartValue();
    if (usable(start) && (asked || !numeric || this.includeZero)) {
      if (start < whole[0] && !this.fixed[0]) { whole[0] = start; this.fixed[0] = true; }
      else if (start > whole[1] && !this.fixed[1]) { whole[1] = start; this.fixed[1] = true; }
    }
    this.startValue = start;
    this.sanitize(whole);
  }
  private sanitize(range: number[]) {
    if (!this.scale.sanitize) return;
    range[0] = this.scale.sanitize(range[0], this.data);
    range[1] = this.scale.sanitize(range[1], this.data);
    if (range[0] > range[1]) range.reverse();
  }
  setZoom(end: 0 | 1, value: number) { this.zoom[end] = value; }
  /** The range after zooming. */
  final(): number[] {
    const range = this.whole.slice();
    for (const i of [0, 1]) {
      if (this.zoom[i] != null) { range[i] = this.zoom[i]; this.fixed[i] = this.zoomFixed[i] = true; }
    }
    this.sanitize(range);
    return range;
  }
}

/** Names of the data dimensions shown on an axis, with stacked ones replaced by their sums. */
export function axisDataDims(data: any, dim: string): string[] {
  const all = data.mapDimensionsAll(dim).map((d: string) => isDimensionStacked(data, d) ? data.getCalculationInfo('stackResultDimension') : d);
  return Array.from(new Set<string>(all));
}

/** Works out the raw range of an axis from its series, unless already done in this update. */
export function readAxisRange(axis: Axis): AxisRange {
  const { scale, model } = axis;
  if (scale.rawExtentInfo) return scale.rawExtentInfo;
  let lo = Infinity, hi = -Infinity, needsStart = false, shaped = false;
  const include = (a: number, b: number) => { if (a < lo) lo = a; if (b > hi) hi = b; };
  for (const series of axis.series) {
    // Hidden bars and candles keep their room, so that categories stay in place when they are toggled.
    if (series.coordinateSystem && bandSeries.has(series.subType) && series.getBaseAxis?.() === axis) shaped = true;
    if (series.ecModel.isSeriesFiltered(series)) continue;
    const box = series.boxCoordinateSystem;
    if (box) {
      const coord = series.get('coord', true) ?? series.get('center', true);
      const value = isArray(coord) ? coord[box.dimensions ? box.dimensions.indexOf(axis.dim) : 0] : null;
      if (value != null && !isArray(value)) { const v = scale.parse(value); if (usable(v)) include(v, v); }
      continue;
    }
    if (!series.coordinateSystem) continue;
    const data = series.getData();
    if (data) {
      for (const dim of axisDataDims(data, axis.dim)) {
        const [a, b] = scale.above > -Infinity ? data.getDataExtent(dim, scale.above) : data.getApproximateExtent(dim);
        if (a <= b) include(a, b);
      }
    }
    if (series.requiresStartValue?.(axis)) needsStart = true;
  }
  const contain = model.get('containShape', true) ?? !isOnBand(scale, model);
  return scale.rawExtentInfo = new AxisRange(scale, model, [lo, hi], needsStart, !!contain && shaped);
}

/** Puts the range on the scale; ends may still be rounded afterwards. */
function applyRange(axis: Axis, range: AxisRange) {
  const { scale } = axis, [lo, hi] = range.final();
  scale.setExtent(lo, hi);
  scale.setBlank(range.blank);
  if (range.flipped && !axis.model.ecModel.get('legacyMinMaxDontInverseAxis')) axis.inverse = !axis.inverse;
}

const lengthless = (scale: Scale) => scale.type === 'ordinal';

/** Chooses ticks at round values, and widens the axis to them. */
export function niceAxis(axis: Axis) {
  const { scale, model } = axis;
  const range = readAxisRange(axis);
  applyRange(axis, range);
  if (!lengthless(scale)) {
    const bounded = scale.type !== 'log';
    (scale as IntervalScale | TimeScale).calcNice?.({
      splitNumber: model.get('splitNumber'),
      fixed: range.fixed,
      interval: model.get('interval'),
      minInterval: bounded ? model.get('minInterval') : null,
      maxInterval: bounded ? model.get('maxInterval') : null,
      containShape: range.containShape,
    });
  }
  if (range.containShape) makeRoomForShapes(axis, range);
}

/** The same for a scale without an axis, such as those of radar and parallel dimensions. */
export function niceScale(scale: Scale, model: any, extent: number[] = [Infinity, -Infinity]) {
  const range: AxisRange = scale.rawExtentInfo || (scale.rawExtentInfo = new AxisRange(scale, model, extent, false, false));
  const [lo, hi] = range.final();
  scale.setExtent(lo, hi);
  scale.setBlank(range.blank);
  (scale as any).calcNice?.({
    splitNumber: model.get('splitNumber'), fixed: range.fixed, interval: model.get('interval'),
    minInterval: scale.type !== 'log' ? model.get('minInterval') : null, maxInterval: scale.type !== 'log' ? model.get('maxInterval') : null,
  });
}

/** Widens the range used for positions by half an item at both ends, so bars are not cut. */
function makeRoomForShapes(axis: Axis, range: AxisRange) {
  const { scale } = axis;
  let half = 0;
  const types = new Set<string>(axis.series.filter(s => bandSeries.has(s.subType) && s.getBaseAxis?.() === axis).map(s => s.subType));
  for (const type of types) {
    const { w2 } = bandWidth(axis, type);
    if (isFinite(w2)) { half = Math.max(half, w2 / 2); axis.zeroDiscouraged = true; }
  }
  if (!half) return;
  const [lo, hi] = scale.getExtent();
  if (isOrdinal(scale)) {
    if (!axis.onBand) scale.setMappingExtent(lo - half, hi + half);
    return;
  }
  const from = range.zoomFixed[0] ? lo : Math.min(lo, scale.transformOut(scale.transformIn(lo) - half));
  const to = range.zoomFixed[1] ? hi : Math.max(hi, scale.transformOut(scale.transformIn(hi) + half));
  if (from < lo || to > hi) scale.setMappingExtent(from, to);
}

/** `alignTicks`: gives an axis as many ticks as another one, at the same heights. */
export function alignAxis(axis: Axis, to: Axis) {
  const scale = axis.scale as IntervalScale, other = to.scale as IntervalScale;
  const range = readAxisRange(axis);
  applyRange(axis, range);
  const log = scale.type === 'log';
  const ticks = other.linearTicks(), wide = other.linearTicks({ expandToNicedExtent: true });
  const count = ticks.length - 1;

  // The first and last segments of the other axis can be cut: head and tail are what is left of them.
  let head = 0, tail = 0, segments: number;
  if (count === 1) segments = 1;
  else if (count === 2) {
    const first = Math.abs(ticks[0].value - ticks[1].value), second = Math.abs(ticks[1].value - ticks[2].value);
    segments = first === second ? 2 : 1;
    if (first < second) head = first / second;
    else if (first > second) tail = second / first;
  }
  else {
    const step = other.getConfig().interval;
    head = (1 - (ticks[0].value - wide[0].value) / step) % 1;
    tail = (1 - (wide[count].value - ticks[count].value) / step) % 1;
    segments = count - (head ? 1 : 0) - (tail ? 1 : 0);
  }

  const zoomed = range.zoomFixed[0] || range.zoomFixed[1];
  const fixed = [range.fixed[0] || zoomed, range.fixed[1] || zoomed];
  const before = scale.tickExtent().slice();
  const [lo, hi] = validExtent(before, fixed);
  let min: number, max: number, first: number, last: number, interval: number, precision: number;
  const grow = (done: () => boolean) => {
    for (let guard = 0; guard < 50 && !done(); guard++) {
      interval = log ? interval * Math.max((scale as LogScale).base, 2) : increaseInterval(interval);
      precision = intervalPrecision(interval);
    }
  };
  const firstFromMin = () => { first = head ? round(min + interval * head, precision) : min; };
  const lastFromMax = () => { last = tail ? round(max - interval * tail, precision) : max; };
  const minFromFirst = () => { min = round(first - interval * head, precision); };
  const maxFromLast = () => { max = round(last + interval * tail, precision); };

  if (fixed[0] && fixed[1]) {
    min = lo; max = hi;
    interval = (max - min) / (segments + head + tail);
    const pixels = axis.getExtent();
    precision = getAcceptableTickPrecision([max, min], Math.abs(pixels[1] - pixels[0]), 0.5 / segments);
    firstFromMin();
    lastFromMax();
    if (isFinite(precision)) interval = round(interval, precision);
  }
  else {
    const span = hi - lo;
    interval = log ? Math.max(quantity(span), 1) : nice(span / segments, NICE_MODE_MIN);
    precision = intervalPrecision(interval);
    if (fixed[0]) {
      min = lo;
      grow(() => { firstFromMin(); last = round(first + interval * segments, precision); maxFromLast(); return max >= hi; });
    }
    else if (fixed[1]) {
      max = hi;
      grow(() => { lastFromMax(); first = round(last - interval * segments, precision); minFromFirst(); return min <= lo; });
    }
    else {
      grow(() => {
        first = round(Math.ceil(lo / interval) * interval, precision);
        last = round(Math.floor(hi / interval) * interval, precision);
        const more = segments - Math.round((last - first) / interval);
        if (more < 0) return false;
        // Spread the spare intervals over both ends, but keep zero at the edge.
        const zeroEdge = range.includeZero || log;
        const half = Math.floor(more / 2);
        const low = zeroEdge && lo === 0 ? 0 : zeroEdge && hi === 0 ? more : more % 2 === 0 || min + max < lo + hi ? half : half + 1;
        first = round(first - interval * low, precision);
        last = round(last + interval * (more - low), precision);
        minFromFirst();
        maxFromLast();
        return min <= lo && max >= hi;
      });
    }
  }
  scale.setTickExtent([min, max], before);
  scale.setConfig({ interval, intervalCount: segments, intervalPrecision: precision, niceExtent: [first, last] });
}
/** Axes whose ticks cannot be followed, or cannot follow. */
export const canAlign = (axis: Axis, to: Axis) => !axis.scale.hasBreaks() && !to.scale.hasBreaks() && to.scale.getTicks().length >= 2;
