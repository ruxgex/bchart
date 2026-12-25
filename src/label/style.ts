// Turns label options into text styles, per state, and animates the numbers in labels.
import { isArray, isFunction, isNumber, isString, normalizeCssArray } from '../util/util.ts';
import { getPrecision, round } from '../util/number.ts';
import { Text } from '../render/text.ts';
import { rawValue } from '../component/tooltip-markup.ts';
import type { AnimateConfig } from '../render/element.ts';

export const STATES = ['emphasis', 'blur', 'select'] as const;
export interface LabelModels { normal: any; emphasis?: any; blur?: any; select?: any; templates?: Template[] }
/** What all labels with the same models start from; `open` names the parts of their styles that take the colour of the element. */
interface Template { style: any; config: any; open: string[]; tokens: Record<string, string[]> }
export interface LabelOptions {
  /** Colour for `color: 'inherit'`. */
  inheritColor?: any;
  defaultOpacity?: number;
  defaultOutsidePosition?: string;
  disableBox?: boolean;
  defaultText?: any;
  /** Something with `getFormattedLabel`, normally the series. */
  labelFetcher?: any;
  labelDataIndex?: any;
  labelDimIndex?: number;
  layoutRect?: any;
  autoOverflowArea?: boolean;
  /** Style values that win over the option, per state. */
  specified?: Partial<Record<'normal' | 'emphasis' | 'blur' | 'select', any>>;
  dataType?: string;
}

const GLOBAL_KEYS = ['fontStyle', 'fontWeight', 'fontSize', 'fontFamily', 'textShadowColor', 'textShadowBlur', 'textShadowOffsetX', 'textShadowOffsetY'];
const OWN_KEYS = ['align', 'lineHeight', 'width', 'height', 'tag', 'verticalAlign', 'ellipsis'];
const BOX_KEYS = ['padding', 'borderWidth', 'borderRadius', 'borderDashOffset', 'backgroundColor', 'borderColor', 'shadowColor', 'shadowBlur', 'shadowOffsetX', 'shadowOffsetY'];
const inherits = (value: any) => value === 'inherit' || value === 'auto';

function tokenStyle(out: any, model: any, common: any, plain: any, options: LabelOptions, state: boolean, attached: boolean, block: boolean) {
  const inherit = options.inheritColor, base = (!state && common) || {};
  let fill = model.getShallow('color'), stroke = model.getShallow('textBorderColor');
  if (inherits(fill)) fill = inherit || null;
  if (inherits(stroke)) stroke = inherit || null;
  if (!attached) {
    fill = fill || base.color;
    stroke = stroke || base.textBorderColor;
  }
  if (fill != null) out.fill = fill;
  if (stroke != null) out.stroke = stroke;
  const width = model.getShallow('textBorderWidth') ?? base.textBorderWidth;
  if (width != null) out.lineWidth = width;
  const dash = model.getShallow('textBorderType') ?? base.textBorderType;
  if (dash != null) out.lineDash = dash;
  const dashOffset = model.getShallow('textBorderDashOffset') ?? base.textBorderDashOffset;
  if (dashOffset != null) out.lineDashOffset = dashOffset;
  let opacity = model.getShallow('opacity') ?? base.opacity;
  if (!state && opacity == null && block) opacity = options.defaultOpacity;
  if (opacity != null) out.opacity = opacity;
  if (!state && !attached && out.fill == null && inherit) out.fill = inherit;
  for (const key of GLOBAL_KEYS) {
    const value = model.getShallow(key) ?? plain?.getShallow(key) ?? base[key];
    if (value != null) out[key] = value;
  }
  for (const key of OWN_KEYS) {
    const value = model.getShallow(key);
    if (value != null) out[key] = value;
  }
  if (out.verticalAlign == null) {
    const baseline = model.getShallow('baseline');
    if (baseline != null) out.verticalAlign = baseline;
  }
  if (block && options.disableBox) return;
  for (const key of BOX_KEYS) {
    const value = model.getShallow(key);
    if (value != null) out[key] = value;
  }
  const borderType = model.getShallow('borderType');
  if (borderType != null) out.borderDash = borderType;
  if (inherit) {
    if (inherits(out.backgroundColor)) out.backgroundColor = inherit;
    if (inherits(out.borderColor)) out.borderColor = inherit;
  }
}

/**
 * The style of a text element. `state` styles only hold what the option says; `attached` texts
 * get their default colour from the element they label.
 */
export function textStyle(model: any, options: LabelOptions = {}, specified?: any, state = false, attached = false): any {
  const out: any = {}, ecModel = model.ecModel, common = ecModel?.option.textStyle;
  let rich: Set<string>;
  for (let m = model; m && m !== m.ecModel; m = m.parentModel) {
    const names = m.option?.rich;
    if (names) for (const name of Object.keys(names)) (rich ||= new Set()).add(name);
  }
  if (rich) {
    const plain = (model.get('richInheritPlainLabel') ?? ecModel?.get('richInheritPlainLabel')) !== false ? model : null;
    out.rich = {};
    for (const name of rich) tokenStyle(out.rich[name] = {}, model.getModel(['rich', name]), common, plain, options, state, attached, false);
  }
  const overflow = model.get('overflow'), lineOverflow = model.get('lineOverflow');
  if (overflow) out.overflow = overflow;
  if (lineOverflow) out.lineOverflow = lineOverflow;
  const minMargin = model.get('minMargin');
  if (minMargin != null) {
    const half = isNumber(minMargin) ? minMargin / 2 : 0;
    out.margin = [half, half, half, half];
    out.marginIsMinimum = true;
  } else {
    const margin = model.get('textMargin');
    if (margin != null) out.margin = normalizeCssArray(margin);
  }
  tokenStyle(out, model, common, null, options, state, attached, true);
  return specified ? Object.assign(out, specified) : out;
}

/** Where a label goes relative to its element. */
export function textConfig(model: any, options: LabelOptions = {}, state = false): any {
  const out: any = {};
  let position = model.getShallow('position') || (state ? null : 'inside');
  if (position === 'outside') position = options.defaultOutsidePosition || 'top';
  if (position != null) out.position = position;
  const offset = model.getShallow('offset'), rotate = model.getShallow('rotate'), distance = model.getShallow('distance') ?? (state ? null : 5);
  if (offset != null) out.offset = offset;
  if (rotate != null) out.rotation = rotate * Math.PI / 180;
  if (distance != null) out.distance = distance;
  out.outsideFill = model.get('color') === 'inherit' ? options.inheritColor || null : 'auto';
  if (options.autoOverflowArea != null) out.autoOverflowArea = options.autoOverflowArea;
  if (options.layoutRect != null) out.layoutRect = options.layoutRect;
  return out;
}

/** Stands for the colour of an element that is not known yet. */
const OPEN: any = {};
const openIn = (style: any) => Object.keys(style).filter(key => style[key] === OPEN);
function templateOf(models: LabelModels, { inheritColor, disableBox }: LabelOptions, attached: boolean): Template {
  const known = models.templates ||= [], at = (inheritColor ? 1 : 0) + (disableBox ? 2 : 0) + (attached ? 4 : 0);
  if (known[at]) return known[at];
  const any = { inheritColor: inheritColor ? OPEN : null, disableBox, defaultOutsidePosition: 'outside' }, style = textStyle(models.normal, any, null, false, attached), tokens: Template['tokens'] = {};
  for (const name of Object.keys(style.rich || {})) tokens[name] = openIn(style.rich[name]);
  return known[at] = { style, config: attached && textConfig(models.normal, any), open: openIn(style), tokens };
}
/** The same as `textStyle` for the normal state. */
function normalStyle({ style, open, tokens }: Template, { inheritColor, defaultOpacity, specified }: LabelOptions): any {
  const fill = (from: any, keys: string[]) => { const out = { ...from }; for (const key of keys) out[key] = inheritColor; return out; };
  const out = fill(style, open);
  if (style.rich) {
    out.rich = {};
    for (const name of Object.keys(tokens)) out.rich[name] = fill(style.rich[name], tokens[name]);
  }
  if (out.opacity == null && defaultOpacity != null) out.opacity = defaultOpacity;
  return specified?.normal ? Object.assign(out, specified.normal) : out;
}
/** The same as `textConfig` for the normal state. */
function normalConfig({ config }: Template, { inheritColor, defaultOutsidePosition, autoOverflowArea, layoutRect }: LabelOptions): any {
  const out = { ...config };
  if (config.position === 'outside') out.position = defaultOutsidePosition || 'top';
  if (config.outsideFill === OPEN) out.outsideFill = inheritColor;
  if (autoOverflowArea != null) out.autoOverflowArea = autoOverflowArea;
  if (layoutRect != null) out.layoutRect = layoutRect;
  return out;
}

export function labelModels(itemModel: any, name = 'label'): LabelModels {
  const out: any = { normal: itemModel.getModel(name) };
  for (const state of STATES) out[state] = itemModel.getModel([state, name]);
  return out;
}

/** The text of a label, for the item's own value or for one on the way to it. */
export function labelText(models: LabelModels, options: LabelOptions, value?: any): string {
  const { labelFetcher, labelDataIndex, labelDimIndex, defaultText, dataType } = options;
  let text = labelFetcher?.getFormattedLabel(labelDataIndex, 'normal', dataType, labelDimIndex, models.normal?.get('formatter'), value != null ? { interpolatedValue: value } : null);
  if (text == null) text = isFunction(defaultText) ? defaultText(labelDataIndex, options, value) : defaultText;
  return text;
}
const stateText = (models: any, state: string, options: LabelOptions, fallback: string): string =>
  options.labelFetcher?.getFormattedLabel(options.labelDataIndex, state, options.dataType, options.labelDimIndex, models[state]?.get('formatter')) ?? fallback;

/**
 * Gives an element (or a text element itself) the label its options describe. States other than
 * normal are only worked out when the element first enters one.
 */
export function setLabel(el: any, models: LabelModels, options: LabelOptions = {}) {
  const own = el instanceof Text, { normal } = models;
  const show = !!normal.getShallow('show');
  if (!show && !STATES.some(state => models[state]?.getShallow('show'))) {
    const text = own ? el : el.getTextContent();
    if (text) text.ignore = true;
    return;
  }
  let label: any = own ? el : el.getTextContent();
  if (!label) el.setTextContent(label = new Text());
  if (!own && el.stateProxy) label.stateProxy = el.stateProxy;
  const text = labelText(models, options), template = templateOf(models, options, !own);
  const style = normalStyle(template, options);
  style.text = text;
  if (label.style.x != null) style.x = label.style.x;
  if (label.style.y != null) style.y = label.style.y;
  if (!own) el.setTextConfig(normalConfig(template, options));
  label.silent = !!normal.getShallow('silent');
  label.ignore = !show;
  label.useStyle(style);
  label.buildStates = () => {
    for (const name of STATES) {
      const model = models[name];
      if (!model) continue;
      const state = label.ensureState(name), shown = !!(model.getShallow('show') ?? show);
      if (shown !== show) state.ignore = !shown;
      state.style = textStyle(model, options, options.specified?.[name], true, !own);
      state.style.text = stateText(models, name, options, text);
    }
  };
  if (own) return;
  const build = el.buildStates;
  el.buildStates = () => {
    build?.();
    for (const name of STATES) if (models[name]) el.ensureState(name).textConfig = { ...el.states[name].textConfig, ...textConfig(models[name], options, true) };
  };
}

// ---- default texts

export function defaultLabel(data: any, i: number): string {
  const dims: string[] = data.mapDimensionsAll('defaultedLabel');
  if (dims.length === 1) {
    const value = rawValue(data, i, dims[0]);
    return value != null ? `${value}` : null;
  }
  return dims.length ? dims.map(dim => rawValue(data, i, dim)).join(' ') : undefined;
}
export function defaultInterpolatedLabel(data: any, value: any): string {
  if (!isArray(value)) return `${value}`;
  const dims: string[] = data.mapDimensionsAll('defaultedLabel');
  return dims.map(dim => data.getDimensionIndex(dim)).filter(at => at >= 0).map(at => value[at]).join(' ');
}

// ---- numbers that count up to their value

function between(from: any, to: any, percent: number, precision: any): any {
  if (isNumber(to)) {
    const value = (from || 0) + (to - (from || 0)) * percent;
    return round(value, precision == null || precision === 'auto' ? Math.max(getPrecision(from || 0), getPrecision(to)) : precision);
  }
  if (to == null || isString(to)) return percent < 1 ? from : to;
  return to;
}
export function interpolateRaw(data: any, precision: any, from: any, to: any, percent: number): any {
  if (!isArray(to)) return between(from, to, percent, precision);
  const list = from || [];
  return to.map((value: any, i: number) => {
    const info = data?.getDimensionInfo(i);
    return info?.type === 'ordinal' || !isNumber(value) ? (percent < 1 && list[i] != null ? list : to)[i] : between(list[i], value, percent, precision);
  });
}

/** Lets a label count from the value it showed before (or zero) to `value`. */
export function setValueAnimation(label: any, models: LabelModels, value: any, options: LabelOptions, data: any, getDefaultText: (value: any) => string) {
  if (!label) return;
  label.shownValue = value;
  if (!models.normal.get('valueAnimation')) return;
  const precision = models.normal.get('precision');
  const show = (current: any) => label.setStyle('text', labelText(models, { ...options, defaultText: getDefaultText(current) }, current));
  const run = (from: any, config: AnimateConfig) => {
    if (!config || from === value) return;
    show(interpolateRaw(data, precision, from, value, 0));
    label.percent = 0;
    label.animateTo({ percent: 1 }, {
      ...config, done: undefined,
      during: (percent: number) => {
        const current = interpolateRaw(data, precision, from, value, percent);
        label.shownValue = percent === 1 ? value : current;
        show(current);
      },
    });
  };
  label.enter = (config: AnimateConfig) => run(null, config);
  label.takeOver = (old: any, config: AnimateConfig) => run(old.shownValue, config);
}
