// Custom series: `renderItem` describes the elements of every item.
import { hasOwn, isFunction, isString, type Dict } from '../util/util.ts';
import { motionOf } from '../core/motion.ts';
import { customSeries, registerChartView } from '../core/registry.ts';
import { enableHover, setDefaultStates } from '../core/states.ts';
import { ChartView } from '../core/view.ts';
import { DataDiffer } from '../data/differ.ts';
import type { SeriesData } from '../data/series-data.ts';
import { defaultLabel, textConfig, textStyle } from '../label/style.ts';
import { registerModel } from '../model/component.ts';
import { fontOf } from '../model/model.ts';
import { createSeriesData, SeriesModel } from '../model/series.ts';
import { COLORS } from '../model/theme.ts';
import {
  applyOption, copyLook, dismissElement, fromLegacyStyle, isLegacyStyle, makeElement, needsNewElement, ownOf, runKeyframes, stopKeyframes, toLegacyStyle,
} from '../core/element-option.ts';
import { decalPattern } from '../visual/decal.ts';
import { customBarLayout } from './bar/layout.ts';
import { systemClip } from './helper/clip.ts';

const OTHER_STATES = ['emphasis', 'blur', 'select'];

class CustomSeriesModel extends SeriesModel {
  static type = 'series.custom';
  static dependencies = ['grid', 'polar', 'geo', 'singleAxis', 'calendar', 'matrix'];
  getInitialData() { return createSeriesData(null, this); }
  getDataParams(dataIndex: number, dataType?: string, el?: any) {
    const params = super.getDataParams(dataIndex, dataType);
    if (el) params.info = ownOf(el).info;
    return params;
  }
}

// ---- what `renderItem` gets to work with

const STYLE_VISUALS: Dict<string> = { color: 'fill', borderColor: 'stroke' };
const PLAIN_VISUALS = new Set(['symbol', 'symbolSize', 'symbolKeepAspect', 'legendIcon', 'visualMeta', 'liftZ', 'decal']);

/** Positions of the source columns by the dimension of the coordinate system they feed. */
function encoding(data: SeriesData): Dict<number[]> {
  const out: Dict<number[]> = {};
  for (const name of data.dimensions) {
    const info = data.getDimensionInfo(name);
    if (!info.isExtraCoord) (out[info.coordDim] || (out[info.coordDim] = []))[info.coordDimIndex] = data.getDimensionIndex(name);
  }
  return out;
}
function makeRenderItem(series: any, data: SeriesData, ecModel: any, api: any) {
  let renderItem = series.get('renderItem');
  if (isString(renderItem)) {
    if (!customSeries[renderItem]) console.warn(`Custom series renderItem '${renderItem}' not found. Call 'registerCustomSeries' to register it.`);
    renderItem = customSeries[renderItem];
  }
  if (!isFunction(renderItem)) return () => null;
  const system = series.coordinateSystem, place = system && (system.prepareCustoms ? system.prepareCustoms(system) : system.prepareCustom?.()) || {};
  let current = 0;
  const at = (i: number) => i ?? current;
  /** The model of the label or item style of an item, in one of its states. */
  const partOf = (i: number, state: string, part: string) => (data.hasItemOption ? data.getItemModel(i) : series).getModel(state ? [state, part] : part);

  const legacyStyle = (state: string) => (own?: any, i?: number) => {
    i = at(i);
    const style = partOf(i, state, 'itemStyle').getItemStyle(), label = partOf(i, state, 'label'), options: any = {};
    if (!state) {
      const visual = data.getItemVisual(i, 'style');
      if (visual?.fill != null) style.fill = visual.fill;
      if (visual?.opacity != null) style.opacity = visual.opacity;
      options.inheritColor = isString(visual?.fill) ? visual.fill : COLORS.neutral99;
    }
    const text = textStyle(label, options, null, !!state, true);
    text.text = label.getShallow('show')
      ? (state ? series.getFormattedLabel(i, state) : null) ?? series.getFormattedLabel(i, 'normal') ?? defaultLabel(data, i)
      : null;
    const config = textConfig(label, options, !!state);
    if (own?.textFill) style.textFill = own.textFill;
    if (own?.textPosition) style.textPosition = own.textPosition;
    return Object.assign(toLegacyStyle(style, text, config), own, { legacy: true });
  };

  const tools = {
    ...place.api,
    getWidth: api.getWidth, getHeight: api.getHeight, getZr: api.getZr, getDevicePixelRatio: api.getDevicePixelRatio,
    value: (dim?: any, i?: number) => data.get(data.getDimensionIndex(dim || 0), at(i)),
    ordinalRawValue(dim?: any, i?: number) {
      const value = data.get(data.getDimensionIndex(dim || 0), at(i)), meta = data.getDimensionInfo(dim || 0)?.ordinalMeta;
      return meta ? meta.categories[value] : value;
    },
    style: legacyStyle(''),
    styleEmphasis: legacyStyle('emphasis'),
    visual(type: string, i?: number) {
      if (hasOwn(STYLE_VISUALS, type)) return data.getItemVisual(at(i), 'style')?.[STYLE_VISUALS[type]] ?? null;
      if (PLAIN_VISUALS.has(type)) return data.getItemVisual(at(i), type);
    },
    barLayout: (options: any) => system?.type === 'cartesian2d' ? customBarLayout({ axis: system.getBaseAxis(), ...options }) : undefined,
    currentSeriesIndices: () => ecModel.getCurrentSeriesIndices(),
    font: (options: any) => fontOf(options, ecModel),
  };
  const params = {
    context: {}, seriesId: series.id, seriesName: series.name, seriesIndex: series.seriesIndex, coordSys: place.coordSys,
    dataInsideLength: data.count(), encode: encoding(data), itemPayload: series.get('itemPayload') || {},
  };
  return (i: number, payload: any) => {
    current = i;
    return renderItem({ dataIndexInside: i, dataIndex: data.getRawIndex(i), actionType: payload ? payload.type : null, ...params }, tools);
  };
}

// ---- turning descriptions into elements

const stateOption = (option: any, state: string) => state ? option?.[state] : option;
const stateStyle = (option: any, own: any, state: string) => {
  const style = own?.style;
  return style == null && state === 'emphasis' ? option?.styleEmphasis : style;
};

class ItemBuilder {
  /** Elements that got a text they did not have before. */
  labelled: any[] = [];
  constructor(private series: any, private api: any) {}

  /** Changes `old` as described, or makes a new element that takes its place. */
  build(old: any, option: any, dataIndex: number): any {
    const { series } = this, reuse = old && !series.isUniversalTransitionEnabled() && !needsNewElement(old, option);
    const el = reuse ? old : makeElement(option);
    if (!reuse) {
      el.name = option.name;
      el.z2EmphasisLift = el.z2SelectLift = 1;
      if (old) copyLook(old, el);
    } else el.clearStates();
    el.disableMorphing = option.morph === false;
    if (option.tooltipDisabled) el.tooltipDisabled = true;
    const fresh = !reuse, texts = this.attachText(el, option, dataIndex, fresh);
    this.clip(el, option.clipPath, dataIndex, fresh);
    this.apply(el, option, dataIndex, fresh, texts?.normal);
    if (hasOwn(option, 'info')) ownOf(el).info = option.info;
    for (const state of OTHER_STATES) {
      const own = stateOption(option, state);
      this.applyState(el, state, stateStyle(option, own, state), texts?.[state]);
    }
    if (!el.isGroup) {
      if (option.z2 != null) el.z2 = option.z2 || 0;
      for (const state of OTHER_STATES) if (option[state]?.z2 != null) el.ensureState(state).z2 = option[state].z2 || 0;
    }
    if (option.type === 'group') this.children(el, option, dataIndex);
    return el;
  }

  private apply(el: any, option: any, dataIndex: number, fresh: boolean, config?: any) {
    stopKeyframes(el);
    if (config) el.setTextConfig(config);
    let { style } = option;
    if (style && el.type === 'text' && (hasOwn(style, 'textFill') || hasOwn(style, 'textStroke'))) {
      style = { ...style };
      if (hasOwn(style, 'textFill')) style.fill = style.textFill;
      if (hasOwn(style, 'textStroke')) style.stroke = style.textStroke;
    }
    if (style?.decal && el.getPath) style = { ...style, decal: decalPattern(style.decal, this.api) };
    applyOption(el, { ...option, style, transition: option.transition ?? ['x', 'y'] }, this.series, { dataIndex, fresh, clearStyle: true });
    runKeyframes(el, option.keyframeAnimation, this.series);
  }
  private applyState(el: any, name: string, style: any, config?: any) {
    if (el.isGroup) return;
    const state = el.ensureState(name);
    state.style = style || null;
    if (config) state.textConfig = config;
    setDefaultStates(el);
  }
  private clip(el: any, option: any, dataIndex: number, fresh: boolean) {
    if (option === false) el.removeClipPath();
    if (!option) return;
    let clip = el.getClipPath();
    if (!clip || needsNewElement(clip, option)) el.setClipPath(clip = makeElement(option));
    this.apply(clip, option, dataIndex, fresh);
  }

  /** Gives an element its text. Returns the text configuration of every state. */
  private attachText(el: any, option: any, dataIndex: number, fresh: boolean): Dict<any> {
    if (el.isGroup || el.type === 'compound') return null;
    const configs: Dict<any> = {}, contents: Dict<any> = {};
    let legacy = false;
    for (const state of ['', ...OTHER_STATES]) {
      const own = stateOption(option, state), style = state ? stateStyle(option, own, state) : option.style;
      let config = own?.textConfig, content = option.textContent ? stateOption(option.textContent, state) : state ? null : option.textContent;
      if (style && (legacy || isLegacyStyle(style, option.type, !!content, !!config))) {
        legacy = true;
        const old = fromLegacyStyle(style, option.type, !state);
        config = config || old.textConfig;
        content = content || old.textContent;
      }
      configs[state || 'normal'] = config;
      contents[state] = content;
    }
    if (Object.keys(contents).every(state => contents[state] == null)) return configs;
    if (contents[''] === false) { el.removeTextContent(); return configs; }
    const normal = { type: 'text', ...contents[''] };
    let text = el.getTextContent();
    if (text) text.clearStates();
    else {
      el.setTextContent(text = makeElement(normal));
      this.labelled.push(el);
    }
    this.apply(text, normal, dataIndex, fresh);
    for (const state of OTHER_STATES) this.applyState(text, state, stateStyle(normal, contents[state], state));
    return configs;
  }

  private children(group: any, option: any, dataIndex: number) {
    const next: any[] = option.children || [], { $mergeChildren: merging } = option, byName = merging === 'byName' || option.diffChildrenByName;
    if (!next.length && !byName && merging !== false) return;
    const before: any[] = group.children().filter((child: any) => !child.__leaving), order: any[] = [];
    if (byName) {
      const key = (item: any, i: number) => item?.name ?? `\0${i}`;
      const put = (i: number, old: any) => { if (next[i]) order[i] = this.child(group, old, next[i], dataIndex); };
      new DataDiffer(before, next, key, key).add(i => put(i, null)).update((i, at) => put(i, before[at])).remove(at => this.drop(before[at])).execute();
      const kept = new Set(order), leaving = group.children().filter((child: any) => child.__leaving && !kept.has(child));
      group.setChildren([...leaving, ...order.filter(Boolean)]);
      return;
    }
    if (merging === false) { group.removeAll(); before.length = 0; }
    next.forEach((child, i) => {
      if (child) this.child(group, before[i], child.ignore == null ? { ...child, ignore: false } : child, dataIndex);
      else if (before[i]) before[i].ignore = true;
    });
    for (let i = before.length - 1; i >= next.length; i--) this.drop(before[i]);
  }
  private child(group: any, old: any, option: any, dataIndex: number) {
    const el = this.build(old, option, dataIndex);
    if (el === old) return el;
    if (old) group.replace(old, el); else group.add(el);
    return el;
  }
  private drop(el: any) { dismissElement(el, ownOf(el).option, this.series); }
}

class CustomView extends ChartView {
  static type = 'custom';
  private data: SeriesData;

  render(series: any, ecModel: any, api: any, payload: any) {
    const data = series.getData(), before = this.data, { group } = this, builder = new ItemBuilder(series, api);
    const renderItem = makeRenderItem(series, data, ecModel, api), order: any[] = [];
    if (!before) group.removeAll();
    const matches: number[] = [];
    data.diff(before).update((i: number, old: number) => { matches[i] = old; }).remove((old: number) => {
      const el = before.getItemGraphicEl(old);
      if (el) dismissElement(el, ownOf(el).option, series);
    }).execute();
    for (let i = 0; i < data.count(); i++) {
      const old = matches[i] == null ? null : before.getItemGraphicEl(matches[i]), option = renderItem(i, payload);
      if (!option) continue;
      const el = builder.build(old, option, i);
      ownOf(el).option = option;
      data.setItemGraphicEl(i, el);
      enableHover(el, option.focus, option.blurScope, option.emphasisDisabled);
      order.push(el);
    }
    group.setChildren([...group.children().filter((el: any) => el.__leaving), ...order]);
    const motion = motionOf(series);
    for (const el of motion ? builder.labelled : []) {
      const label = el.getTextContent(), config = label && !label.ignore && !label.invisible && !el.disableLabelAnimation && motion.enter(el);
      if (config) label.animateFrom({ style: { opacity: 0 } }, config);
    }
    const clip = series.get('clip', true) ? systemClip(series.coordinateSystem, series) : null;
    if (clip) { clip.enter = null; group.setClipPath(clip); } else group.removeClipPath();
    this.data = data;
  }
  remove() { this.group.removeAll(); this.data = null; }
  filterForExposedEvent(_type: string, query: any, target: any) {
    if (query.element == null) return true;
    for (let el = target; el && el !== this.group; el = el.__hostTarget || el.parent) if (el.name === query.element) return true;
    return false;
  }
}

registerModel(CustomSeriesModel);
registerChartView(CustomView);
