// The structured content of default tooltips, printed as HTML or as rich text.

import { isArray, isObject, isString, toArray, type Dict } from '../util/util.ts';
import { convertToColorString, encodeHTML, getTooltipMarker, makeValueReadable } from '../util/format.ts';
import { compareForSort } from '../data/transform.ts';
import { isNameSpecified } from '../model/refer.ts';

export interface NameValue {
  type: 'nameValue'; markerType?: 'item' | 'subItem'; markerColor?: any; name?: string; value?: any; valueType?: any;
  noName?: boolean; noValue?: boolean; rawDataIndex?: number; valueFormatter?: any; sortParam?: any;
}
export interface Section {
  type: 'section'; header?: any; noHeader?: boolean; blocks?: Fragment[]; sortBlocks?: boolean; valueFormatter?: any; sortParam?: any;
}
export type Fragment = Section | NameValue;

export const section = (option: Omit<Section, 'type'>): Section => ({ type: 'section', ...option });
export const nameValue = (option: Omit<NameValue, 'type'>): NameValue => ({ type: 'nameValue', ...option });

const HTML_GAPS = [0, 10, 20, 30];
const TEXT_GAPS = ['', '\n', '\n\n', '\n\n\n'];

/** Collects the rich text styles a tooltip needs. */
export class MarkupStyles {
  richTextStyles: Dict = {};
  private next = 0;
  private name() { return `__EC_aUTo_${this.next++}`; }
  makeTooltipMarker(type: string, color: any, renderMode: string): string {
    const markerId = renderMode === 'richText' ? this.name() : null;
    const marker = getTooltipMarker({ color, type, renderMode, markerId });
    if (isString(marker)) return marker;
    this.richTextStyles[markerId] = marker.style;
    return marker.content;
  }
  wrapRichTextStyle(text: string, styles: any): string {
    const name = this.name();
    this.richTextStyles[name] = Object.assign({}, ...toArray(styles));
    return `{${name}|${text}}`;
  }
}

interface Context { useUTC: boolean; renderMode: string; orderMode: string; styles: MarkupStyles; valueFormatter: any; textStyle: any }

function textStyles(textStyle: any, html: boolean): { name: any; value: any } {
  const nameStyle = { size: textStyle.fontSize || 12, color: textStyle.color || '#6d6e73', weight: textStyle.fontWeight || '400' };
  const valueStyle = { size: textStyle.fontSize || 14, color: textStyle.color || '#54555a', weight: textStyle.fontWeight || '900' };
  const css = (s: any) => `font-size:${encodeHTML(s.size)}px;color:${encodeHTML(s.color)};font-weight:${encodeHTML(s.weight)}`;
  const rich = (s: any) => ({ fontSize: s.size, fill: s.color, fontWeight: s.weight });
  return html ? { name: css(nameStyle), value: css(valueStyle) } : { name: rich(nameStyle), value: rich(valueStyle) };
}
const lineHeight = (textStyle: any) => textStyle.lineHeight == null ? 'line-height:1' : `line-height:${encodeHTML(textStyle.lineHeight)}px`;
const block = (textStyle: any, content: string, gap: number) =>
  `<div style="margin: ${gap}px 0 0;${lineHeight(textStyle)};">${content}<div style="clear:both"></div></div>`;

function gapLevel(fragment: Fragment): number {
  if (fragment.type !== 'section') return 0;
  const blocks = fragment.blocks || [];
  const innerGap = blocks.length > 1 || (blocks.length > 0 && !fragment.noHeader);
  let level = 0;
  for (const child of blocks) {
    const own = gapLevel(child);
    if (own >= level) level = own + (innerGap && (!own || (child.type === 'section' && !child.noHeader)) ? 1 : 0);
  }
  return level;
}

function buildSection(ctx: Context, fragment: Section, gap: number): string {
  const level = Math.min(gapLevel(fragment), 3);
  const rich = ctx.renderMode === 'richText';
  let blocks = fragment.blocks || [];
  if (fragment.sortBlocks && ctx.orderMode) {
    blocks = blocks.slice();
    if (ctx.orderMode === 'valueAsc' || ctx.orderMode === 'valueDesc') {
      const sign = ctx.orderMode === 'valueAsc' ? 1 : -1;
      blocks.sort((a, b) => compareForSort(a.sortParam, b.sortParam, sign));
    } else if (ctx.orderMode === 'seriesDesc') blocks.reverse();
  }
  const inner = fragment.valueFormatter ? { ...ctx, valueFormatter: fragment.valueFormatter } : ctx;
  const parts: string[] = [];
  blocks.forEach((child, i) => {
    const text = build(inner, child, i > 0 ? HTML_GAPS[level] : 0);
    if (text != null) parts.push(text);
  });
  const body = rich ? parts.join(TEXT_GAPS[level]) : block(ctx.textStyle, parts.join(''), fragment.noHeader ? gap : HTML_GAPS[level]);
  if (fragment.noHeader) return body;
  const header = makeValueReadable(fragment.header, 'ordinal', ctx.useUTC);
  const style = textStyles(ctx.textStyle, !rich).name;
  if (rich) return ctx.styles.wrapRichTextStyle(header, style) + TEXT_GAPS[level] + body;
  return block(ctx.textStyle, `<div style="${style};${lineHeight(ctx.textStyle)};">${encodeHTML(header)}</div>${body}`, gap);
}

function buildNameValue(ctx: Context, fragment: NameValue, gap: number): string {
  const { noName, noValue, valueType } = fragment;
  if (noName && noValue) return undefined;
  const rich = ctx.renderMode === 'richText', hasMarker = !!fragment.markerType;
  const format = fragment.valueFormatter || ctx.valueFormatter
    || ((value: any) => toArray(isArray(value) ? value : [value]).map((v: any, i: number) => makeValueReadable(v, isArray(valueType) ? valueType[i] : valueType, ctx.useUTC)));
  const marker = hasMarker ? ctx.styles.makeTooltipMarker(fragment.markerType, fragment.markerColor || '#54555a', ctx.renderMode) : '';
  const name = noName ? '' : makeValueReadable(fragment.name, 'ordinal', ctx.useUTC);
  const values = noValue ? [] : format(fragment.value, fragment.rawDataIndex);
  const alignRight = hasMarker || !noName, close = hasMarker && noName;
  const styles = textStyles(ctx.textStyle, !rich);
  if (rich) {
    const valueStyles: any[] = [styles.value];
    if (alignRight) valueStyles.push({ padding: [0, 0, 0, close ? 10 : 20], align: 'right' });
    return marker + (noName ? '' : ctx.styles.wrapRichTextStyle(name, styles.name))
      + (noValue ? '' : ctx.styles.wrapRichTextStyle(isArray(values) ? values.join('  ') : values, valueStyles));
  }
  const nameHTML = noName ? '' : `<span style="${styles.name};${hasMarker ? 'margin-left:2px' : ''}">${encodeHTML(name)}</span>`;
  const valueHTML = noValue ? ''
    : `<span style="${alignRight ? `float:right;margin-left:${close ? '10px' : '20px'}` : ''};${styles.value}">${(isArray(values) ? values : [values]).map(encodeHTML).join('&nbsp;&nbsp;')}</span>`;
  return block(ctx.textStyle, marker + nameHTML + valueHTML, gap);
}
const build = (ctx: Context, fragment: Fragment, gap: number): string =>
  fragment.type === 'section' ? buildSection(ctx, fragment, gap) : buildNameValue(ctx, fragment, gap);

export function buildTooltipMarkup(fragment: Fragment, styles: MarkupStyles, renderMode: string, orderMode: string, useUTC: boolean, textStyle: any): string {
  return fragment ? build({ useUTC, renderMode, orderMode, styles, valueFormatter: (fragment as any).valueFormatter, textStyle: textStyle || {} }, fragment, 0) : undefined;
}

/** `formatTooltip` of a series may return text or a fragment. */
export const normalizeTooltipResult = (result: any): { text?: string; fragment?: Fragment } =>
  isObject(result) ? (result.type ? { fragment: result } : {}) : { text: result };

export const markerColor = (series: any, dataIndex: number): string =>
  convertToColorString(series.getData().getItemVisual(dataIndex, 'style')?.[series.visualDrawType]);

export function defaultSeriesTooltip(series: any, dataIndex: number, multipleSeries: boolean): Section {
  const data = series.getData();
  const dims: string[] = data.mapDimensionsAll('defaultedTooltip');
  const value = series.getRawValue(dataIndex), isList = isArray(value);
  const color = markerColor(series, dataIndex);
  let inline: any, inlineType: any, blocks: Fragment[] = [], sortParam: any;
  if (dims.length > 1 || (isList && !dims.length)) {
    inline = [];
    inlineType = [];
    const named = (isList ? value : []).some((_: any, i: number) => {
      const info = data.getDimensionInfo(i);
      return info && info.tooltip !== false && info.displayName != null;
    });
    const add = (v: any, dim: any) => {
      const info = data.getDimensionInfo(dim);
      if (!info || info.otherDims.tooltip === false) return;
      if (named) blocks.push(nameValue({ markerType: 'subItem', markerColor: color, name: info.displayName, value: v, valueType: info.type }));
      else {
        inline.push(v);
        inlineType.push(info.type);
      }
    };
    if (dims.length) dims.forEach(dim => add(rawValue(data, dataIndex, dim), dim));
    else value.forEach(add);
    sortParam = inline[0];
  } else if (dims.length) {
    sortParam = inline = rawValue(data, dataIndex, dims[0]);
    inlineType = data.getDimensionInfo(dims[0]).type;
  } else sortParam = inline = isList ? value[0] : value;
  const specified = isNameSpecified(series), seriesName = (specified && series.name) || '';
  const name = multipleSeries ? seriesName : data.getName(dataIndex);
  return section({
    header: seriesName,
    noHeader: multipleSeries || !specified,
    sortParam,
    blocks: [nameValue({
      markerType: 'item', markerColor: color, name, noName: !String(name).trim(), value: inline, valueType: inlineType, rawDataIndex: data.getRawIndex(dataIndex),
    }), ...blocks],
  });
}

/** The value as the user wrote it: a whole item, or one of its dimensions. */
export function rawValue(data: any, dataIndex: number, dim?: any): any {
  if (!data) return undefined;
  const source = data.getSource();
  const item = data.getRawDataItem(dataIndex);
  if (item == null) return undefined;
  if (dim == null) return source?.format === 'original' && isObject(item) && !isArray(item) && !(item instanceof Date) && !ArrayBuffer.isView(item) ? item.value : item;
  const info = data.getDimensionInfo(dim);
  const index = info ? info.index : typeof dim === 'number' ? dim : -1;
  return source ? source.value(data.getRawIndex(dataIndex), index, info?.name ?? dim, data.sourceDimCount) : undefined;
}
