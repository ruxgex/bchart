// Text formatting shared by labels and tooltips.

import { isNumeric, numericToNumber, parseDate } from './number.ts';
import { each, encodeHTML, isArray, isFunction, isNumber, isObject, isString } from './util.ts';
import { format as formatDate, pad } from './time.ts';

export { encodeHTML, normalizeCssArray } from './util.ts';
export { truncateText } from '../render/text.ts';

export function addCommas(value: string | number): string {
  if (!isNumeric(value)) return isString(value) ? value : '-';
  const parts = String(value).split('.');
  return parts[0].replace(/(\d{1,3})(?=(?:\d{3})+(?!\d))/g, '$1,') + (parts.length > 1 ? `.${parts[1]}` : '');
}

export function toCamelCase(text: string, upperCaseFirst?: boolean): string {
  text = (text || '').toLowerCase().replace(/-(.)/g, (_, c) => c.toUpperCase());
  return upperCaseFirst && text ? text[0].toUpperCase() + text.slice(1) : text;
}

const readableText = (text: string) => text && text.trim() ? text : '-';
export function makeValueReadable(value: any, valueType: string, useUTC: boolean): string {
  const isDate = value instanceof Date;
  if (valueType === 'time' || isDate) {
    const date = valueType === 'time' ? parseDate(value) : value;
    if (!isNaN(+date)) return formatDate(date, '{yyyy}-{MM}-{dd} {HH}:{mm}:{ss}', useUTC);
    if (isDate) return '-';
  }
  if (valueType === 'ordinal') {
    return isString(value) ? readableText(value) : isNumber(value) && isFinite(value) ? `${value}` : '-';
  }
  const number = numericToNumber(value);
  if (number != null && isFinite(number)) return addCommas(number);
  return isString(value) ? readableText(value) : typeof value === 'boolean' ? `${value}` : '-';
}

const ALIAS = ['a', 'b', 'c', 'd', 'e', 'f', 'g'];
const replaceAll = (text: string, find: string, value: any) => text.split(find).join(value == null ? '' : String(value));

/** Fills `{a}`, `{b0}`, … from the fields named in `$vars`. */
export function formatTpl(template: string, params: any, encode?: boolean): string {
  const list = isArray(params) ? params : [params];
  if (!list.length) return '';
  const vars: string[] = list[0].$vars || [];
  vars.forEach((_, i) => { template = replaceAll(template, `{${ALIAS[i]}}`, `{${ALIAS[i]}0}`); });
  list.forEach((param, index) => vars.forEach((name, i) => {
    const value = param[name];
    template = replaceAll(template, `{${ALIAS[i]}${index}}`, encode ? encodeHTML(value) : value);
  }));
  return template;
}
export function formatTplSimple(template: string, param: any, encode?: boolean): string {
  each(param, (value, key) => { template = replaceAll(template, `{${key}}`, encode ? encodeHTML(value) : value); });
  return template;
}

/** The coloured dot in front of a tooltip line: HTML, or a rich text fragment. */
export function getTooltipMarker(input: any, extraCssText?: string): any {
  const option = isString(input) ? { color: input, extraCssText } : input || {};
  const { color, type } = option;
  if (!color) return '';
  const css = option.extraCssText || '';
  const small = type === 'subItem';
  if ((option.renderMode || 'html') === 'html') {
    return small
      ? `<span style="display:inline-block;vertical-align:middle;margin-right:8px;margin-left:3px;border-radius:4px;width:4px;height:4px;background-color:${encodeHTML(color)};${css}"></span>`
      : `<span style="display:inline-block;margin-right:4px;border-radius:10px;width:10px;height:10px;background-color:${encodeHTML(color)};${css}"></span>`;
  }
  const size = small ? 4 : 10;
  return {
    renderMode: option.renderMode,
    content: `{${option.markerId || 'markerX'}|}  `,
    style: { width: size, height: size, borderRadius: size / 2, backgroundColor: color },
  };
}

/** The pre-5.0 date templates (`yyyy-MM-dd hh:mm`). */
export function formatTime(template: string, value: any, isUTC?: boolean): string {
  if (['week', 'month', 'quarter', 'half-year', 'year'].includes(template)) template = 'MM-dd\nyyyy';
  const date = parseDate(value);
  const get = (name: string) => (date as any)[`get${isUTC ? 'UTC' : ''}${name}`]();
  const year = get('FullYear'), month = get('Month') + 1, day = get('Date');
  const hours = get('Hours'), minutes = get('Minutes'), seconds = get('Seconds');
  const fields: [string, any][] = [
    ['MM', pad(month, 2)], ['M', month], ['yyyy', year], ['yy', pad(year % 100, 2)], ['dd', pad(day, 2)], ['d', day],
    ['hh', pad(hours, 2)], ['h', hours], ['mm', pad(minutes, 2)], ['m', minutes], ['ss', pad(seconds, 2)], ['s', seconds],
    ['SSS', pad(get('Milliseconds'), 3)],
  ];
  for (const [token, text] of fields) template = template.replace(token, String(text));
  return template;
}

export const capitalFirst = (text: string) => text ? text[0].toUpperCase() + text.slice(1) : text;

/** The colour a gradient or pattern is reduced to where only plain colours fit. */
export function convertToColorString(color: any, fallback = 'transparent'): string {
  if (isString(color)) return color;
  return (isObject(color) && color.colorStops && color.colorStops[0]?.color) || fallback;
}

export function windowOpen(link: string, target: string) {
  if (target === '_blank' || target === 'blank') {
    const blank = window.open();
    if (blank) {
      blank.opener = null;
      blank.location.href = link;
    }
  } else window.open(link, target);
}

/** Applies an option that may be a template string or a callback. */
export const applyFormatter = (formatter: any, params: any, ...rest: any[]) =>
  isFunction(formatter) ? formatter(params, ...rest) : isString(formatter) ? formatTpl(formatter, params) : null;
