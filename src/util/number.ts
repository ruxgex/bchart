// Numeric helpers, ported from ECharts (util/number.ts) because rounding and "nice" rules
// decide where ticks land.
import { isString } from './util.ts';

export const MAX_SAFE_INTEGER = Number.MAX_SAFE_INTEGER;
const MAX_FIXED = 20;

export function linearMap(value: number, domain: ArrayLike<number>, range: ArrayLike<number>, clamp?: boolean): number {
  const d0 = domain[0], d1 = domain[1], r0 = range[0], r1 = range[1];
  const span = d1 - d0, out = r1 - r0;
  if (span === 0) return out === 0 ? r0 : (r0 + r1) / 2;
  if (clamp) {
    if (span > 0 ? value <= d0 : value >= d0) return r0;
    if (span > 0 ? value >= d1 : value <= d1) return r1;
  } else {
    if (value === d0) return r0;
    if (value === d1) return r1;
  }
  return (value - d0) / span * out + r0;
}

const POSITIONS: Record<string, string> = { center: '50%', middle: '50%', left: '0%', top: '0%', right: '100%', bottom: '100%' };

export function parsePercent(option: any, base: number, offset = 0): number {
  return parseSize(isString(option) ? POSITIONS[option] || option : option, base, offset);
}
export function parseSize(option: any, base: number, offset = 0): number {
  if (isString(option)) return option.trim().endsWith('%') ? parseFloat(option) / 100 * base + offset : parseFloat(option);
  return option == null ? NaN : +option;
}

export function round(x: any, precision?: number, asString?: false): number;
export function round(x: any, precision: number, asString: true): string;
export function round(x: any, precision?: number, asString?: boolean): any {
  if (precision == null) precision = 10;
  if (isNaN(precision)) return asString ? '' + x : +x;
  const text = (+x).toFixed(Math.min(Math.max(0, precision), MAX_FIXED));
  return asString ? text : +text;
}

export const asc = <T extends number[]>(values: T): T => values.sort((a, b) => a - b);

export function getPrecision(value: any): number {
  value = +value;
  if (isNaN(value)) return 0;
  if (value > 1e-14) {
    for (let i = 0, e = 1; i < 15; i++, e *= 10) if (Math.round(value * e) / e === value) return i;
  }
  return getPrecisionSafe(value);
}
export function getPrecisionSafe(value: any): number {
  const text = value.toString().toLowerCase();
  const e = text.indexOf('e');
  const exponent = e > 0 ? +text.slice(e + 1) : 0;
  const digits = e > 0 ? e : text.length;
  const dot = text.indexOf('.');
  return Math.max(0, (dot < 0 ? 0 : digits - 1 - dot) - exponent);
}
export function getPixelPrecision(data: number[], pixel: number[]): number {
  const dataQuantity = Math.floor(Math.log(data[1] - data[0]) / Math.LN10);
  const sizeQuantity = Math.round(Math.log(Math.abs(pixel[1] - pixel[0])) / Math.LN10);
  const precision = Math.min(Math.max(-dataQuantity + sizeQuantity, 0), MAX_FIXED);
  return isFinite(precision) ? precision : MAX_FIXED;
}
export function getAcceptableTickPrecision(data: number[], pixels: number, acceptable?: number): number {
  const span = Math.abs(data[1] - data[0]);
  if (!isFinite(span) || span === 0) return NaN;
  const precision = Math.max(0, Math.ceil(-Math.log(2 * Math.abs(acceptable || 1) * span) / Math.LN10 + Math.log(Math.abs(pixels)) / Math.LN10));
  return isFinite(precision) ? precision : NaN;
}

/** Percentages that still add up to 100 after rounding (largest remainder method). */
export function getPercentSeats(values: number[], precision: number): number[] {
  const sum = values.reduce((acc, v) => acc + (isNaN(v) ? 0 : v), 0);
  if (sum === 0) return [];
  const digits = Math.pow(10, precision);
  const votes = values.map(v => (isNaN(v) ? 0 : v) / sum * digits * 100);
  const seats = votes.map(Math.floor);
  const rest = votes.map((v, i) => v - seats[i]);
  for (let total = seats.reduce((a, b) => a + b, 0); total < digits * 100; total++) {
    let best = 0;
    for (let i = 1; i < rest.length; i++) if (rest[i] > rest[best]) best = i;
    seats[best]++;
    rest[best] = 0;
  }
  return seats.map(seat => seat / digits);
}
export const getPercentWithPrecision = (values: number[], index: number, precision: number): number =>
  values[index] ? getPercentSeats(values, precision)[index] || 0 : 0;

export function addSafe(a: number, b: number): number {
  const precision = Math.max(getPrecision(a), getPrecision(b));
  return precision > MAX_FIXED ? a + b : round(a + b, precision);
}

export const remRadian = (radian: number) => (radian % (Math.PI * 2) + Math.PI * 2) % (Math.PI * 2);
export const isRadianAroundZero = (value: number) => value > -1e-4 && value < 1e-4;

const TIME = /^(?:(\d{4})(?:[-\/](\d{1,2})(?:[-\/](\d{1,2})(?:[T ](\d{1,2})(?::(\d{1,2})(?::(\d{1,2})(?:[.,](\d+))?)?)?(Z|[\+\-]\d\d:?\d\d)?)?)?)?)?$/;

export function parseDate(value: any): Date {
  if (value instanceof Date) return value;
  if (isString(value)) {
    const m = TIME.exec(value);
    if (!m) return new Date(NaN);
    const month = +(m[2] || 1) - 1, day = +m[3] || 1, minute = +(m[5] || 0), second = +m[6] || 0;
    const milli = m[7] ? +m[7].substring(0, 3) : 0;
    let hour = +m[4] || 0;
    if (!m[8]) return new Date(+m[1], month, day, hour, minute, second, milli);
    if (m[8].toUpperCase() !== 'Z') hour -= +m[8].slice(0, 3);
    return new Date(Date.UTC(+m[1], month, day, hour, minute, second, milli));
  }
  return value == null ? new Date(NaN) : new Date(Math.round(value));
}

export function quantityExponent(value: number): number {
  if (value === 0) return 0;
  let exponent = Math.floor(Math.log(value) / Math.LN10);
  if (value / Math.pow(10, exponent) >= 10) exponent++;
  return exponent;
}
export const quantity = (value: number) => Math.pow(10, quantityExponent(value));

export const NICE_MODE_ROUND = 1;
export const NICE_MODE_MIN = 2;
export function nice(value: number, mode?: boolean | number): number {
  const exponent = quantityExponent(value);
  const unit = Math.pow(10, exponent);
  const f = value / unit;
  let nf: number;
  if (mode === NICE_MODE_MIN) nf = 1;
  else if (mode) nf = f < 1.5 ? 1 : f < 2.5 ? 2 : f < 4 ? 3 : f < 7 ? 5 : 10;
  else nf = f < 1 ? 1 : f < 2 ? 2 : f < 3 ? 3 : f < 5 ? 5 : 10;
  return round(nf * unit, -exponent);
}

export function quantile(ascending: ArrayLike<number>, p: number): number {
  const h = (ascending.length - 1) * p + 1;
  const i = Math.floor(h);
  const v = +ascending[i - 1];
  const rest = h - i;
  return rest ? v + rest * (ascending[i] - v) : v;
}

/** Orders intervals and removes their overlaps; used by piecewise visualMap. */
export function reformIntervals(list: any[]): any[] {
  const less = (a: any, b: any, side: number): boolean => a.interval[side] < b.interval[side]
    || (a.interval[side] === b.interval[side] && ((a.close[side] - b.close[side] === (!side ? 1 : -1)) || (!side && less(a, b, 1))));
  list.sort((a, b) => less(a, b, 0) ? -1 : 1);
  let current = -Infinity, currentClose = 1;
  for (let i = 0; i < list.length;) {
    const { interval, close } = list[i];
    for (let side = 0; side < 2; side++) {
      if (interval[side] <= current) {
        interval[side] = current;
        close[side] = !side ? 1 - currentClose : 1;
      }
      current = interval[side];
      currentClose = close[side];
    }
    if (interval[0] === interval[1] && close[0] * close[1] !== 1) list.splice(i, 1);
    else i++;
  }
  return list;
}

export function numericToNumber(value: any): number {
  const number = parseFloat(value);
  // eslint-disable-next-line eqeqeq
  return number == value && (number !== 0 || !isString(value) || value.indexOf('x') <= 0) ? number : NaN;
}
export const isNumeric = (value: any): boolean => !isNaN(numericToNumber(value));
export const gcd = (a: number, b: number): number => b === 0 ? a : gcd(b, a % b);
export const lcm = (a: number, b: number): number => a == null ? b : b == null ? a : a * b / gcd(a, b);
export const clamp = (value: number, lo: number, hi: number) => value < lo ? lo : value > hi ? hi : value;

/** A number from -0.5 to 0.5 that belongs to an item, so that markers stay put when the chart is drawn again. */
export function chance(seed: number): number {
  let t = Math.imul(seed + 0x6d2b79f5 | 0, 0x2c1b3c6d);
  t = Math.imul(t ^ t >>> 15, 0x297a2d39);
  return ((t ^ t >>> 14) >>> 0) / 4294967296 - 0.5;
}
