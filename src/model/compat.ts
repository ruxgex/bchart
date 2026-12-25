// Rewrites option spellings of ECharts 2, 3 and 4 to the current ones.

import { clone, defaults, each, isArray, isObject, isTypedArray, merge, toArray } from '../util/util.ts';

const EC2_STYLES = ['areaStyle', 'lineStyle', 'nodeStyle', 'linkStyle', 'chordStyle', 'label', 'labelLine'];
const STATE_STYLES = ['itemStyle', 'lineStyle', 'areaStyle', 'label', 'labelLine', 'upperLabel', 'edgeLabel'];
const TEXT_KEYS = [
  'fontStyle', 'fontWeight', 'fontSize', 'fontFamily', 'rich', 'tag', 'color', 'textBorderColor', 'textBorderWidth',
  'width', 'height', 'lineHeight', 'align', 'verticalAlign', 'baseline', 'shadowColor', 'shadowBlur', 'shadowOffsetX', 'shadowOffsetY',
  'textShadowColor', 'textShadowBlur', 'textShadowOffsetX', 'textShadowOffsetY',
  'backgroundColor', 'borderColor', 'borderWidth', 'borderRadius', 'padding',
];

/** `itemStyle.normal.label` moved next to `itemStyle`. */
function liftNestedStyles(option: any) {
  const itemStyle = option?.itemStyle;
  if (!itemStyle) return;
  for (const name of EC2_STYLES) {
    for (const state of ['normal', 'emphasis']) {
      const from = itemStyle[state]?.[name];
      if (!from) continue;
      const to = option[name] = option[name] || {};
      if (to[state]) merge(to[state], from);
      else to[state] = from;
      itemStyle[state][name] = null;
    }
  }
}

/** `itemStyle: { normal, emphasis }` became `itemStyle` and `emphasis.itemStyle`. */
function splitStates(option: any, name: string, keepOthers?: boolean) {
  const style = option?.[name];
  if (!style || !(style.normal || style.emphasis)) return;
  const { normal, emphasis } = style;
  if (normal) {
    if (keepOthers) {
      style.normal = style.emphasis = null;
      defaults(style, normal);
    } else option[name] = normal;
  }
  if (emphasis) {
    option.emphasis = option.emphasis || {};
    option.emphasis[name] = emphasis;
    if (emphasis.focus) option.emphasis.focus = emphasis.focus;
    if (emphasis.blurScope) option.emphasis.blurScope = emphasis.blurScope;
  }
}
const splitAllStates = (option: any) => { for (const name of STATE_STYLES) splitStates(option, name); };

/** `label.textStyle.color` became `label.color`. */
function liftTextStyle(option: any, name: string) {
  const label = isObject(option) && option[name];
  const textStyle = isObject(label) && label.textStyle;
  if (textStyle) for (const key of TEXT_KEYS) if (key in textStyle) label[key] = textStyle[key];
}
function compatItem(option: any) {
  if (!option) return;
  splitAllStates(option);
  liftTextStyle(option, 'label');
  if (option.emphasis) liftTextStyle(option.emphasis, 'label');
}

const isOldItem = (item: any) => {
  if (!isObject(item) || isArray(item) || isTypedArray(item)) return false;
  for (const name of STATE_STYLES) if (item[name] && (item[name].normal || item[name].emphasis || item[name].textStyle)) return true;
  return !!item.emphasis?.label?.textStyle;
};
/** Data arrays belong to the user: items are copied before they are changed. */
function compatItems(list: any, needs: (item: any) => boolean, fix: (item: any) => void) {
  if (!isArray(list)) return;
  for (let i = 0; i < list.length; i++) {
    const item = list[i];
    if (item !== null && typeof item === 'object' && needs(item)) fix(list[i] = clone(item));
  }
}

function compatSeriesStyle(series: any) {
  liftNestedStyles(series);
  splitAllStates(series);
  for (const name of ['label', 'upperLabel', 'edgeLabel']) {
    liftTextStyle(series, name);
    if (series.emphasis) liftTextStyle(series.emphasis, name);
  }
  for (const name of ['markPoint', 'markLine', 'markArea']) {
    const marker = series[name];
    if (!marker) continue;
    if (name !== 'markArea') liftNestedStyles(marker);
    compatItem(marker);
    if (name !== 'markArea') each(marker.data, (item: any) => isArray(item) ? (compatItem(item[0]), compatItem(item[1])) : compatItem(item));
  }
  if (series.type === 'graph') {
    if (!series.data) compatItems(series.nodes, isOldItem, compatItem);
    compatItems(series.links || series.edges, isOldItem, compatItem);
    each(series.categories, splitAllStates);
  }
  compatItems(series.data, isOldItem, compatItem);
  if (series.type === 'gauge') for (const name of ['axisLabel', 'title', 'detail']) liftTextStyle(series, name);
  else if (series.type === 'treemap') {
    splitStates(series.breadcrumb, 'itemStyle');
    each(series.levels, splitAllStates);
  } else if (series.type === 'tree') splitAllStates(series.leaves);
}

function compatStyle(option: any, isTheme?: boolean) {
  for (const series of toArray(option.series)) if (isObject(series)) compatSeriesStyle(series);
  const axes = ['xAxis', 'yAxis', 'radiusAxis', 'angleAxis', 'singleAxis', 'parallelAxis', 'radar'];
  if (isTheme) axes.push('valueAxis', 'categoryAxis', 'logAxis', 'timeAxis');
  for (const name of axes) {
    for (const axis of toArray(option[name])) {
      if (!axis) continue;
      liftTextStyle(axis, 'axisLabel');
      liftTextStyle(axis.axisPointer, 'label');
    }
  }
  for (const parallel of toArray(option.parallel)) {
    liftTextStyle(parallel?.parallelAxisDefault, 'axisLabel');
    liftTextStyle(parallel?.parallelAxisDefault?.axisPointer, 'label');
  }
  for (const calendar of toArray(option.calendar)) {
    splitStates(calendar, 'itemStyle');
    for (const name of ['dayLabel', 'monthLabel', 'yearLabel']) liftTextStyle(calendar, name);
  }
  for (const radar of toArray(option.radar)) {
    if (!radar) continue;
    liftTextStyle(radar, 'name');
    if (radar.name && radar.axisName == null) {
      radar.axisName = radar.name;
      delete radar.name;
    }
    if (radar.nameGap != null && radar.axisNameGap == null) {
      radar.axisNameGap = radar.nameGap;
      delete radar.nameGap;
    }
  }
  for (const geo of toArray(option.geo)) {
    if (!isObject(geo)) continue;
    compatItem(geo);
    toArray(geo.regions).forEach(compatItem);
  }
  for (const timeline of toArray(option.timeline)) {
    if (!timeline) continue;
    compatItem(timeline);
    splitStates(timeline, 'controlStyle', true);
    each(isArray(timeline.data) && timeline.data, (item: any) => {
      if (!isObject(item)) return;
      splitStates(item, 'label');
      splitStates(item, 'itemStyle');
    });
  }
  for (const toolbox of toArray(option.toolbox)) {
    if (!toolbox) continue;
    splitStates(toolbox, 'iconStyle');
    each(toolbox.feature, (feature: any) => splitStates(feature, 'iconStyle'));
  }
  liftTextStyle(toArray(option.axisPointer)[0], 'label');
  liftTextStyle(toArray(option.tooltip)[0]?.axisPointer, 'label');
}

const EDGES = [['x', 'left'], ['y', 'top'], ['x2', 'right'], ['y2', 'bottom']];
const EDGE_COMPONENTS = ['grid', 'geo', 'parallel', 'legend', 'toolbox', 'title', 'visualMap', 'dataZoom', 'timeline'];
function compatEdges(option: any) {
  if (isObject(option)) for (const [from, to] of EDGES) if (from in option && !(to in option)) option[to] = option[from];
}

const BAR_STYLE = [['borderRadius', 'barBorderRadius'], ['borderColor', 'barBorderColor'], ['borderWidth', 'barBorderWidth']];
function compatBarStyle(option: any) {
  const style = option?.itemStyle;
  if (style) for (const [to, from] of BAR_STYLE) if (style[from] != null) style[to] = style[from];
}
const hasOldBarStyle = (item: any) => [item, item.emphasis].some(owner => owner?.itemStyle && BAR_STYLE.some(([, from]) => owner.itemStyle[from] != null));

const compatPieLabel = (label: any) => {
  if (label && label.alignTo === 'edge' && label.margin != null && label.edgeDistance == null) label.edgeDistance = label.margin;
};
const ensureEmphasis = (option: any) => option.emphasis = option.emphasis || {};

export function backwardCompat(option: any, isTheme?: boolean) {
  compatStyle(option, isTheme);
  option.series = toArray(option.series);
  for (const series of option.series) {
    if (!isObject(series)) continue;
    const { type } = series;
    if (type === 'line') {
      if (series.clipOverflow != null) series.clip = series.clipOverflow;
    } else if (type === 'pie' || type === 'gauge') {
      if (series.clockWise != null) series.clockwise = series.clockWise;
      compatPieLabel(series.label);
      if (series.hoverOffset != null) ensureEmphasis(series).scaleSize = series.hoverOffset;
      if (series.pointer?.color != null && type === 'gauge') {
        series.itemStyle = series.itemStyle || {};
        if (series.itemStyle.color == null) series.itemStyle.color = series.pointer.color;
      }
    } else if (type === 'bar') {
      compatBarStyle(series);
      compatBarStyle(series.backgroundStyle);
      compatBarStyle(series.emphasis);
      compatItems(series.data, hasOldBarStyle, item => { compatBarStyle(item); compatBarStyle(item.emphasis); });
    } else if (type === 'sunburst') {
      if (series.highlightPolicy && !ensureEmphasis(series).focus) series.emphasis.focus = series.highlightPolicy;
      if (series.downplay && !series.blur) series.blur = series.downplay;
    } else if (type === 'graph' || type === 'sankey') {
      if (series.focusNodeAdjacency != null && ensureEmphasis(series).focus == null) series.emphasis.focus = 'adjacency';
    } else if (type === 'map') {
      if (series.mapType && !series.map) series.map = series.mapType;
      if (series.mapLocation) defaults(series, series.mapLocation);
    }
    if (series.hoverAnimation != null && ensureEmphasis(series).scale == null) series.emphasis.scale = series.hoverAnimation;
    compatEdges(series);
  }
  if (option.dataRange) option.visualMap = option.dataRange;
  for (const name of EDGE_COMPONENTS) toArray(option[name]).forEach(compatEdges);
}

/** `label.show` also applies while hovered unless `emphasis.label.show` says otherwise. */
export function defaultEmphasis(option: any, key: string, names: string[]) {
  if (!option) return;
  option[key] = option[key] || {};
  const emphasis = ensureEmphasis(option);
  emphasis[key] = emphasis[key] || {};
  for (const name of names) if (!(name in emphasis[key]) && name in option[key]) emphasis[key][name] = option[key][name];
}
/** The same for data items, which are copied first. */
export function defaultItemEmphasis(data: any) {
  compatItems(data, item => !isArray(item) && item.label != null && item.label.show != null && item.emphasis?.label?.show == null, item => defaultEmphasis(item, 'label', ['show']));
}
