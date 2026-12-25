// An axis: a scale laid out along a stretch of pixels, with its ticks and labels.
import { isFunction, isString, isArray, isObject, merge, mergeAll, clone } from '../util/util.ts';
import { linearMap } from '../util/number.ts';
import { parseTimeAxisLabelFormatter } from '../util/time.ts';
import { textRect } from '../render/text.ts';
import { OrdinalMeta } from '../data/ordinal.ts';
import { ComponentModel, registerModel, registerSubTypeDefaulter } from '../model/component.ts';
import { AXIS, AXIS_OVERRIDES } from '../model/defaults.ts';
import { fetchLayoutMode, getLayoutParams, mergeLayoutParam } from '../util/layout.ts';
import { Scale, OrdinalScale, IntervalScale, LogScale, TimeScale, type Tick, type TickOptions } from './scale.ts';

export type AxisType = 'value' | 'category' | 'time' | 'log';
const AXIS_TYPES: AxisType[] = ['value', 'category', 'time', 'log'];

export const isOrdinal = (scale: any): scale is OrdinalScale => scale.type === 'ordinal';
export const isIntervalOrLog = (scale: any): scale is IntervalScale => scale.type === 'interval' || scale.type === 'log';

export function axisTypeOf(model: any): AxisType {
  const type = model.get('type');
  return AXIS_TYPES.includes(type) || Scale.getClass(type) ? type : 'value';
}
/** The `breaks` option, where the coordinate system and axis type can have breaks. */
export const breaksOption = (model: any, type: string, supported: boolean): any[] =>
  supported && type !== 'category' ? model.get('breaks', true) : undefined;

export function createScale(model: any, type: string, supportsBreaks = false): Scale {
  const breaks = breaksOption(model, type, supportsBreaks);
  if (type === 'category') {
    return new OrdinalScale({ ordinalMeta: model.getOrdinalMeta ? model.getOrdinalMeta() : model.getCategories(), extent: [Infinity, -Infinity] });
  }
  if (type === 'time') return new TimeScale({ locale: model.ecModel.getLocaleModel(), useUTC: model.ecModel.get('useUTC'), breaks });
  if (type === 'log') return new LogScale({ logBase: model.get('logBase'), breaks });
  const Custom = type !== 'value' && Scale.getClass(type);
  return Custom ? new Custom({}) : new IntervalScale({ breaks });
}
export const isOnBand = (scale: Scale, model: any): boolean => isOrdinal(scale) && !!model.get('boundaryGap');

export interface ViewLabel { formattedLabel: string; rawLabel: string; tick: Tick }
export interface TickCoord { coord: number; tickValue: number; onBand?: boolean; tick?: Tick }
interface Cached { labels: ViewLabel[]; interval?: number }

export class Axis {
  type: AxisType = 'value';
  model: any;
  onBand = false;
  inverse = false;
  index = 0;
  /** An axis whose ticks this one has to line up with. */
  alignTo: Axis = null;
  /** The series drawn on this axis (set when coordinate systems are created). */
  series: any[] = [];
  /** Other axes avoid crossing this one at zero, e.g. because bars reach over it. */
  zeroDiscouraged = false;
  /** echarts-gl reads it by this name. */
  private _extent: number[];
  private ticks = new Map<any, Tick[]>();
  private labels = new Map<any, Cached>();
  private autoInterval: number = null;
  /** Set while the grid only measures labels to see how much room they take. */
  estimating = false;
  gaps = new Map<string, number>();
  getRotate?: () => number;

  constructor(readonly dim: string, public scale: Scale, extent: number[] = [0, 0]) { this._extent = extent; }

  getExtent(): number[] { return this._extent.slice(); }
  setExtent(from: number, to: number) { this._extent[0] = from; this._extent[1] = to; }
  contain(coord: number) { return coord >= Math.min(this._extent[0], this._extent[1]) && coord <= Math.max(this._extent[0], this._extent[1]); }
  containData(value: any) { return this.scale.contain(this.scale.parse(value)); }
  isHorizontal() { return true; }

  /** The pixels between the middles of the first and last categories, or the whole extent. */
  private inner(): number[] {
    const [from, to] = this._extent;
    if (!this.onBand) return [from, to];
    const margin = (to - from) / (this.scale as OrdinalScale).count() / 2;
    return [from + margin, to - margin];
  }
  dataToCoord(value: any, clamp?: boolean): number {
    const [from, to] = this.inner();
    let t = this.scale.normalize(this.scale.parse(value));
    if (clamp) t = t < 0 ? 0 : t > 1 ? 1 : t;
    return t === 0 ? from : t === 1 ? to : from + t * (to - from);
  }
  coordToData(coord: number, clamp?: boolean): number {
    return this.scale.scale(linearMap(coord, this.inner(), [0, 1], clamp));
  }
  pointToData(_point: number[], _clamp?: boolean): any { return undefined; }
  /** coord = slope × value + offset (value → ln value when `log`), or null when not that simple. */
  coefficients(): { slope: number; offset: number; log: number } {
    const portion = this.scale.coefficients();
    if (!portion) return null;
    const [from, to] = this.inner(), size = to - from;
    return { slope: portion.slope * size, offset: from + portion.offset * size, log: portion.log };
  }

  getLabelModel(): any { return this.model.getModel('axisLabel'); }
  getTickModel(): any { return this.model.getModel('axisTick'); }

  getTicksCoords(options: { tickModel?: any } & TickOptions = {}): TickCoord[] {
    const tickModel = options.tickModel || this.getTickModel();
    const found = this.makeTicks(tickModel, options);
    const out: TickCoord[] = found.map(tick => ({ coord: this.dataToCoord(outerValue(this.scale, tick)), tickValue: tick.value, tick, onBand: false }));
    if (!this.onBand || tickModel.get('alignWithLabel') || !out.length) return out;
    // Between the bands rather than in the middle of them.
    const band = bandWidth(this).w;
    if (!band) return out;
    const step = this._extent[1] >= this._extent[0] ? band : -band;
    for (const item of out) { item.coord -= step / 2; item.onBand = true; }
    const last = out[out.length - 1];
    if (last.tick.offInterval) out.pop();
    const value = this.scale.getExtent()[1] + 1;
    out.push({ coord: last.coord + step, tickValue: value, tick: { value }, onBand: true });
    return out;
  }
  getMinorTicksCoords(): TickCoord[][] {
    if (isOrdinal(this.scale)) return [];
    let split = this.model.getModel('minorTick').get('splitNumber');
    if (!(split > 0 && split < 100)) split = 5;
    return this.scale.getMinorTicks(split).map(group => group.map(value => ({ coord: this.dataToCoord(value), tickValue: value })));
  }
  getBandWidth(): number { return bandWidth(this, null, 1).w; }

  /** Forgets label intervals after the pixel extent changed. */
  invalidateLabels() { this.labels.clear(); this.ticks.clear(); this.autoInterval = null; }

  getViewLabels(): ViewLabel[] {
    const custom = this.getLabelModel().get('customValues');
    const { scale } = this;
    if (custom) {
      const formatter = labelFormatter(this);
      return customTicks(custom, scale).map((tick, i) => ({ formattedLabel: formatter(tick, i), rawLabel: scale.getLabel(tick), tick }));
    }
    if (this.type === 'category') {
      const model = this.getLabelModel();
      return !model.get('show') || scale.isBlank() ? [] : this.categoryLabels(model).labels;
    }
    const formatter = labelFormatter(this);
    return scale.getTicks().map((tick, i) => ({ formattedLabel: formatter(tick, i), rawLabel: scale.getLabel(tick), tick }));
  }
  private makeTicks(tickModel: any, options: TickOptions): Tick[] {
    const custom = this.getTickModel().get('customValues');
    if (custom) return customTicks(custom, this.scale);
    if (this.type !== 'category') return this.scale.getTicks(options);
    const interval = categoryInterval(tickModel);
    let ticks = this.ticks.get(interval);
    if (ticks) return ticks;
    if (!isFunction(interval) && interval === 'auto') ticks = this.categoryLabels(this.getLabelModel()).labels.map(label => label.tick);
    else {
      ticks = [];
      this.eachCategory(interval, tick => ticks.push(tick));
    }
    this.ticks.set(interval, ticks);
    return ticks;
  }
  private categoryLabels(labelModel: any): Cached {
    const option = categoryInterval(labelModel);
    let result = this.labels.get(option);
    if (result) return result;
    let interval: any = option;
    if (option === 'auto') interval = this.autoInterval ??= this.calculateCategoryInterval();
    const formatter = labelFormatter(this), labels: ViewLabel[] = [];
    this.eachCategory(interval, (tick, rawLabel) => labels.push({ formattedLabel: formatter(tick), rawLabel, tick }));
    result = { labels, interval: isFunction(interval) ? undefined : interval };
    this.labels.set(option, result);
    return result;
  }
  private eachCategory(interval: any, visit: (tick: Tick, label: string) => void) {
    const scale = this.scale as OrdinalScale, chosen = isFunction(interval) ? interval : null;
    scale.eachTick(chosen ? 0 : interval, (tick, atEnd) => {
      const label = scale.getLabel(tick);
      if (chosen) {
        tick.offInterval = !chosen(tick.value, label);
        if (tick.offInterval && !atEnd) return;
      }
      visit(tick, label);
    });
  }

  /** How many categories to skip so that labels do not touch. */
  calculateCategoryInterval(): number {
    const scale = this.scale as OrdinalScale, [first, last] = scale.getExtent(), count = scale.count();
    if (!(last - first >= 1)) return 0;
    const labelModel = this.getLabelModel(), font = labelModel.getFont(), formatter = labelFormatter(this);
    const axisRotate = this.getRotate ? this.getRotate() : this.isHorizontal() ? 0 : 90;
    const rotation = (axisRotate - (labelModel.get('rotate') || 0)) / 180 * Math.PI;
    const step = count > 40 ? Math.max(1, Math.floor(count / 40)) : 1;
    const unit = this.dataToCoord(scale.getRawOrdinalNumber(first + 1)) - this.dataToCoord(scale.getRawOrdinalNumber(first));
    let maxW = 0, maxH = 0;
    for (let value = first; value <= last; value += step) {
      const rect = textRect(formatter({ value }), font, 'center', 'top');
      maxW = Math.max(maxW, rect.width * 1.3, 7);
      maxH = Math.max(maxH, rect.height * 1.3, 7);
    }
    const across = maxW / Math.abs(unit * Math.cos(rotation)), along = maxH / Math.abs(unit * Math.sin(rotation));
    const interval = Math.max(0, Math.floor(Math.min(isNaN(across) ? Infinity : across, isNaN(along) ? Infinity : along)));
    return this.steady(interval, count);
  }
  /** Keeps the previous interval while an axis is animated or zoomed slightly, so labels do not flicker. */
  private steady(interval: number, count: number): number {
    if (this.estimating) return interval;
    const last = this.model.lastAutoInterval, [from, to] = this._extent;
    if (last && last.interval > interval && last.interval - interval <= 1 && Math.abs(last.count - count) <= 1 && last.from === from && last.to === to) {
      return last.interval;
    }
    this.model.lastAutoInterval = { interval, count, from, to };
    return interval;
  }
}

function customTicks(values: any[], scale: Scale): Tick[] {
  const [lo, hi] = scale.getExtent();
  const numbers = new Set<number>();
  for (const value of values) {
    const v = scale.parse(value);
    if (v >= lo && v <= hi) numbers.add(v);
  }
  return Array.from(numbers).sort((a, b) => a - b).map(value => ({ value }));
}

export const categoryInterval = (model: any): any => model.get('interval') ?? 'auto';
export const showsAllLabels = (axis: Axis) => axis.type === 'category' && categoryInterval(axis.getLabelModel()) === 0;
/** A tick's value, or for sorted categories the category at its place. */
export const outerValue = (scale: Scale, tick: { value: number }): number => isOrdinal(scale) ? scale.getRawOrdinalNumber(tick.value) : tick.value;
export const axisRawValue = (axis: Axis, tick: { value: number }): any => isOrdinal(axis.scale) ? axis.scale.getLabel(tick) : tick.value;

export function labelFormatter(axis: Axis): (tick: Tick, index?: number) => string {
  const formatter = axis.getLabelModel().get('formatter'), { scale } = axis;
  if (axis.type === 'time') {
    const parsed = parseTimeAxisLabelFormatter(formatter);
    return (tick, index) => (scale as TimeScale).getFormattedLabel(tick, index, parsed);
  }
  if (isString(formatter)) return tick => formatter.replace('{value}', () => scale.getLabel(tick) ?? '');
  if (isFunction(formatter)) {
    if (axis.type === 'category') return tick => formatter(axisRawValue(axis, tick), tick.value - scale.getExtent()[0], null);
    return (tick, index) => {
      const brk = tick.break;
      return formatter(tick.value, index, brk
        ? { break: { type: brk.type === 'vmin' ? 'start' : 'end', start: brk.parsedBreak.vmin, end: brk.parsedBreak.vmax } }
        : null);
    };
  }
  return tick => scale.getLabel(tick);
}

// ---- band widths

/** Series whose items have a width along their base axis, taken from the gaps in the data. */
export const bandSeries = new Set(['bar', 'pictorialBar', 'candlestick', 'boxplot']);
const NO_VALUE = -1, SINGLE_VALUE = -2;
const gapCache = new WeakMap<any, { column: any; log: number; gap: number }>();

const seriesOfType = (axis: Axis, type: string) =>
  axis.series.filter(s => s.subType === type && s.getBaseAxis && s.getBaseAxis() === axis && !s.ecModel.isSeriesFiltered(s));

/** The smallest distance between two neighbouring values of the series of a type; negative when there is none. */
function smallestGap(axis: Axis, type: string): number {
  let gap = axis.gaps.get(type);
  if (gap != null) return gap;
  const list = seriesOfType(axis, type), { scale } = axis;
  const only = list.length === 1 && list[0], log = scale.type === 'log' ? (scale as LogScale).base : 0;
  const columns = list.map(series => { const data = series.getRawData(); return data.column(data.mapDimension(axis.dim)); });
  const cached = only && gapCache.get(only);
  if (cached && cached.column === columns[0] && cached.log === log && !scale.hasBreaks()) gap = cached.gap;
  else {
    gap = gapOf(columns.map(column => (column?.view || []) as ArrayLike<number>), scale);
    if (only) gapCache.set(only, { column: columns[0], log, gap });
  }
  axis.gaps.set(type, gap);
  return gap;
}
function gapOf(columns: ArrayLike<number>[], scale: Scale): number {
  const total = columns.reduce((sum, c) => sum + c.length, 0);
  let values = new Float64Array(total), n = 0, ordered = true;
  const above = scale.above, transform = scale.needTransform();
  for (const column of columns) {
    for (let i = 0; i < column.length; i++) {
      const v = column[i];
      if (!(v > above) || v === Infinity) continue;
      if (ordered && n && v < values[n - 1]) ordered = false;
      values[n++] = v;
    }
  }
  values = values.subarray(0, n);
  if (!ordered) values.sort();
  if (transform) for (let i = 0; i < n; i++) values[i] = scale.transformIn(values[i]);
  let gap = Infinity;
  for (let i = 1; i < n; i++) {
    const d = values[i] - values[i - 1];
    if (d > 0 && d < gap) gap = d;
  }
  return isFinite(gap) ? gap : n ? SINGLE_VALUE : NO_VALUE;
}

/** The size in pixels that `size` has around `at`; categories always take their band. */
export function axisSpan(axis: Axis, size: any, at: any): number {
  if (isOrdinal(axis.scale)) return bandWidth(axis).w;
  return Math.abs(axis.dataToCoord(at - size / 2) - axis.dataToCoord(at + size / 2));
}

/**
 * The width of one item along an axis: `w` in pixels, `w2` in packed scale units.
 * `from` is a series type, or a list of series, to take the width from on number axes.
 */
export function bandWidth(axis: Axis, from?: string | any[], min?: number): { w: number; w2: number } {
  const { scale } = axis, extent = axis.getExtent(), pixels = Math.abs(extent[1] - extent[0]);
  const span = scale.mappingSpan();
  let w = NaN, w2 = NaN;
  if (isOrdinal(scale)) {
    w = pixels / ((span + (axis.onBand ? 1 : 0)) || 1);
    if (!axis.onBand && span && pixels) w2 = w * span / pixels;
  }
  else if (from) {
    const types = isString(from) ? [from] : Array.from(new Set((from as any[]).filter(s => s && bandSeries.has(s.subType)).map(s => s.subType)));
    let widest = -Infinity, single = false;
    for (const type of types) {
      const gap = smallestGap(axis, type);
      if (gap > 0) { widest = Math.max(widest, gap); single = false; }
      else if (gap === SINGLE_VALUE) single = true;
    }
    if (span > 0 && isFinite(widest)) { w = pixels / span * widest; w2 = widest; }
    else if (single) { w = pixels * 0.8; w2 = w * span / pixels; }
  }
  if (min != null) w = isFinite(w) ? Math.max(min, w) : min;
  return { w, w2 };
}

// ---- models

export class AxisModel extends ComponentModel {
  axis: any;
  private ordinalMeta: OrdinalMeta;
  /** The last automatic label interval; see Axis.steady. */
  lastAutoInterval: any;

  needIncludeZero() { return !this.option.scale; }
  getCoordSysModel(): any { return undefined; }
  mergeDefaultAndTheme(option: any, ecModel: any) {
    const mode = fetchLayoutMode(this), given = mode ? getLayoutParams(option) : {};
    merge(option, ecModel.getTheme().get(axisKind(option) + 'Axis'));
    merge(option, this.getDefaultOption());
    option.type = axisKind(option);
    if (mode) mergeLayoutParam(option, given, mode);
  }
  optionUpdated() { if (this.option.type === 'category') this.ordinalMeta = OrdinalMeta.fromAxis(this); }
  getCategories(raw?: boolean): any[] {
    if (this.option.type !== 'category') return undefined;
    return raw ? this.option.data : this.ordinalMeta.categories;
  }
  getOrdinalMeta() { return this.ordinalMeta; }
  /** Expands, collapses or toggles breaks; see the axis break actions. */
  updateAxisBreaks(payload: any) {
    const all: any[] = this.get('breaks', true) || [];
    const old = all.map(brk => !!brk.isExpanded);
    for (const wanted of payload.breaks || []) {
      for (const brk of all) {
        if (brk.start !== wanted.start || brk.end !== wanted.end) continue;
        brk.isExpanded = payload.type === 'expandAxisBreak' || (payload.type === 'toggleAxisBreak' && !brk.isExpanded);
      }
    }
    return {
      breaks: all.map((brk, i) => ({ start: brk.start, end: brk.end, isExpanded: !!brk.isExpanded, old: { isExpanded: old[i] } })),
    };
  }
}
const axisKind = (option: any): AxisType => option.type || (option.data ? 'category' : 'value');

/** Registers `${name}Axis.value`, `.category`, `.time` and `.log`. */
export function registerAxisModel(name: string, Base: typeof AxisModel = AxisModel, extra: any = {}, register: (Class: any) => void = registerModel) {
  const overrides: any = (AXIS_OVERRIDES as any)[name + 'Axis'] || {};
  for (const kind of AXIS_TYPES) {
    const type = `${name}Axis.${kind}`;
    const defaults = mergeAll([clone((AXIS as any)[kind]), clone(overrides.all || {}), clone(overrides[kind] || {}), clone(extra)], true);
    register(class extends Base {
      static type = type;
      static defaultOption = defaults;
    });
  }
  registerSubTypeDefaulter(name + 'Axis', axisKind);
}

/** `axisData` of a categorical axis can hold objects with a text style. */
export const categoryStyle = (axisModel: any, value: number) => {
  const item = axisModel.getCategories?.(true)?.[value];
  return isObject(item) && (item as any).textStyle && !isArray(item) ? (item as any).textStyle : null;
};
