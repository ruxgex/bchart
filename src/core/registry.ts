// Everything charts are put together from. Built-in features register themselves here through
// the same functions extensions use, so the two are interchangeable.
import { isArray, isFunction, isObject, isString, type Dict } from '../util/util.ts';
import { ComponentModel, registerModel, registerSubTypeDefaulter, splitType } from '../model/component.ts';
import { SeriesModel } from '../model/series.ts';
import { registerTransform } from '../data/transform.ts';
import { registerPainter } from '../render/stage.ts';
import { ComponentView, ChartView } from './view.ts';

export const PRIORITY = {
  PROCESSOR: { SERIES_FILTER: 800, STACK: 900, FILTER: 1000, AXIS_STATISTICS: 920, STATISTIC: 5000 },
  VISUAL: {
    LAYOUT: 1000, PROGRESSIVE_LAYOUT: 1100, GLOBAL: 2000, CHART: 3000, COMPONENT: 4000, CHART_ITEM: 4500, CHART_DATA_CUSTOM: 4500,
    POST_CHART_LAYOUT: 4600, BRUSH: 5000, ARIA: 6000, DECAL: 7000,
  },
};

/** One step of an update: either once for the whole chart, or once per series. */
export interface Stage {
  priority: number;
  isLayout?: boolean;
  seriesType?: string;
  /** Also run for series hidden by the legend. */
  performRawSeries?: boolean;
  getTargetSeries?: (ecModel: any, api: any) => any;
  overallReset?: (ecModel: any, api: any, payload: any) => void;
  reset?: (series: any, ecModel: any, api: any, payload: any) => any;
}
export interface Action {
  actionType: string; refinedEventType: string; nonRefinedEventType: string;
  update: string; action: (payload: any, ecModel: any, api: any) => any;
  refineEvent?: (results: any[], payload: any, ecModel: any, api: any) => any;
}

export const preprocessors: ((option: any, isTheme?: boolean) => void)[] = [];
export const processors: Stage[] = [];
export const visuals: Stage[] = [];
export const coordinateSystems = new Map<string, any>();
/** Created before the others, whose components can be laid out inside them. */
export const boxCoordinateSystems = new Map<string, any>();
export const actions = new Map<string, Action>();
/** Event names users can listen to, and the action that repeats an event on a connected chart. */
export const publicEvents = new Set<string>();
export const eventActions = new Map<string, string>();
export const themes: Dict = {};
export const loadings: Dict<(api: any, options: any) => any> = {};
export const customSeries: Dict<Function> = {};
const lifecycles: Dict<Function[]> = {};
const maps: Dict = {};
export const mapLoaders: { register?: (name: string, ...args: any[]) => void; get?: (name: string) => any } = {};
export const canvasCreator: { create?: (width?: number, height?: number) => any } = {};

export const registerTheme = (name: string, theme: any) => { themes[name] = theme; };
export const registerPreprocessor = (fn: (option: any, isTheme?: boolean) => void) => { if (!preprocessors.includes(fn)) preprocessors.push(fn); };

function addStage(list: Stage[], priority: any, stage: any, fallback: number, isLayout?: boolean) {
  if (isFunction(priority) || isObject(priority)) { stage = priority; priority = fallback; }
  if (isNaN(priority) || priority == null) throw new Error('Illegal priority');
  const made: Stage = isFunction(stage) ? { priority, overallReset: stage as any, isLayout } : { ...stage, priority, isLayout };
  let i = list.length;
  while (i > 0 && list[i - 1].priority > priority) i--;
  list.splice(i, 0, made);
}
export const registerProcessor = (priority: any, processor?: any) => addStage(processors, priority, processor, 2000);
export const registerLayout = (priority: any, layout?: any) => addStage(visuals, priority, layout, PRIORITY.VISUAL.LAYOUT, true);
export const registerVisual = (priority: any, visual?: any) => addStage(visuals, priority, visual, PRIORITY.VISUAL.CHART);

export function registerUpdateLifecycle(name: string, handler: Function) { (lifecycles[name] ||= []).push(handler); }
export const lifecycle = (name: string, ...args: any[]) => { for (const handler of lifecycles[name] || []) handler(...args); };
export const registerPostInit = (handler: Function) => registerUpdateLifecycle('afterinit', handler);
export const registerPostUpdate = (handler: Function) => registerUpdateLifecycle('afterupdate', handler);

export function registerAction(info: any, event?: any, action?: any) {
  if (isFunction(event)) { action = event; event = ''; }
  let type: string = info, update: string, refineEvent: any, publishBoth: boolean;
  if (isObject(info)) {
    ({ type, update, refineEvent, publishNonRefinedEvent: publishBoth, event } = info as any);
    action = action || (info as any).action;
  }
  if (actions.has(type)) return;
  const refined = (event || type).toLowerCase(), plain = refineEvent ? type.toLowerCase() : refined;
  actions.set(type, { actionType: type, refinedEventType: refined, nonRefinedEventType: plain, update, action, refineEvent });
  publicEvents.add(refined);
  if (refineEvent && publishBoth) publicEvents.add(plain);
  eventActions.set(plain, type);
}

export function registerCoordinateSystem(type: string, CoordinateSystem: any, box?: boolean) {
  (box ? boxCoordinateSystems : coordinateSystems).set(type, CoordinateSystem);
}
export function getCoordinateSystemDimensions(type: string): any[] {
  const System = coordinateSystems.get(type) || boxCoordinateSystems.get(type);
  return System ? (System.getDimensionsInfo ? System.getDimensionsInfo() : System.dimensions.slice()) : undefined;
}
export const registerLoading = (name: string, effect: (api: any, options: any) => any) => { loadings[name] = effect; };
export const setCanvasCreator = (creator: any) => { canvasCreator.create = creator; };
export function registerMap(name: string, geo: any, specialAreas?: any) {
  if (mapLoaders.register) mapLoaders.register(name, geo, specialAreas);
  else maps[name] = [geo, specialAreas];
}
export const pendingMaps = maps;
export const getMap = (name: string) => mapLoaders.get?.(name);
export function registerCustomSeries(name: string, renderItem: Function) { customSeries[name] = renderItem; }

// ---- views

const componentViews = new Map<string, any>(), chartViews = new Map<string, any>();
export function registerComponentView(View: any) {
  const type = View.type || View.prototype.type;
  View.prototype.type = type;
  componentViews.set(type, View);
  return View;
}
export function registerChartView(View: any) {
  const type = View.type || View.prototype.type;
  View.prototype.type = type;
  chartViews.set(type, View);
  return View;
}
export const componentViewOf = (type: string) => componentViews.get(type) || componentViews.get(splitType(type).main);
export const chartViewOf = (subType: string) => chartViews.get(subType);

ComponentView.registerClass = registerComponentView;
ChartView.registerClass = registerChartView;

/** What an extension's installer gets to work with. */
export const registers = {
  registerPreprocessor, registerProcessor, registerPostInit, registerPostUpdate, registerUpdateLifecycle, registerAction,
  registerCoordinateSystem, registerLayout, registerVisual, registerTransform, registerLoading, registerMap,
  registerImpl: () => {}, PRIORITY, ComponentModel, ComponentView, SeriesModel, ChartView,
  registerComponentModel: registerModel, registerComponentView, registerSeriesModel: registerModel, registerChartView,
  registerCustomSeries, registerSubTypeDefaulter, registerPainter,
};
const used = new Set<any>();
/** Installs extensions. Built-in features are always there, so their installers do nothing. */
export function use(extension: any) {
  if (isArray(extension)) { extension.forEach(use); return; }
  if (!extension || used.has(extension)) return;
  used.add(extension);
  (isFunction(extension) ? extension : extension.install)?.(registers);
}

function targetsOf(stage: Stage, ecModel: any, api: any): any[] {
  const targets = stage.getTargetSeries(ecModel, api), out: any[] = [];
  // A list, or what `echarts.util.createHashMap` makes.
  if (targets?.each) targets.each((series: any) => { out.push(series); }); else if (targets) out.push(...targets);
  return out;
}
/** Runs the steps of a list in order. */
export function runStages(stages: Stage[], ecModel: any, api: any, payload: any, options: { layout?: boolean } = {}) {
  for (const stage of stages) {
    if (options.layout === false && stage.isLayout) continue;
    if (stage.overallReset) { stage.overallReset(ecModel, api, payload); continue; }
    if (!stage.reset) continue;
    const each = (series: any) => runSeriesStage(stage, series, ecModel, api, payload);
    if (stage.getTargetSeries) for (const series of targetsOf(stage, ecModel, api)) each(series);
    else if (stage.seriesType) ecModel[stage.performRawSeries ? 'eachRawSeriesByType' : 'eachSeriesByType'](stage.seriesType, each);
    else ecModel[stage.performRawSeries ? 'eachRawSeries' : 'eachSeries'](each);
  }
}
/** With `start`, only what is done item by item for those from there on. */
function runSeriesStage(stage: Stage, series: any, ecModel: any, api: any, payload: any, start = 0) {
  let work = stage.reset(series, ecModel, api, payload);
  if (!work) return;
  if (!isArray(work)) work = [work];
  const data = series.getData();
  for (const { progress, dataEach } of work) {
    const end = data.count();
    if (progress) {
      let next = start;
      progress({ start, end, count: end - start, next: () => next < end ? next++ : null }, data);
    }
    else if (dataEach) for (let i = start; i < end; i++) dataEach(data, i);
  }
}
/** Runs the steps for items that have been added to a series. */
export function continueStages(stages: Stage[], series: any, ecModel: any, api: any, start: number) {
  for (const stage of stages) {
    if (!stage.reset || (stage.seriesType && stage.seriesType !== series.subType)) continue;
    if (stage.getTargetSeries && !targetsOf(stage, ecModel, api).includes(series)) continue;
    runSeriesStage(stage, series, ecModel, api, null, start);
  }
}

export const themeOf = (theme: any) => isString(theme) ? themes[theme] : theme;
