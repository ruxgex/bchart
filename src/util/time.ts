// Time formatting and rounding, in local time or UTC.

import { parseDate } from './number.ts';
import { isArray, isFunction, isObject, isString } from './util.ts';
import { getLocale } from '../model/locale.ts';

export const ONE_SECOND = 1000;
export const ONE_MINUTE = ONE_SECOND * 60;
export const ONE_HOUR = ONE_MINUTE * 60;
export const ONE_DAY = ONE_HOUR * 24;
export const ONE_YEAR = ONE_DAY * 365;

export const primaryTimeUnits = ['year', 'month', 'day', 'hour', 'minute', 'second', 'millisecond'] as const;
export const timeUnits = [
  'year', 'half-year', 'quarter', 'month', 'week', 'half-week', 'day',
  'half-day', 'quarter-day', 'hour', 'minute', 'second', 'millisecond',
] as const;
export type PrimaryTimeUnit = typeof primaryTimeUnits[number];
export type TimeUnit = typeof timeUnits[number];

const UNIT_PATTERN: Record<PrimaryTimeUnit, RegExp> = {
  year: /({yyyy}|{yy})/,
  month: /({MMMM}|{MMM}|{MM}|{M})/,
  day: /({dd}|{d})/,
  hour: /({HH}|{H}|{hh}|{h})/,
  minute: /({mm}|{m})/,
  second: /({ss}|{s})/,
  millisecond: /({SSS}|{S})/,
};
const DEFAULT_TEMPLATE: Record<PrimaryTimeUnit, string> = {
  year: '{yyyy}',
  month: '{MMM}',
  day: '{d}',
  hour: '{HH}:{mm}',
  minute: '{HH}:{mm}',
  second: '{HH}:{mm}:{ss}',
  millisecond: '{HH}:{mm}:{ss} {SSS}',
};
const FULL_DAY = '{yyyy}-{MM}-{dd}';
export const fullLeveledFormatter: Record<PrimaryTimeUnit, string> = {
  year: '{yyyy}',
  month: '{yyyy}-{MM}',
  day: FULL_DAY,
  hour: `${FULL_DAY} ${DEFAULT_TEMPLATE.hour}`,
  minute: `${FULL_DAY} ${DEFAULT_TEMPLATE.minute}`,
  second: `${FULL_DAY} ${DEFAULT_TEMPLATE.second}`,
  millisecond: `${FULL_DAY} {HH}:{mm}:{ss} {SSS}`,
};

/** `templates[lowest unit][highest unit] = [plain, highlighted]` */
export type LeveledTemplates = Record<string, Record<string, string[]>>;

export function parseTimeAxisLabelFormatter(formatter: any): string | Function | LeveledTemplates {
  if (isString(formatter) || isFunction(formatter)) return formatter;
  const option = formatter || {};
  const highlight = primaryTimeUnits.every(unit => option[unit] == null);
  const templates: LeveledTemplates = {};
  primaryTimeUnits.forEach((lowest, lowestIndex) => {
    const byUpper = option[lowest];
    const out: Record<string, string[]> = templates[lowest] = {};
    let lower: string = null;
    for (let i = lowestIndex; i >= 0; i--) {
      const upper = primaryTimeUnits[i];
      const own = isObject(byUpper) && !isArray(byUpper) ? byUpper[upper] : byUpper;
      let list: string[];
      if (isArray(own)) {
        list = own.slice();
        lower = list[0] || '';
      } else if (isString(own)) {
        lower = own;
        list = [lower];
      } else {
        if (lower == null) lower = DEFAULT_TEMPLATE[lowest];
        else if (!UNIT_PATTERN[upper].test(lower)) lower = `${templates[upper][upper][0]} ${lower}`;
        list = [lower];
        if (highlight) list[1] = `{primary|${lower}}`;
      }
      out[upper] = list;
    }
  });
  return templates;
}

export const pad = (value: string | number, length: number): string => String(value).padStart(length, '0');

export function getPrimaryTimeUnit(unit: TimeUnit): PrimaryTimeUnit {
  switch (unit) {
    case 'half-year': case 'quarter': return 'month';
    case 'week': case 'half-week': return 'day';
    case 'half-day': case 'quarter-day': return 'hour';
    default: return unit;
  }
}
export const isPrimaryTimeUnit = (unit: TimeUnit) => unit === getPrimaryTimeUnit(unit);

export function getDefaultFormatPrecisionOfInterval(unit: PrimaryTimeUnit): PrimaryTimeUnit {
  return unit === 'year' || unit === 'month' ? 'day' : unit === 'millisecond' ? 'millisecond' : 'second';
}

/** Calendar fields of a moment, `month` counting from 0. */
export interface DateParts { year: number; month: number; date: number; day: number; hours: number; minutes: number; seconds: number; ms: number }
export function dateParts(date: Date, utc: boolean): DateParts {
  return utc ? {
    year: date.getUTCFullYear(), month: date.getUTCMonth(), date: date.getUTCDate(), day: date.getUTCDay(),
    hours: date.getUTCHours(), minutes: date.getUTCMinutes(), seconds: date.getUTCSeconds(), ms: date.getUTCMilliseconds(),
  } : {
    year: date.getFullYear(), month: date.getMonth(), date: date.getDate(), day: date.getDay(),
    hours: date.getHours(), minutes: date.getMinutes(), seconds: date.getSeconds(), ms: date.getMilliseconds(),
  };
}

const TOKEN = /{(yyyy|yy|Q|MMMM|MMM|MM|M|dd|d|eeee|ee|e|HH|H|hh|h|mm|m|ss|s|SSS|S|a|A)}/g;
export function format(time: any, template: string, isUTC?: boolean, lang?: any): string {
  const p = dateParts(parseDate(time), isUTC);
  let names: any;
  const locale = (key: string) => (names || (names = (lang && lang.get ? lang : getLocale(lang)).get('time')))[key];
  const h12 = (p.hours - 1) % 12 + 1;
  return (template || '').replace(TOKEN, (_, token) => {
    switch (token) {
      case 'yyyy': return `${p.year}`;
      case 'yy': return pad(p.year % 100, 2);
      case 'Q': return `${Math.floor(p.month / 3) + 1}`;
      case 'MMMM': return locale('month')[p.month];
      case 'MMM': return locale('monthAbbr')[p.month];
      case 'MM': return pad(p.month + 1, 2);
      case 'M': return `${p.month + 1}`;
      case 'dd': return pad(p.date, 2);
      case 'd': return `${p.date}`;
      case 'eeee': return locale('dayOfWeek')[p.day];
      case 'ee': return locale('dayOfWeekAbbr')[p.day];
      case 'e': return `${p.day}`;
      case 'HH': return pad(p.hours, 2);
      case 'H': return `${p.hours}`;
      case 'hh': return pad(h12, 2);
      case 'h': return `${h12}`;
      case 'mm': return pad(p.minutes, 2);
      case 'm': return `${p.minutes}`;
      case 'ss': return pad(p.seconds, 2);
      case 's': return `${p.seconds}`;
      case 'SSS': return pad(p.ms, 3);
      case 'S': return `${p.ms}`;
      case 'a': return p.hours >= 12 ? 'pm' : 'am';
      default: return p.hours >= 12 ? 'PM' : 'AM';
    }
  });
}

export function leveledFormat(tick: any, index: number, formatter: any, lang: any, isUTC: boolean): string {
  let template: string;
  if (isString(formatter)) template = formatter;
  else if (isFunction(formatter)) {
    const extra: any = { time: tick.time, level: tick.time ? tick.time.level : 0 };
    if (tick.break) extra.break = { type: tick.break.type, start: tick.break.parsedBreak.vmin, end: tick.break.parsedBreak.vmax };
    template = formatter(tick.value, index, extra);
  } else if (tick.time) {
    const levels = formatter[tick.time.lowerTimeUnit][tick.time.upperTimeUnit];
    template = levels[Math.min(tick.time.level, levels.length - 1)] || '';
  } else {
    const unit = getUnitFromValue(tick.value, isUTC);
    template = formatter[unit][unit][0];
  }
  return format(new Date(tick.value), template, isUTC, lang);
}

/** The coarsest unit whose boundary the moment sits on. */
export function getUnitFromValue(value: any, isUTC: boolean): PrimaryTimeUnit {
  const p = dateParts(parseDate(value), isUTC);
  if (p.ms) return 'millisecond';
  if (p.seconds) return 'second';
  if (p.minutes) return 'minute';
  if (p.hours) return 'hour';
  if (p.date !== 1) return 'day';
  return p.month ? 'month' : 'year';
}

/** Rounds `date` down in place. */
export function roundTime(date: Date, unit: PrimaryTimeUnit, isUTC?: boolean): Date {
  const keep = primaryTimeUnits.indexOf(unit);
  if (isUTC) {
    if (keep < 1) date.setUTCMonth(0);
    if (keep < 2) date.setUTCDate(1);
    if (keep < 3) date.setUTCHours(0);
    if (keep < 4) date.setUTCMinutes(0);
    if (keep < 5) date.setUTCSeconds(0);
    if (keep < 6) date.setUTCMilliseconds(0);
  } else {
    if (keep < 1) date.setMonth(0);
    if (keep < 2) date.setDate(1);
    if (keep < 3) date.setHours(0);
    if (keep < 4) date.setMinutes(0);
    if (keep < 5) date.setSeconds(0);
    if (keep < 6) date.setMilliseconds(0);
  }
  return date;
}
