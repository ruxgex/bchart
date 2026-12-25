// Scales: data value ⇄ position in 0…1, and the ticks and labels that go with it.
//
// Values live in up to three spaces:
//   data    what the user sees           (1 … 10000)
//   linear  equal steps are equal pixels (0 … 4 for a log scale; same as data otherwise)
//   packed  linear, with axis breaks squeezed to their gap
import { isString, trim, isArray, isObject, find } from '../util/util.ts';
import { round, getPrecision, nice, NICE_MODE_ROUND, quantity, quantityExponent, parseDate } from '../util/number.ts';
import { addCommas } from '../util/format.ts';
import {
  ONE_SECOND, ONE_MINUTE, ONE_HOUR, ONE_DAY, ONE_YEAR, primaryTimeUnits, timeUnits, fullLeveledFormatter, format,
  leveledFormat, getPrimaryTimeUnit, isPrimaryTimeUnit, getDefaultFormatPrecisionOfInterval, getUnitFromValue, roundTime,
  type TimeUnit, type PrimaryTimeUnit,
} from '../util/time.ts';
import { OrdinalMeta } from '../data/ordinal.ts';

export interface Break {
  vmin: number; vmax: number;
  gapParsed: { type: 'tpAbs' | 'tpPrct'; val: number };
  gapReal: number;
  breakOption: any;
}
export interface Tick {
  value: number;
  break?: { type: 'vmin' | 'vmax'; parsedBreak: Break };
  time?: { level: number; upperTimeUnit: PrimaryTimeUnit; lowerTimeUnit: PrimaryTimeUnit };
  offInterval?: boolean;
  notNice?: boolean;
}
export interface TickOptions {
  expandToNicedExtent?: boolean;
  breakTicks?: 'none' | 'only_break';
  pruneByBreak?: 'no' | 'auto' | 'preserve_extent_bound';
}
export interface IntervalConfig { interval: number; intervalPrecision?: number; intervalCount?: number; niceExtent?: number[] }

const MAX_TICKS = 3000;
const validNumber = (v: any) => typeof v === 'number' && isFinite(v);
const validBounds = (lo: number, hi: number) => validNumber(lo) && validNumber(hi) && lo <= hi;
export const intervalPrecision = (interval: number) => getPrecision(interval) + 2;
export const splitCount = (wanted: number, fallback: number) => Math.round(Math.max(wanted || fallback, 1));

/** 1 → 2 → 3 → 5 → 10. */
export function increaseInterval(interval: number): number {
  const exponent = quantityExponent(interval), unit = Math.pow(10, exponent);
  const lead = Math.round(interval / unit);
  return round((!lead ? 1 : lead === 2 ? 3 : lead === 3 ? 5 : lead * 2) * unit, -exponent);
}

export abstract class Scale {
  abstract type: string;
  /** Set by the axis layer. */
  rawExtentInfo: any;
  breaks: Break[] = [];
  protected blank = false;
  /** The range ticks are made for, in data values. */
  protected effective = [Infinity, -Infinity];
  /** A wider range used for positions, so that bars at the ends fit. */
  protected mapping: number[] = null;
  private origin = 0;
  private span = 0;

  static classes: Record<string, any> = {};
  static registerClass(Class: any) { Scale.classes[Class.type] = Class; return Class; }
  static getClass(type: string) { return Scale.classes[type]; }

  abstract parse(value: any): number;
  abstract getTicks(options?: TickOptions): Tick[];
  abstract getLabel(tick: { value: number }, options?: any): string;
  getMinorTicks(_split: number): number[][] { return []; }

  isBlank() { return this.blank; }
  setBlank(blank: boolean) { this.blank = blank; }
  hasBreaks() { return !!this.breaks.length; }

  /** Data → linear. */
  protected straighten(value: number) { return value; }
  protected unstraighten(value: number) { return value; }
  /** True when positions are not a plain linear function of the data. */
  needTransform() { return !!this.breaks.length; }
  /** Data → the space positions are linear in. */
  transformIn(value: number) { return this.pack(this.straighten(value)); }
  transformOut(value: number) { return this.unstraighten(this.unpack(value)); }

  getExtent(): number[] { return this.effective.slice(); }
  getMappingExtent(): number[] { return (this.mapping || this.effective).slice(); }
  setExtent(lo: number, hi: number) {
    if (!validBounds(lo, hi)) return;
    this.effective = [lo, hi];
    this.settle();
  }
  setMappingExtent(lo: number, hi: number) {
    if (!validBounds(lo, hi)) return;
    this.mapping = [lo, hi];
    this.settle();
  }
  /** Widths in packed space. */
  effectiveSpan() { return this.transformIn(this.effective[1]) - this.transformIn(this.effective[0]); }
  mappingSpan() { return this.span; }
  protected settle() {
    const extent = this.mapping || this.effective;
    if (this.breaks.length) fitGaps(this.breaks, this.effective.map(v => this.straighten(v)));
    this.origin = this.transformIn(extent[0]);
    this.span = this.transformIn(extent[1]) - this.origin;
  }

  normalize(value: number) {
    return this.span === 0 ? 0.5 : (this.transformIn(value) - this.origin) / this.span;
  }
  scale(portion: number) { return this.transformOut(portion * this.span + this.origin); }
  contain(value: number) {
    const extent = this.mapping || this.effective;
    return value >= extent[0] && value <= extent[1];
  }
  /** Lower bound for usable data (exclusive), or -Infinity. */
  get above() { return -Infinity; }
  sanitize?(value: number, dataExtent: number[]): number;
  defaultStartValue() { return 0; }
  /** Position = slope × (log? of) value + offset, for the bulk kernels; null with breaks. */
  coefficients(): { slope: number; offset: number; log: number } {
    if (this.breaks.length || !(this.span > 0)) return null;
    return { slope: 1 / this.span, offset: -this.origin / this.span, log: 0 };
  }

  private pack(value: number) {
    if (!this.breaks.length) return value;
    let packed = 0, last = 0;
    for (const brk of this.breaks) {
      if (value <= brk.vmax) {
        return packed + (value > brk.vmin
          ? brk.vmin - last + (value - brk.vmin) / (brk.vmax - brk.vmin) * brk.gapReal
          : value - last);
      }
      packed += brk.vmin - last + brk.gapReal;
      last = brk.vmax;
    }
    return packed + value - last;
  }
  private unpack(packed: number) {
    if (!this.breaks.length) return packed;
    let from = 0, last = 0;
    for (const brk of this.breaks) {
      const start = from + brk.vmin - last, end = start + brk.gapReal;
      if (packed <= end) {
        return packed > start
          ? brk.vmin + (packed - start) / (end - start) * (brk.vmax - brk.vmin)
          : last + packed - from;
      }
      from = end;
      last = brk.vmax;
    }
    return last + packed - from;
  }
}

// ---- axis breaks

export function parseBreaks(options: any[], parse: (value: any) => number, noNegative = false): Break[] {
  const out: Break[] = [];
  for (const option of isArray(options) ? options : options ? [options] : []) {
    if (!option || option.start == null || option.end == null || option.isExpanded) continue;
    let vmin = parse(option.start), vmax = parse(option.end);
    if (isNaN(vmin) || isNaN(vmax)) continue;
    const gapParsed: Break['gapParsed'] = { type: 'tpAbs', val: 0 };
    const gap = option.gap;
    if (isString(gap) && /%$/.test(trim(gap))) {
      const portion = parseFloat(gap) / 100;
      gapParsed.type = 'tpPrct';
      gapParsed.val = portion >= 0 && portion < 1 - 1e-5 ? portion : 0;
    }
    else if (gap != null) {
      const size = parse(gap);
      gapParsed.val = isFinite(size) && size > 0 ? size : 0;
    }
    if (vmin === vmax) { gapParsed.type = 'tpAbs'; gapParsed.val = 0; }
    if (noNegative) { vmin = Math.max(vmin, 0); vmax = Math.max(vmax, 0); }
    if (vmin > vmax) [vmin, vmax] = [vmax, vmin];
    out.push({ vmin, vmax, gapParsed, gapReal: 0, breakOption: { ...option } });
  }
  out.sort((a, b) => a.vmin - b.vmin);
  let end = -Infinity;
  return out.filter(brk => {
    const free = end <= brk.vmin;
    end = brk.vmax;
    return free;
  });
}

/** The part of a break inside the extent, or null. */
function clampBreak(brk: Break, extent: number[]): Break {
  const vmin = Math.max(brk.vmin, extent[0]), vmax = Math.min(brk.vmax, extent[1]);
  return vmin < vmax || (vmin === vmax && vmin > extent[0] && vmin < extent[1]) ? { ...brk, vmin, vmax } : null;
}

/**
 * Turns gaps given in percent into values. A percentage is a share of the axis as
 * finally drawn, so the shares and the space they leave have to be solved together.
 * A break cut by an end of the axis counts only for the part that shows.
 */
function fitGaps(breaks: Break[], extent: number[]) {
  let percentSum = 0, space = extent[1] - extent[0], shares = 1;
  for (const brk of breaks) {
    const { type, val } = brk.gapParsed;
    if (type === 'tpPrct') percentSum += val;
    const seen = clampBreak(brk, extent);
    if (!seen) continue;
    const cutLow = seen.vmin !== brk.vmin, cutHigh = seen.vmax !== brk.vmax;
    if (cutLow && cutHigh) continue;
    const width = seen.vmax - seen.vmin;
    const portion = cutLow || cutHigh ? width / (brk.vmax - brk.vmin) : 1;
    if (type === 'tpAbs') space += (val - width) * portion;
    else {
      space -= width * portion;
      shares -= val * portion;
    }
  }
  const total = Math.max(percentSum * space / shares, 0);
  for (const brk of breaks) {
    const { type, val } = brk.gapParsed;
    brk.gapReal = type === 'tpAbs' ? val : percentSum ? total * val / percentSum || 0 : 0;
  }
}

function dropTicksNearBreaks<T>(ticks: T[], breaks: Break[], how: TickOptions['pruneByBreak'], valueOf: (tick: T) => number, interval: number, extent: number[]): T[] {
  if (how === 'no' || !breaks.length) return ticks;
  const gap = interval * 3 / 4;
  const seen = breaks.map(brk => clampBreak(brk, extent)).filter(Boolean);
  return ticks.filter(tick => {
    const v = valueOf(tick);
    if (how === 'preserve_extent_bound' && (v === extent[0] || v === extent[1])) return true;
    return !seen.some(brk => v > brk.vmin - gap && v < brk.vmax + gap);
  });
}

function addBreakTicks(ticks: Tick[], breaks: Break[], extent: number[], timeOf?: (brk: Break) => Tick['time']): Tick[] {
  if (!breaks.length) return ticks;
  for (const brk of breaks) {
    const parsedBreak = clampBreak(brk, extent);
    if (!parsedBreak) continue;
    const time = timeOf && timeOf(parsedBreak);
    ticks.push({ value: parsedBreak.vmin, break: { type: 'vmin', parsedBreak }, time });
    ticks.push({ value: parsedBreak.vmax, break: { type: 'vmax', parsedBreak }, time });
  }
  return ticks.sort((a, b) => a.value - b.value);
}

/** How many more intervals to go to get past a break the tick has landed in. */
function stepsPastBreak(breaks: Break[], value: number, steps: (from: number, to: number) => number): number {
  for (const brk of breaks) if (brk.vmin < value && value < brk.vmax) return steps(value, brk.vmax);
  return 0;
}

export const breakId = (option: any) => option.start + '_\0_' + option.end;
/** Pairs of indices of the items at the start and end of the same break. */
export function breakPairs<T>(items: T[], breakOf: (item: T) => Tick['break']): [number, number][] {
  const out: [number, number][] = [];
  items.forEach((item, i) => {
    const start = breakOf(item);
    if (!start || start.type !== 'vmin') return;
    const id = breakId(start.parsedBreak.breakOption);
    const j = items.findIndex(other => {
      const end = breakOf(other);
      return end && end.type === 'vmax' && breakId(end.parsedBreak.breakOption) === id;
    });
    if (j >= 0) out.push([i, j]);
  });
  return out;
}

// ---- numbers

export class IntervalScale extends Scale {
  static type = 'interval';
  type = 'interval';
  protected config: IntervalConfig = { interval: 0, intervalPrecision: 2 };

  constructor(settings: { breaks?: any[] } = {}) {
    super();
    if (settings.breaks) this.breaks = parseBreaks(settings.breaks, v => this.parse(v));
  }
  parse(value: any): number { return value == null || value === '' ? NaN : Number(value); }

  /** The extent, in the space the interval is counted in. */
  tickExtent(): number[] { return this.effective; }
  getConfig(): IntervalConfig { return { ...this.config }; }
  setConfig(config: IntervalConfig) {
    this.config = {
      interval: config.interval,
      intervalPrecision: config.intervalPrecision ?? intervalPrecision(config.interval),
      intervalCount: config.intervalCount,
      niceExtent: config.niceExtent ? config.niceExtent.slice() : this.tickExtent().slice(),
    };
  }

  /** Ticks in the space the interval is counted in. */
  linearTicks(options: TickOptions = {}): Tick[] {
    const { interval, intervalPrecision: precision, intervalCount, niceExtent } = this.config;
    const extent = this.tickExtent(), breaks = this.breaks;
    const ticks: Tick[] = [];
    if (!interval) return ticks;
    if (options.breakTicks === 'only_break' && breaks.length) return addBreakTicks(ticks, breaks, extent);
    if (extent[0] < niceExtent[0]) {
      ticks.push({ value: options.expandToNicedExtent ? round(niceExtent[0] - interval, precision) : extent[0] });
    }
    const steps = (from: number, to: number) => Math.round((to - from) / interval);
    for (let value = niceExtent[0], i = 0; ; i++) {
      if (intervalCount == null) {
        if (!(value <= niceExtent[1]) || !isFinite(value) || !isFinite(niceExtent[1])) break;
      }
      else {
        if (i > intervalCount) break;
        value = i === intervalCount ? niceExtent[1] : Math.min(value, niceExtent[1]);
      }
      ticks.push({ value });
      const next = round(value + interval, precision);
      value = breaks.length ? round(next + Math.max(stepsPastBreak(breaks, next, steps), 0) * interval, precision) : next;
      if (value === ticks[ticks.length - 1].value) break;
      if (ticks.length > MAX_TICKS) return [];
    }
    const last = ticks.length ? ticks[ticks.length - 1].value : niceExtent[1];
    if (extent[1] > last) ticks.push({ value: options.expandToNicedExtent ? round(last + interval, precision) : extent[1] });
    if (!breaks.length) return ticks;
    const kept = dropTicksNearBreaks(ticks, breaks, options.pruneByBreak, tick => tick.value, interval, extent);
    return options.breakTicks === 'none' ? kept : addBreakTicks(kept, breaks, extent);
  }
  getTicks(options?: TickOptions): Tick[] { return this.linearTicks(options); }
  getMinorTicks(split: number): number[][] { return minorTicks(this, split, this.breaks, this.config.interval); }

  getLabel(tick: { value: number }, options?: { precision?: number | 'auto' }): string {
    if (tick == null) return '';
    let precision: any = options && options.precision;
    if (precision == null) precision = getPrecision(tick.value) || 0;
    else if (precision === 'auto') precision = this.config.intervalPrecision;
    return addCommas(round(tick.value, precision, true));
  }

  /**
   * Chooses a round interval and rounds the free ends outwards to it.
   * `fixed` tells which ends must not move.
   */
  calcNice(options: { splitNumber?: number; minInterval?: number; maxInterval?: number; interval?: number; fixed?: boolean[]; containShape?: boolean }) {
    const fixed = options.fixed || [];
    const before = this.tickExtent().slice();
    this.setTickExtent(validExtent(before, fixed, options.containShape), before);
    const extent = this.tickExtent().slice();
    const interval = this.niceInterval(options), precision = intervalPrecision(interval);
    const config: IntervalConfig = {
      interval, intervalPrecision: precision,
      niceExtent: [round(Math.ceil(extent[0] / interval) * interval, precision), round(Math.floor(extent[1] / interval) * interval, precision)],
    };
    if (!fixed[0]) extent[0] = round(Math.floor(extent[0] / interval) * interval, precision);
    if (!fixed[1]) extent[1] = round(Math.ceil(extent[1] / interval) * interval, precision);
    if (options.interval != null) {
      config.interval = options.interval;
      config.intervalPrecision = intervalPrecision(options.interval);
      config.niceExtent = extent.slice();
    }
    this.setTickExtent(extent, before);
    this.setConfig(config);
  }
  protected niceInterval({ splitNumber, minInterval, maxInterval }: any): number {
    let interval = nice(this.effectiveSpan() / splitCount(splitNumber, 5), NICE_MODE_ROUND);
    if (minInterval != null && interval < minInterval) interval = minInterval;
    if (maxInterval != null && interval > maxInterval) interval = maxInterval;
    return interval;
  }
  /** Sets the extent in tick space; an end that did not move from `before` keeps its exact value. */
  setTickExtent(extent: number[], _before: number[]) { this.setExtent(extent[0], extent[1]); }
}
Scale.registerClass(IntervalScale);

/** Makes an extent with some length out of anything. */
export function validExtent(raw: number[], fixed: boolean[], containShape?: boolean): number[] {
  let [lo, hi] = raw;
  if (lo === hi) {
    if (lo !== 0) {
      const half = Math.abs(lo) / 2;
      if (!fixed[1]) hi += half;
      lo -= half;
    }
    else if (containShape) { lo = -1; hi = 1; }
    else hi = 1;
  }
  if (!isFinite(lo) || !isFinite(hi)) return [0, 1];
  return hi < lo ? [hi, lo] : [lo, hi];
}

function minorTicks(scale: Scale, split: number, breaks: Break[], interval: number): number[][] {
  const ticks = scale.getTicks({ expandToNicedExtent: true });
  const extent = scale.getExtent();
  const out: number[][] = [];
  for (let i = 1; i < ticks.length; i++) {
    const from = ticks[i - 1], to = ticks[i];
    if (from.break || to.break) continue;
    const step = (to.value - from.value) / split, precision = intervalPrecision(step);
    const group: number[] = [];
    for (let k = 1; k < split; k++) {
      const value = round(from.value + k * step, precision);
      if (value > extent[0] && value < extent[1]) group.push(value);
    }
    out.push(dropTicksNearBreaks(group, breaks, 'auto', v => v, interval, extent));
  }
  return out;
}

export class LogScale extends IntervalScale {
  static type = 'log';
  type = 'log';
  base: number;
  private exact = new Map<number, number>();
  private realBreaks: Break[] = [];
  private linear = [Infinity, -Infinity];

  constructor(settings: { logBase?: number; breaks?: any[] } = {}) {
    super();
    this.base = settings.logBase || 10;
    if (settings.breaks) {
      this.realBreaks = parseBreaks(settings.breaks, v => this.parse(v), true);
      this.breaks = this.realBreaks.map(brk => {
        const vmin = this.straighten(brk.vmin), vmax = this.straighten(brk.vmax), { type, val } = brk.gapParsed;
        return { ...brk, vmin, vmax, gapParsed: { type, val: type === 'tpAbs' ? this.straighten(brk.vmin + val) - vmin : val } };
      });
    }
  }
  needTransform() { return true; }
  protected straighten(value: number) { return Math.log(value) / Math.log(this.base); }
  /** Powers are inexact; ends of the axis and of breaks come back as they went in. */
  protected unstraighten(value: number) { return this.exact.get(value) ?? Math.pow(this.base, value); }
  tickExtent() { return this.linear; }
  get above() { return 0; }
  sanitize(value: number, dataExtent: number[]) {
    return validBounds(dataExtent[0], dataExtent[1]) && validNumber(value) && value <= 0 ? dataExtent[0] : value;
  }
  defaultStartValue() { return 1; }

  setExtent(lo: number, hi: number) {
    if (!validBounds(lo, hi) || lo <= 0) return;
    this.linear = [this.straighten(lo), this.straighten(hi)];
    this.remember([lo, hi]);
    super.setExtent(lo, hi);
  }
  setMappingExtent(lo: number, hi: number) { if (lo > 0) super.setMappingExtent(lo, hi); }
  setTickExtent(extent: number[], before: number[]) {
    const old = this.effective;
    const real = extent.map((v, i) => v === before[i] ? old[i] : Math.pow(this.base, v));
    this.linear = extent.slice();
    this.remember(real);
    this.effective = real;
    this.settle();
  }
  private remember(real: number[]) {
    this.exact = new Map([[this.linear[0], real[0]], [this.linear[1], real[1]]]);
    this.breaks.forEach((brk, i) => this.exact.set(brk.vmin, this.realBreaks[i].vmin).set(brk.vmax, this.realBreaks[i].vmax));
  }
  coefficients() {
    const plain = super.coefficients();
    return plain && { ...plain, slope: plain.slope / Math.log(this.base), log: 1 };
  }

  getTicks(options?: TickOptions): Tick[] {
    return this.linearTicks(options).map(tick => {
      const value = this.unstraighten(tick.value);
      if (!tick.break) return { value };
      const { type, parsedBreak } = tick.break;
      const vmin = this.unstraighten(parsedBreak.vmin), vmax = this.unstraighten(parsedBreak.vmax);
      const original = find(this.realBreaks, brk => breakId(brk.breakOption) === breakId(parsedBreak.breakOption));
      return { value: type === 'vmin' ? vmin : vmax, break: { type, parsedBreak: { ...original, vmin, vmax } } };
    });
  }
  getMinorTicks(split: number) { return minorTicks(this, split, this.realBreaks, this.config.interval); }
  protected niceInterval({ splitNumber }: any) {
    const span = this.effectiveSpan(), interval = Math.max(quantity(span), 1);
    return splitCount(splitNumber, 10) / span * interval <= 0.5 ? interval * 10 : interval;
  }
}
Scale.registerClass(LogScale);

// ---- categories

export class OrdinalScale extends Scale {
  static type = 'ordinal';
  type = 'ordinal';
  private meta: OrdinalMeta;
  /** With sorted categories: which category is at a place, and the place of a category. */
  private atPlace: number[] = null;
  private placeOf: number[] = null;

  constructor(settings: { ordinalMeta?: any; extent?: number[] } = {}) {
    super();
    let meta = settings.ordinalMeta || new OrdinalMeta();
    if (isArray(meta)) meta = new OrdinalMeta(meta.map((item: any) => isObject(item) ? item.value : item));
    this.meta = meta;
    const extent = settings.extent || [0, meta.categories.length - 1];
    this.setExtent(extent[0], extent[1]);
  }
  parse(value: any): number {
    if (value == null) return NaN;
    return isString(value) ? this.meta.getOrdinal(value) ?? NaN : Math.round(value);
  }
  getOrdinalMeta() { return this.meta; }
  count() { return this.effective[1] - this.effective[0] + 1; }

  setSortInfo(info: { ordinalNumbers: number[] }) {
    this.atPlace = this.placeOf = null;
    if (info == null) return;
    const total = this.meta.categories.length;
    const at: number[] = [], place: number[] = [];
    for (const ordinal of info.ordinalNumbers.slice(0, total)) { place[ordinal] = at.length; at.push(ordinal); }
    for (let ordinal = 0; at.length < total; ordinal++) {
      if (place[ordinal] == null) { place[ordinal] = at.length; at.push(ordinal); }
    }
    this.atPlace = at;
    this.placeOf = place;
  }
  protected straighten(ordinal: number) { return this.placeOf ? this.placeOf[ordinal] ?? ordinal : ordinal; }
  protected unstraighten(place: number) { return this.getRawOrdinalNumber(place); }
  protected settle() {
    // The extent of a category scale counts places, not categories.
    const sorted = this.placeOf;
    this.placeOf = null;
    super.settle();
    this.placeOf = sorted;
  }
  effectiveSpan() { return this.effective[1] - this.effective[0]; }
  getRawOrdinalNumber(place: number) { return this.atPlace ? this.atPlace[place] ?? place : place; }
  isSorted() { return !!this.atPlace; }
  scale(portion: number) {
    const extent = this.mapping || this.effective;
    return this.getRawOrdinalNumber(Math.round(portion * (extent[1] - extent[0]) + extent[0]));
  }
  contain(ordinal: number) {
    return super.contain(this.straighten(ordinal)) && ordinal >= 0 && ordinal < this.meta.categories.length;
  }
  coefficients() { return this.placeOf ? null : super.coefficients(); }

  getTicks(): Tick[] {
    const out: Tick[] = [];
    this.eachTick(0, tick => out.push(tick));
    return out;
  }
  /** Every (interval + 1)-th category, plus the first and last ones. */
  eachTick(interval: number, visit: (tick: Tick, atEnd: boolean) => void) {
    const [first, last] = this.effective;
    const step = Math.max((interval || 0) + 1, 1);
    let start = first;
    if (start !== 0 && step > 1 && this.count() / step > 2) start = Math.round(Math.ceil(start / step) * step);
    if (start !== first) visit({ value: first, offInterval: true }, true);
    let value = start;
    for (; value <= last; value += step) visit({ value, offInterval: false }, value === first || value === last);
    if (value - step !== last && isFinite(last)) visit({ value: last, offInterval: true }, true);
  }
  getLabel(tick: { value: number }): string {
    if (this.blank) return undefined;
    const category = this.meta.categories[this.getRawOrdinalNumber(tick.value)];
    return category == null ? '' : category + '';
  }
}
Scale.registerClass(OrdinalScale);

// ---- time

const LEVELS: [TimeUnit, number][] = [
  ['second', ONE_SECOND], ['minute', ONE_MINUTE], ['hour', ONE_HOUR], ['quarter-day', ONE_HOUR * 6],
  ['half-day', ONE_HOUR * 12], ['day', ONE_DAY * 1.2], ['half-week', ONE_DAY * 3.5], ['week', ONE_DAY * 7],
  ['month', ONE_DAY * 31], ['quarter', ONE_DAY * 95], ['half-year', ONE_YEAR / 2], ['year', ONE_YEAR],
];
const firstAbove = (value: number, table: [number, number][], fallback: number) => {
  for (const [limit, out] of table) if (value > limit) return out;
  return fallback;
};
const SIXTIETHS: [number, number][] = [[30, 30], [20, 20], [15, 15], [10, 10], [5, 5], [2, 2]];
const UNIT_STEP: Record<PrimaryTimeUnit, (approx: number) => number> = {
  year: approx => Math.max(1, Math.round(approx / ONE_DAY / 365)),
  month: approx => firstAbove(approx / (30 * ONE_DAY), [[6, 6], [3, 3], [2, 2]], 1),
  day: approx => firstAbove(approx / ONE_DAY, [[16, 16], [7.5, 7], [3.5, 4], [1.5, 2]], 1),
  hour: approx => firstAbove(approx / ONE_HOUR, [[12, 12], [6, 6], [3.5, 4], [2, 2]], 1),
  minute: approx => firstAbove(approx / ONE_MINUTE, SIXTIETHS, 1),
  second: approx => firstAbove(approx / ONE_SECOND, SIXTIETHS, 1),
  millisecond: approx => Math.max(nice(approx, NICE_MODE_ROUND), 1),
};
const FIELD: Record<PrimaryTimeUnit, string> = {
  year: 'FullYear', month: 'Month', day: 'Date', hour: 'Hours', minute: 'Minutes', second: 'Seconds', millisecond: 'Milliseconds',
};
const sameUnit = (unit: PrimaryTimeUnit, a: number, b: number, utc: boolean) =>
  roundTime(new Date(a), unit, utc).getTime() === roundTime(new Date(b), unit, utc).getTime();

export class TimeScale extends Scale {
  static type = 'time';
  type = 'time';
  private interval = 0;
  private approx = 0;
  private lowest: TimeUnit;
  private utc: boolean;
  private locale: any;

  constructor(settings: { locale?: any; useUTC?: boolean; breaks?: any[] } = {}) {
    super();
    this.utc = !!settings.useUTC;
    this.locale = settings.locale;
    if (settings.breaks) this.breaks = parseBreaks(settings.breaks, v => this.parse(v));
  }
  parse(value: any): number { return typeof value === 'number' ? Math.round(value) : +parseDate(value); }

  getLabel(tick: { value: number }): string {
    const unit = getDefaultFormatPrecisionOfInterval(getPrimaryTimeUnit(this.lowest));
    return format(tick.value, fullLeveledFormatter[unit] || fullLeveledFormatter.second, this.utc, this.locale);
  }
  getFormattedLabel(tick: Tick, index: number, formatter: any): string {
    return leveledFormat(tick, index, formatter, this.locale, this.utc);
  }

  calcNice(options: { splitNumber?: number; minInterval?: number; maxInterval?: number }) {
    let [lo, hi] = this.effective;
    if (lo === hi) { lo -= ONE_DAY; hi += ONE_DAY; }
    if (!isFinite(lo) || !isFinite(hi)) {
      const now = new Date();
      hi = +new Date(now.getFullYear(), now.getMonth(), now.getDate());
      lo = hi - ONE_DAY;
    }
    this.setExtent(lo, hi);
    let approx = this.effectiveSpan() / splitCount(options.splitNumber, 10);
    if (options.minInterval != null && approx < options.minInterval) approx = options.minInterval;
    if (options.maxInterval != null && approx > options.maxInterval) approx = options.maxInterval;
    let at = LEVELS.findIndex(level => level[1] >= approx);
    if (at < 0) at = LEVELS.length - 1;
    this.approx = approx;
    this.interval = LEVELS[at][1];
    this.lowest = LEVELS[Math.max(at - 1, 0)][0];
  }

  getTicks(options: TickOptions = {}): Tick[] {
    if (!this.interval) return [];
    const extent = this.effective, breaks = this.breaks, utc = this.utc;
    if (breaks.length && options.breakTicks === 'only_break') return addBreakTicks([], breaks, extent);
    const ticks = this.makeTicks();
    if (!breaks.length) return ticks;
    let upper = primaryTimeUnits.length - 1, level = 0;
    for (const { time } of ticks) {
      upper = Math.min(upper, primaryTimeUnits.indexOf(time.upperTimeUnit));
      level = Math.max(level, time.level);
    }
    const kept = dropTicksNearBreaks(ticks, breaks, options.pruneByBreak, tick => tick.value, this.approx, extent);
    if (options.breakTicks === 'none') return kept;
    const indexOfUnit = (value: number) => primaryTimeUnits.indexOf(getUnitFromValue(value, utc));
    return addBreakTicks(kept, breaks, extent, brk => {
      const differs = primaryTimeUnits.findIndex(unit => !sameUnit(unit, brk.vmin, brk.vmax, utc));
      const from = Math.min(Math.max(differs, 0), upper);
      const to = Math.max(from, indexOfUnit(brk.vmin), indexOfUnit(brk.vmax));
      return { level, lowerTimeUnit: primaryTimeUnits[to], upperTimeUnit: primaryTimeUnits[from] };
    });
  }
  getMinorTicks(split: number) { return minorTicks(this, split, this.breaks, this.interval); }

  /** Adds ticks unit by unit — years, months within them, … — until there are enough. */
  private makeTicks(): Tick[] {
    const { utc, approx } = this, [lo, hi] = this.effective;
    const wanted = this.effectiveSpan() / approx;
    const levels: number[][] = [];
    let total = 0, count = 0;
    for (let u = 0; u < timeUnits.length; u++) {
      const unit = timeUnits[u] as PrimaryTimeUnit;
      if (!isPrimaryTimeUnit(unit)) continue;
      if (!sameUnit(unit, lo, hi, utc)) {
        const found = this.unitTicks(unit, levels[levels.length - 1], () => total++ > MAX_TICKS);
        if (found.length) {
          const before = count;
          const unique = Array.from(new Set(found.map(t => t.value))).sort((a, b) => a - b);
          for (const value of unique) if (value >= lo && value <= hi) count++;
          if (count > wanted * 1.5 && before > wanted / 1.5) break;
          levels.push(unique);
          if (count > wanted || this.lowest === unit) break;
        }
      }
    }
    const inside = levels.map(level => level.filter(v => v >= lo && v <= hi)).filter(level => level.length);
    const ticks = new Map<number, Tick>();
    inside.forEach((level, i) => {
      for (const value of level) {
        if (ticks.has(value)) continue;
        const unit = getUnitFromValue(value, utc);
        ticks.set(value, { value, time: { level: inside.length - 1 - i, upperTimeUnit: unit, lowerTimeUnit: unit } });
      }
    });
    const out = Array.from(ticks.values()).sort((a, b) => a.value - b.value);
    const end = (value: number): Tick => {
      const unit = getUnitFromValue(value, utc);
      return { value, notNice: true, time: { level: 0, upperTimeUnit: unit, lowerTimeUnit: unit } };
    };
    if (!out.length || out[0].value > lo) out.unshift(end(lo));
    if (out[out.length - 1].value < hi) out.push(end(hi));
    return out;
  }
  private unitTicks(unit: PrimaryTimeUnit, parents: number[], tooMany: () => boolean): { value: number }[] {
    const { utc } = this, [lo, hi] = this.effective;
    const step = UNIT_STEP[unit](this.approx);
    const field = (utc ? 'UTC' : '') + FIELD[unit];
    const read = 'get' + field, write = 'set' + field;
    const out: { value: number }[] = [];
    if (!parents) {
      const above = primaryTimeUnits[Math.max(0, primaryTimeUnits.indexOf(unit) - 1)];
      parents = [roundTime(new Date(lo), above, utc).getTime(), hi];
    }
    let approxStep = 0;
    if (this.breaks.length) {
      const probe: any = new Date(0);
      probe[write](1);
      const from = probe.getTime();
      probe[write](1 + step);
      approxStep = probe.getTime() - from;
    }
    for (let i = 0; i < parents.length - 1; i++) {
      const start = parents[i], end = parents[i + 1];
      if (start === end || end < lo || start > hi) continue;
      const date: any = new Date(start);
      let value = start;
      while (value < end && value <= hi) {
        out.push({ value });
        if (tooMany()) break;
        date[write](date[read]() + step);
        value = date.getTime();
        if (approxStep) {
          const more = stepsPastBreak(this.breaks, value, (from, to) => Math.max(0, Math.round((to - from) / approxStep)));
          if (more > 0) {
            date[write](date[read]() + more * step);
            value = date.getTime();
          }
        }
      }
      // The tick after the last one, even outside the axis, ends the span of the next unit.
      out.push({ value });
    }
    return out;
  }
}
Scale.registerClass(TimeScale);
