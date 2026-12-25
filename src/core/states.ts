// Emphasis, blur and select: which elements are in them, and what they look like by default.
import { isArray, isArrayLike, isObject } from '../util/util.ts';
import { liftColor } from '../util/color.ts';
import { queryDataIndex, toArray } from '../model/refer.ts';
import { Path } from '../render/element.ts';

export const NORMAL = 0, BLUR = 1, EMPHASIS = 2;

/** Chart data attached to an element. */
export interface ECData {
  dataIndex?: number; seriesIndex?: number; dataType?: string; dataModel?: any;
  eventData?: any; tooltipConfig?: any; ssrType?: string;
  /** What stays visible while this is highlighted: 'self', 'series', data indices, or indices by data type. */
  focus?: any; blurScope?: string;
  componentMainType?: string; componentIndex?: number; componentHighDownName?: string;
}
export const ecData = (el: any): ECData => el.ec || (el.ec = {});

const present = (paint: any) => paint != null && paint !== 'none';
/** The value of a style property without states. */
const plainStyle = (el: any, key: string) => {
  const saved = el._normal?.style;
  return saved && key in saved ? saved[key] : el.style[key];
};

/** What highlighting makes of a style: the fill gets lighter, or else the stroke, unless the option has a say in it. */
export function lighter(style: any, fill: any, stroke: any): any {
  if (style.fill === 'inherit') return { ...style, fill };
  if (!present(style.fill) && present(fill)) return { ...style, fill: liftColor(fill) };
  if (!present(style.stroke) && present(stroke)) return { ...style, stroke: liftColor(stroke) };
  return style;
}

const lifted = (el: any, state: any) => state && state.z2 == null ? { ...state, z2: el.plainZ2() + (el.z2EmphasisLift ?? 10) } : state;

/** What a state adds to what the option says: a lighter colour, a higher place, or fading. */
function defaultState(this: any, name: string, targets?: string[]): any {
  let state = this.states[name];
  if (!this.style) return state;
  if (name === 'emphasis') {
    if (this instanceof Path) {
      const selected = targets?.includes('select') ? this.states.select?.style : null;
      const fill = selected?.fill || plainStyle(this, 'fill'), stroke = selected?.stroke || plainStyle(this, 'stroke');
      if (present(fill) || present(stroke)) {
        const own = state?.style || {}, style = lighter(own, fill, stroke);
        if (style !== own || !state) state = { ...state, style };
      }
    }
    return lifted(this, state);
  }
  if (name === 'select') return state && state.z2 == null ? { ...state, z2: this.plainZ2() + (this.z2SelectLift ?? 9) } : state;
  if (name === 'blur') {
    if (state?.style?.opacity != null) return state;
    return { ...state, style: { opacity: (plainStyle(this, 'opacity') ?? 1) * 0.1, ...state?.style } };
  }
  return state;
}

/** The same for lines to labels, which keep their colour. */
export function defaultLineState(this: any, name: string, targets?: string[]): any {
  return name === 'emphasis' ? lifted(this, this.states.emphasis) : defaultState.call(this, name, targets);
}

/** Runs over an element and, for groups, everything in it. */
function deep(el: any, visit: (el: any) => void) {
  visit(el);
  if (el.isGroup) el.traverse((child: any) => { visit(child); });
}
export function setDefaultStates(el: any) {
  el.stateProxy = defaultState;
  const text = el.getTextContent(), line = el.getTextGuideLine();
  if (text) text.stateProxy = defaultState;
  if (line) line.stateProxy = defaultLineState;
}

/** `onHoverStateChange` lets parts that belong together, such as a line and its markers, follow each other. */
const setHover = (el: any, state: number) => {
  if (el.hoverState !== state) el.onHoverStateChange?.(state);
  el.hoverState = state;
};
const emphasize = (el: any) => setHover(el, EMPHASIS);
const calm = (el: any) => { if (el.hoverState === EMPHASIS) setHover(el, NORMAL); };
const fade = (el: any) => setHover(el, BLUR);
const unfade = (el: any) => { if (el.hoverState === BLUR) setHover(el, NORMAL); };

/** `digit` tells apart several reasons to highlight; the element calms down when all are gone. */
export function enterEmphasis(el: any, digit = 0) { el.heldBy |= 1 << (digit || 0); deep(el, emphasize); }
export function leaveEmphasis(el: any, digit = 0) { el.heldBy &= ~(1 << (digit || 0)); if (!el.heldBy) deep(el, calm); }
export const enterBlur = (el: any) => deep(el, fade);
export const leaveBlur = (el: any) => deep(el, unfade);
export const enterSelect = (el: any) => deep(el, e => { e.selected = true; });
export const leaveSelect = (el: any) => deep(el, e => { e.selected = false; });
const touchSilent = (el: any, e: any) => el.highDownSilentOnTouch && e.zrByTouch;
const pointerOver = (el: any, e: any) => { if (!touchSilent(el, e) && !el.heldBy) deep(el, emphasize); };
const pointerOut = (el: any, e: any) => { if (!touchSilent(el, e) && !el.heldBy) deep(el, calm); };

const digits = new Map<any, number>();
export const highlightDigit = (key: any): number => {
  if (!digits.has(key) && digits.size < 31) digits.set(key, digits.size + 1);
  return digits.get(key);
};

export const isHoverable = (el: any): boolean => !!el?.hoverable;

/** Makes an element react to the pointer; `focus` says what fades meanwhile. */
export function enableHover(el: any, focus?: any, blurScope?: string, disabled?: boolean) {
  if (disabled) { el.hoverable = false; return; }
  el.hoverable = true;
  deep(el, setDefaultStates);
  const data = ecData(el);
  if (focus != null) { data.focus = focus; data.blurScope = blurScope; }
  else if (data.focus) data.focus = null;
}
export function enableComponentHover(el: any, model: any, name: string) {
  const data = ecData(el);
  data.componentMainType = model.mainType;
  data.componentIndex = model.componentIndex;
  data.componentHighDownName = name;
}

const STYLE_GETTER: any = { itemStyle: 'getItemStyle', lineStyle: 'getLineStyle', areaStyle: 'getAreaStyle' };
/** Copies the emphasis, blur and select styles of a model onto an element. */
export function stateStyles(el: any, model: any, part = 'itemStyle', getter?: (model: any) => any) {
  for (const name of ['emphasis', 'blur', 'select']) {
    const from = model.getModel([name, part]);
    el.ensureState(name).style = getter ? getter(from) : from[STYLE_GETTER[part]]();
  }
}

// ---- blurring

const viewOf = (api: any, model: any) => model.mainType === 'series' ? api.getViewOfSeriesModel(model) : api.getViewOfComponentModel(model);

export function leaveAllBlur(api: any) {
  const ecModel = api.getModel(), series: any[] = [], views: any[] = [];
  ecModel.eachComponent((mainType: string, model: any) => {
    const view = viewOf(api, model);
    if (mainType !== 'series') views.push(view);
    if (model.blurred) {
      view?.group.traverse(unfade);
      if (mainType === 'series') series.push(model);
    }
    model.blurred = false;
  });
  for (const view of views) view?.toggleBlurSeries?.(series, false, ecModel);
}

export function blurSeries(seriesIndex: number, focus: any, scope: string, api: any) {
  if (seriesIndex == null || !focus || focus === 'none') return;
  const ecModel = api.getModel(), target = ecModel.getSeriesByIndex(seriesIndex);
  if (!target) return;
  scope = scope || 'coordinateSystem';
  const system = (series: any) => series.coordinateSystem?.master || series.coordinateSystem;
  const home = system(target), blurred: any[] = [];
  const spare = (data: any, indices: ArrayLike<number>) => {
    for (let i = 0; data && i < indices.length; i++) {
      const el = data.getItemGraphicEl(indices[i], true);
      if (el) leaveBlur(el);
    }
  };
  ecModel.eachSeries((series: any) => {
    const same = series === target, other = system(series);
    const together = other && home ? other === home : same;
    if ((scope === 'series' && !same) || (scope === 'coordinateSystem' && !together) || (focus === 'series' && same)) return;
    api.getViewOfSeriesModel(series)?.group.traverse((el: any) => { if (!(el.heldBy && same && focus === 'self')) fade(el); });
    if (isArrayLike(focus)) spare(series.getData(), focus as any);
    else if (isObject(focus)) for (const type of Object.keys(focus)) spare(series.getData(type), (focus as any)[type]);
    blurred.push(series);
    series.blurred = true;
  });
  ecModel.eachComponent((mainType: string, model: any) => {
    if (mainType !== 'series') api.getViewOfComponentModel(model)?.toggleBlurSeries?.(blurred, true, ecModel);
  });
}
export function blurComponent(mainType: string, index: number, api: any) {
  const model = mainType != null && index != null && api.getModel().getComponent(mainType, index);
  if (!model) return;
  model.blurred = true;
  const view = api.getViewOfComponentModel(model);
  if (view?.focusBlurEnabled) view.group.traverse(fade);
}

/** Elements of a component that light up together, such as a legend item and its icon. */
export function componentDispatchers(mainType: string, index: number, name: string, api: any): { dispatchers: any[]; focusSelf: boolean } {
  const model = mainType && mainType !== 'series' && index != null && name != null && api.getModel().getComponent(mainType, index);
  const dispatchers: any[] = (model && api.getViewOfComponentModel(model)?.findHighDownDispatchers?.(name)) || null;
  return { dispatchers, focusSelf: !!dispatchers?.some(el => ecData(el).focus === 'self') };
}
export function hoverStart(el: any, e: any, api: any) {
  const data = ecData(el);
  const { dispatchers, focusSelf } = componentDispatchers(data.componentMainType, data.componentIndex, data.componentHighDownName, api);
  if (dispatchers) {
    if (focusSelf) blurComponent(data.componentMainType, data.componentIndex, api);
    for (const one of dispatchers) pointerOver(one, e);
    return;
  }
  blurSeries(data.seriesIndex, data.focus, data.blurScope, api);
  if (data.focus === 'self') blurComponent(data.componentMainType, data.componentIndex, api);
  pointerOver(el, e);
}
export function hoverEnd(el: any, e: any, api: any) {
  leaveAllBlur(api);
  const data = ecData(el);
  const { dispatchers } = componentDispatchers(data.componentMainType, data.componentIndex, data.componentHighDownName, api);
  for (const one of dispatchers || [el]) pointerOut(one, e);
}
/** `highlight` actions blur the rest just like the pointer does. */
export function blurFromPayload(series: any, payload: any, api: any) {
  const data = series.getData(payload.dataType);
  if (!data) return;
  const found = queryDataIndex(data, payload), first = isArray(found) ? found[0] : found;
  let el = first == null ? data.getItemGraphicEl(0) : data.getItemGraphicEl(first, true);
  for (let i = 0; !el && i < Math.min(data.count(), 1000); i++) el = data.getItemGraphicEl(i);
  if (el) blurSeries(series.seriesIndex, ecData(el).focus, ecData(el).blurScope, api);
  else blurSeries(series.seriesIndex, series.get(['emphasis', 'focus']), series.get(['emphasis', 'blurScope']), api);
}

/** The highlight and downplay methods of charts. */
export function highlightItems(series: any, payload: any, on: boolean) {
  const data = series.getData(payload && payload.dataType);
  if (!data) return;
  const digit = payload?.highlightKey != null ? highlightDigit(payload.highlightKey) : 0;
  const apply = (el: any) => { if (isHoverable(el)) (on ? enterEmphasis : leaveEmphasis)(el, digit); };
  const found = queryDataIndex(data, payload);
  if (found != null) for (const i of toArray(found)) apply(data.getItemGraphicEl(i, on));
  else {
    data.eachItemGraphicEl(apply);
    if (data.batch) apply(data.batch);
  }
}
export function selectItems(series: any, payload: any) {
  const data = series.getData(payload.dataType);
  if (!data) return;
  const found = toArray(queryDataIndex(data, payload));
  series[payload.type](found, payload.dataType);
}
export function updateSelection(series: any) {
  if (!series.option.selectedMap && !series.hadSelection) return;
  series.hadSelection = true;
  for (const { data, type } of series.getAllData()) {
    const all = series.option.selectedMap === 'all';
    if (data.batch) {
      (all ? enterSelect : leaveSelect)(data.batch);
      if (!all) for (const i of series.selectedRows(type)) data.getItemGraphicEl(i, true);
    }
    data.eachItemGraphicEl((el: any, i: number) => (series.isSelected(i, type) ? enterSelect : leaveSelect)(el));
  }
}
export function selectedIndices(ecModel: any) {
  const out: any[] = [];
  ecModel.eachSeries((series: any) => {
    for (const { type } of series.getAllData()) {
      const dataIndex = series.getSelectedDataIndices();
      if (dataIndex.length) out.push({ dataIndex, seriesIndex: series.seriesIndex, ...(type != null ? { dataType: type } : null) });
    }
  });
  return out;
}

/** Puts an element in the states its flags call for. */
export function applyStates(el: any) {
  if (el.selected || el.hoverState) el.prepareStates();
  const names = el.currentStates.filter((name: string) => name !== 'emphasis' && name !== 'blur' && name !== 'select');
  if (el.selected && el.states.select) names.push('select');
  if (el.hoverState === EMPHASIS && el.states.emphasis) names.push('emphasis');
  else if (el.hoverState === BLUR && el.states.blur) names.push('blur');
  el.useStates(names);
}
export const isSelectPayload = (payload: any) => payload.type === 'select' || payload.type === 'unselect' || payload.type === 'toggleSelect';
export const isHoverPayload = (payload: any) => payload.type === 'highlight' || payload.type === 'downplay';
