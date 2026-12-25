// A chart instance: options in, pictures and events out.
import { isArray, isObject, isString, clone, defaults, extend, setAsPrimitive, logError, type Dict } from '../util/util.ts';
import { GlobalModel, SeriesModel } from '../model/global.ts';
import { backwardCompat } from '../model/compat.ts';
import { createLocaleObject, SYSTEM_LANG } from '../model/locale.ts';
import { DARK_THEME } from '../model/theme.ts';
import { Model } from '../model/model.ts';
import { splitType, type ComponentModel } from '../model/component.ts';
import { conditionFromPayload, idName, parseFinder, queryDataIndex, splitFinder, toArray } from '../model/refer.ts';
import { Eventful, Group } from '../render/element.ts';
import { Arc, Rect } from '../render/shapes.ts';
import { Text, platform } from '../render/text.ts';
import { init as initStage, type Stage } from '../render/stage.ts';
import type { Column, SeriesData } from '../data/series-data.ts';
import { coreReady, loadCore } from '../wasm/core.ts';
import {
  actions, boxCoordinateSystems, chartViewOf, componentViewOf, continueStages, coordinateSystems, eventActions, lifecycle, loadings, preprocessors, processors,
  publicEvents, registerAction, registerLoading, registerTheme, runStages, themeOf, visuals,
} from './registry.ts';
import {
  applyStates, blurComponent, blurFromPayload, componentDispatchers, ecData, enterBlur, enterEmphasis, enterSelect, hoverEnd, hoverStart, isHoverable,
  isHoverPayload, isSelectPayload, leaveAllBlur, leaveBlur, leaveEmphasis, leaveSelect, selectedIndices, selectItems, updateSelection,
} from './states.ts';
import { settle } from './settle.ts';
import { ComponentView, type ChartView } from './view.ts';

const MOUSE_EVENTS = ['click', 'dblclick', 'mouseover', 'mouseout', 'mousemove', 'mousedown', 'mouseup', 'globalout', 'contextmenu'];
const DOM_KEY = '_echarts_instance_';
const instances = new Map<string, BChart>();
/** Stands for the view of components that draw nothing, such as datasets. */
const BLANK_VIEW = new ComponentView();
const connected = new Set<string>();
let nextId = Date.now(), nextGroup = Date.now();

registerTheme('dark', DARK_THEME);

/** Matches `chart.on(event, query, …)` against what was hit. */
class QueryFilter {
  info: { target: any; event: any; model: any; view: any };
  normalizeQuery(query: any) {
    const component: Dict = {}, item: Dict = {}, other: Dict = {};
    if (isString(query)) {
      const { main, sub } = splitType(query);
      component.mainType = main || null;
      component.subType = sub || null;
    }
    else {
      for (const key of Object.keys(query)) {
        const match = /^(.+)(Index|Name|Id)$/.exec(key);
        if (match && match[1] !== 'data') { component.mainType = match[1]; component[match[2].toLowerCase()] = query[key]; }
        else if (key === 'name' || key === 'dataIndex' || key === 'dataType') item[key] = query[key];
        else other[key] = query[key];
      }
    }
    return { component, item, other };
  }
  filter(type: string, { component, item, other }: any): boolean {
    if (!this.info) return true;
    const { target, event, model, view } = this.info;
    if (!model || !view) return true;
    const matches = (query: any, host: any, key: string, hostKey = key) => query[key] == null || host[hostKey] === query[key];
    return matches(component, model, 'mainType') && matches(component, model, 'subType') && matches(component, model, 'index', 'componentIndex')
      && matches(component, model, 'name') && matches(component, model, 'id')
      && matches(item, event, 'name') && matches(item, event, 'dataIndex') && matches(item, event, 'dataType')
      && (!view.filterForExposedEvent || view.filterForExposedEvent(type, other, target, event));
  }
  afterTrigger() { this.info = null; }
}

const API_METHODS = ['getDom', 'getZr', 'getWidth', 'getHeight', 'getDevicePixelRatio', 'dispatchAction', 'isSSR', 'isDisposed', 'on', 'off',
  'getDataURL', 'getConnectedDataURL', 'getOption', 'getId', 'updateLabelLayout'];

interface UpdateParams { seriesTransition?: any; optionChanged?: boolean; updatedSeries?: any[] }

export class BChart extends Eventful {
  id = 'ec_' + nextId++;
  /** Charts with the same group, once connected, share their interactions. */
  group: string;
  private zr: Stage;
  private ecModel: GlobalModel;
  private theme: any;
  private locale: any;
  private api: any;
  private componentViews = new Map<string, ComponentView>();
  private chartViews = new Map<string, ChartView>();
  private systems: any[] = [];
  private messages = new Eventful();
  private pendingActions: any[] = [];
  /** An update to be done in the next frame. */
  private pending: { silent: boolean; params: UpdateParams; appended?: Set<any> } = null;
  private busy = false;
  private statesChanged = false;
  private painted = false;
  private announced = false;
  private disposed = false;
  /** The data of the last update, with what its series read. */
  private held = new Set<SeriesData>();
  private connectStatus: '' | 'pending' | 'updating' = '';
  private loading: any = null;
  private ssr: boolean;
  /** While actions are carried out that an update has asked for. */
  private following = false;
  private cycle = 0;
  private waiting: (() => void)[] = null;

  constructor(private dom: any, theme: any, opts: any = {}) {
    super(new QueryFilter());
    (this as any).__v_skip = true; // Keeps Vue from making it reactive.
    this.ssr = !!opts.ssr;
    this.zr = initStage(dom, {
      renderer: opts.renderer || 'canvas', devicePixelRatio: opts.devicePixelRatio, width: opts.width, height: opts.height, ssr: opts.ssr,
      useCoarsePointer: opts.useCoarsePointer, pointerSize: opts.pointerSize,
    });
    this.applyTheme(theme);
    this.locale = createLocaleObject(opts.locale || SYSTEM_LANG);
    this.api = this.createAPI();
    this.zr.beforeFrame = () => this.onFrame();
    this.resize = this.resize.bind(this);
    this.bindEvents();
    setAsPrimitive(this);
    if (!loadCore()) {
      this.waiting = [];
      coreReady().then(() => {
        const todo = this.waiting;
        this.waiting = null;
        if (!this.disposed) for (const step of todo) step();
      });
    }
  }

  // ---- options

  setOption(option: any, notMerge?: any, lazyUpdate?: boolean) {
    if (this.busy) { logError('`setOption` should not be called during main process.'); return; }
    if (this.gone()) return;
    if (this.waiting) { this.waiting.push(() => this.setOption(option, notMerge, lazyUpdate)); return; }
    let silent: boolean, replaceMerge: any, transition: any;
    if (isObject(notMerge)) ({ lazyUpdate, silent, replaceMerge, transition, notMerge } = notMerge as any);
    this.start();
    try {
      if (!this.ecModel || notMerge) {
        this.ecModel = new GlobalModel(this.theme, this.locale instanceof Model ? this.locale : new Model(this.locale), this.api);
        this.ecModel.ssr = this.ssr;
      }
      this.ecModel.setOption(option, { replaceMerge }, [backwardCompat, ...preprocessors]);
      const params: UpdateParams = { seriesTransition: transition, optionChanged: true };
      if (lazyUpdate) {
        this.pending = { silent, params };
        this.busy = false;
        this.zr.wakeUp();
        return;
      }
      this.prepare();
      this.update(null, params);
    } finally {
      this.busy = false;
      if (!lazyUpdate) this.pending = null;
    }
    if (!this.ssr) this.flush();
    this.finishCycle(silent);
  }
  getOption() { return this.ecModel && this.ecModel.getOption(); }
  getModel() { return this.ecModel; }
  clear() { if (!this.gone()) this.setOption({ series: [] }, true); }

  setTheme(theme: any, opts: any = {}) {
    if (this.busy) { logError('`setTheme` should not be called during main process.'); return; }
    if (this.gone()) return;
    if (this.waiting) { this.waiting.push(() => this.setTheme(theme, opts)); return; }
    if (!this.ecModel) return;
    let { silent } = opts, params: UpdateParams = null;
    if (this.pending) { silent ??= this.pending.silent; params = this.pending.params; this.pending = null; }
    this.run(() => {
      this.applyTheme(theme);
      this.ecModel.setTheme(this.theme);
      this.prepare();
      this.update({ type: 'setTheme' }, params);
    });
    this.finishCycle(silent);
  }
  private applyTheme(theme: any) {
    theme = themeOf(theme);
    if (!theme) return;
    this.theme = clone(theme);
    backwardCompat(this.theme, true);
  }

  resize(opts: any = {}) {
    if (this.busy) { logError('`resize` should not be called during main process.'); return; }
    if (this.gone()) return;
    this.zr.resize(opts, true);
    this.loading?.resize?.();
    if (!this.ecModel) { this.zr.paintNow(); return; }
    let rebuild = this.ecModel.resetOption('media'), { silent } = opts;
    if (this.pending) { silent ??= this.pending.silent; rebuild = true; this.pending = null; }
    this.run(() => {
      if (rebuild) this.prepare();
      this.update({ type: 'resize', animation: { duration: 0, ...opts.animation } });
    });
    this.finishCycle(silent);
    if (this.disposed) return;
    this.applyChangedStates();
    this.zr.paintNow();
  }

  appendData(params: { seriesIndex: number; data: any }) {
    if (this.gone()) return;
    if (this.waiting) { this.waiting.push(() => this.appendData(params)); return; }
    const series = this.ecModel.getSeriesByIndex(params.seriesIndex);
    series.appendData(params);
    if (!this.pending) this.pending = { silent: true, params: {}, appended: new Set() };
    this.pending.appended?.add(series);
    this.zr.wakeUp();
  }

  // ---- the update cycle

  private start() {
    this.busy = true;
    this.cycle = (this.cycle + 1) % 1e6;
    // What is written to a text only moves from the last state to this one.
    if (this.ssr && !this.following) this.zr.animation.finishAll();
  }
  private run(work: () => void) {
    this.start();
    try { work(); } finally { this.busy = false; }
  }
  private finishCycle(silent: boolean) {
    this.following = true;
    // A handler may have disposed of the chart.
    try { while (this.pendingActions.length && !this.disposed) this.doAction(this.pendingActions.shift(), silent); } finally { this.following = false; }
    if (!silent && !this.disposed) this.trigger('updated');
  }
  private onFrame() {
    if (this.disposed) return;
    this.applyChangedStates();
    if (!this.pending) return;
    const { silent, params, appended } = this.pending;
    this.pending = null;
    this.run(() => {
      if (appended && Array.from(appended).every(series => this.canContinue(series))) {
        for (const series of appended) this.continueSeries(series);
        this.releaseReplaced(this.ecModel);
        return;
      }
      this.prepare();
      this.update(null, params);
    });
    this.finishCycle(silent);
  }
  private flush() { this.applyChangedStates(); this.zr.flush(); }

  /** Makes sure every component and series has its view, and drops the views of removed ones. */
  private prepare() {
    const { ecModel, api } = this;
    const sync = (views: Map<string, any>, viewClass: (model: any) => any, each: (visit: (model: any) => void) => void) => {
      for (const view of views.values()) view.__alive = false;
      each(model => {
        const id = `_ec_${model.id}_${model.type}`;
        let view = model.requireNewView ? null : views.get(id);
        model.requireNewView = false;
        if (!view) {
          const View = viewClass(model);
          if (!View) return;
          view = new View();
          view.init(ecModel, api);
          this.dropView(views, id);
          views.set(id, view);
          this.zr.add(view.group);
        }
        model.__viewId = view.__id = id;
        view.__alive = true;
        view.__model = model;
        view.group.componentInfo = view.group.__ecComponentInfo = { mainType: model.mainType, index: model.componentIndex };
      });
      for (const [id, view] of Array.from(views)) if (!view.__alive) this.dropView(views, id);
    };
    sync(this.componentViews, model => componentViewOf(model.type), visit => ecModel.eachComponent((type: string, model: any) => { if (type !== 'series') visit(model); }));
    sync(this.chartViews, model => chartViewOf(model.subType), visit => ecModel.eachSeries(visit));
  }
  private dropView(views: Map<string, any>, id: string) {
    const view = views.get(id);
    if (!view) return;
    this.zr.remove(view.group);
    view.dispose(this.ecModel, this.api);
    views.delete(id);
  }

  private update(payload: any, params?: UpdateParams) {
    const { ecModel, api } = this;
    if (!ecModel) return;
    ecModel.setUpdatePayload(payload);
    ecModel.restoreData(payload);
    this.systems = [];
    for (const list of [boxCoordinateSystems, coordinateSystems]) {
      for (const System of list.values()) this.systems.push(...(System.create(ecModel, api) || []));
    }
    lifecycle('coordsys:aftercreate', ecModel, api);
    runStages(processors, ecModel, api, payload);
    for (const system of this.systems) system.update?.(ecModel, api);
    this.clearPalettes();
    runStages(visuals, ecModel, api, payload);
    this.zr.setBackgroundColor(ecModel.get('backgroundColor') || 'transparent');
    const dark = ecModel.get('darkMode');
    if (dark != null && dark !== 'auto') this.zr.setDarkMode(dark);
    this.render(payload, params);
    lifecycle('afterupdate', ecModel, api);
    this.releaseReplaced(ecModel);
  }
  /** Gives the memory of data that is no longer shown back to the core at once: the garbage collector does not feel how much it is. */
  private releaseReplaced(ecModel: any) {
    if (this.disposed) return;
    const now = new Set<SeriesData>(), kept = new Set<Column>();
    ecModel.eachRawSeries((series: any) => {
      for (const data of [series.getRawData(), series.getData()]) for (const part of data?.getLinkedDataAll() || []) now.add(part.data);
    });
    for (const data of now) for (const column of data.columns()) if (column.buf) kept.add(column);
    for (const data of this.held) if (!now.has(data)) data.release(kept);
    for (const data of now) data.releasePast(kept);
    this.held = now;
  }
  private clearPalettes() {
    this.ecModel.clearColorPalette();
    this.ecModel.eachSeries((series: any) => series.clearColorPalette());
  }
  private render(payload: any, params?: UpdateParams) {
    const { ecModel, api } = this;
    this.layerSeries();
    for (const view of Array.from(this.componentViews.values())) this.renderView(view, payload);
    for (const view of this.chartViews.values()) view.__alive = false;
    this.renderSeries(payload, params);
    for (const view of this.chartViews.values()) if (!view.__alive) view.remove(ecModel, api);
  }
  private renderView(view: any, payload: any) {
    const model = view.__model;
    if (!view.isRebuilt) resetStates(view);
    view.render(model, this.ecModel, this.api, payload);
    settle(model, view);
  }
  private renderSeries(payload: any, params?: UpdateParams, only?: Set<any>) {
    const { ecModel, api } = this;
    params = { ...params, updatedSeries: ecModel.getSeries() };
    lifecycle('series:beforeupdate', ecModel, api, params);
    ecModel.eachSeries((series: any) => {
      const view: any = this.chartViews.get(series.__viewId);
      if (!view) return;
      view.__alive = true;
      if (!only || only.has(series)) {
        if (!view.isRebuilt) resetStates(view);
        this.renderSeriesView(view, series, payload);
      }
      view.group.silent = !!series.get('silent');
      const blend = series.get('blendMode') || null;
      if (blend || view.blended) {
        view.blended = !!blend;
        view.eachRendered((el: any) => { if (!el.isGroup) el.style.blend = blend; });
      }
      updateSelection(series);
    });
    // Without frames, labels that count up show their last number from the start.
    if (this.ssr) this.zr.animation.showEnd();
    lifecycle('series:layoutlabels', ecModel, api, params);
    lifecycle('series:transition', ecModel, api, params);
    ecModel.eachSeries((series: any) => {
      const view = this.chartViews.get(series.__viewId);
      if (view) settle(series, view);
    });
    lifecycle('series:afterupdate', ecModel, api, params);
  }
  /** Views of extensions may draw long series in portions, and then only what has been added to them. */
  private portionOf(view: any, series: any): number {
    const step = Math.round(+series.getProgressive() || 0);
    return view.incrementalPrepareRender && view.incrementalRender && step && !series.preventIncremental?.() && series.getData().count() >= series.getProgressiveThreshold() ? step : 0;
  }
  private renderSeriesView(view: any, series: any, payload: any) {
    const { ecModel, api } = this, step = this.portionOf(view, series);
    view.__shownRows = 0;
    if (!step) { view.render(series, ecModel, api, payload); return; }
    view.incrementalPrepareRender(series, ecModel, api, payload);
    this.renderPortions(view, series, payload, step);
  }
  private renderPortions(view: any, series: any, payload: any, step: number) {
    const { ecModel, api } = this, data = series.getData(), total = data.count(), first = view.__shownRows;
    // The layout they see is that of the portion.
    const points = data.getLayout('points'), width = points?.length / (total - first);
    for (let start = first; start < total; start += step) {
      const end = Math.min(start + step, total);
      let at = start;
      if (points) data.setLayout('points', points[points.subarray ? 'subarray' : 'slice']((start - first) * width, (end - first) * width));
      view.incrementalRender({ start, end, count: end - start, next: () => at < end ? at++ : null }, series, ecModel, api, payload);
    }
    if (points) data.setLayout('points', points);
    view.__shownRows = total;
  }
  /** Whether rows added to a series can be shown without looking at the others again, as ECharts does it: then its axes do not follow. */
  private canContinue(series: any): boolean {
    const view: any = this.chartViews.get(series.__viewId);
    return !!view?.__shownRows && series.getData().isWhole && !!this.portionOf(view, series);
  }
  private continueSeries(series: any) {
    const { ecModel, api } = this, view: any = this.chartViews.get(series.__viewId);
    series.getData().follow(series.getRawData());
    continueStages(visuals, series, ecModel, api, view.__shownRows);
    this.renderPortions(view, series, null, this.portionOf(view, series));
  }
  /** Series that need a canvas of their own (such as moving trails) push what is above them up a layer. */
  private layerSeries() {
    const all: { model: any; zlevel: number; z: number; key: string }[] = [];
    this.ecModel.eachComponent((_type: string, model: any) => {
      all.push({ model, zlevel: model.get('zlevel') || 0, z: model.get('z') || 0, key: model.getZLevelKey?.() || '' });
    });
    if (!all.some(item => item.key)) return;
    all.sort((a, b) => a.zlevel - b.zlevel || a.z - b.z);
    let level: number = null, lastKey: string;
    for (const { model, zlevel, key } of all) {
      let next = level == null ? zlevel : Math.max(level, zlevel);
      if (key) { if (next === level && key !== lastKey) next++; lastKey = key; }
      else if (lastKey) { if (next === level) next++; lastKey = ''; }
      level = next;
      model.setZLevel(next);
    }
  }
  private applyChangedStates() {
    if (!this.statesChanged) return;
    this.statesChanged = false;
    this.zr.storage.traverse((el: any) => { if (!el.__leaving) applyStates(el); });
  }
  private touchStates() { this.statesChanged = true; this.zr.wakeUp(); }

  updateLabelLayout() { lifecycle('series:layoutlabels', this.ecModel, this.api, { updatedSeries: [] }); }

  // ---- actions

  dispatchAction(payload: any, opt?: any) {
    if (this.gone()) return;
    if (this.waiting) { this.waiting.push(() => this.dispatchAction(payload, opt)); return; }
    const { silent = !!opt && !isObject(opt), flush } = isObject(opt) ? opt as any : {} as any;
    if (!payload || !actions.has(payload.type) || !this.ecModel) return;
    if (this.busy) { this.pendingActions.push(payload); return; }
    this.doAction(payload, silent);
    if (flush && !this.disposed) this.flush();
    this.finishCycle(silent);
  }
  private doAction(payload: any, silent: boolean) {
    const { ecModel, api } = this, action = actions.get(payload.type);
    const [method, target] = (action.update || 'update').split(':').reverse();
    const batch: any[] = payload.batch ? payload.batch.map((item: any) => ({ ...defaults(extend({}, item), payload), batch: null })) : [payload];
    const hover = isHoverPayload(payload), select = isSelectPayload(payload);
    const events: any[] = [], results: any[] = [];
    this.start();
    try {
      if (hover) leaveAllBlur(api);
      let event: any;
      for (const item of batch) {
        const result = action.action(item, ecModel, api);
        if (action.refineEvent) results.push(result); else event = result;
        event = event || extend({}, item);
        event.type = action.nonRefinedEventType;
        events.push(event);
        if (hover) {
          const { queries, specified } = splitFinder(payload);
          this.updateDirectly(method, item, specified ? queries.keys().next().value : 'series');
          this.touchStates();
        }
        else if (select) { this.updateDirectly(method, item, 'series'); this.touchStates(); }
        else if (target != null) { const { main, sub } = splitType(target); this.updateDirectly(method, item, main, sub); }
      }
      if (method !== 'none' && !hover && !select && target == null) {
        if (this.pending) { this.prepare(); this.update(payload); this.pending = null; }
        else this.runUpdate(method, payload);
      }
    } finally { this.busy = false; }
    if (silent) return;
    const event = payload.batch ? { type: action.nonRefinedEventType, escapeConnect: payload.escapeConnect, batch: events } : events[0];
    let refined: any;
    if (action.refineEvent) {
      const { eventContent } = action.refineEvent(results, payload, ecModel, api);
      refined = { ...eventContent, type: action.refinedEventType, fromAction: payload.type, fromActionPayload: payload, escapeConnect: true };
    }
    this.messages.trigger(event.type, event);
    if (refined) this.messages.trigger(refined.type, refined);
  }
  private runUpdate(method: string, payload: any) {
    const { ecModel, api } = this;
    if (method === 'prepareAndUpdate') { this.prepare(); this.update(payload, { optionChanged: payload.newOption != null }); return; }
    if (method === 'update' || method === 'updateLayout') { this.update(payload); return; }
    ecModel.setUpdatePayload(payload);
    if (method === 'updateTransform') {
      ecModel.eachComponent((type: string, model: any) => {
        const view = type !== 'series' && this.componentViews.get(model.__viewId);
        if (view && view.__alive) view.updateTransform?.(model, ecModel, api, payload);
      });
      const redraw = new Set<any>();
      ecModel.eachSeries((series: any) => {
        const view = this.chartViews.get(series.__viewId);
        if (!view || (payload.type === 'geoRoam' && series.coordinateSystem?.type !== 'geo')) return;
        const result = view.updateTransform?.(series, ecModel, api, payload);
        if (!view.updateTransform || (result && result.update)) redraw.add(series);
      });
      if (redraw.size) {
        runStages(visuals, ecModel, api, payload);
        this.renderSeries(payload, {}, redraw);
      }
    }
    else if (method === 'updateVisual') {
      ecModel.eachSeries((series: any) => series.getData().clearAllVisual());
      this.clearPalettes();
      runStages(visuals, ecModel, api, payload, { layout: false });
      for (const view of this.componentViews.values()) if (view.__alive) view.updateVisual?.(view.__model, ecModel, api, payload);
      this.renderSeries(payload, {});
    }
    else {
      this.clearPalettes();
      runStages(visuals, ecModel, api, payload);
      this.render(payload, {});
    }
    lifecycle('afterupdate', ecModel, api);
  }
  /** Calls a method of just the views an action is about. */
  private updateDirectly(method: string, payload: any, mainType: string, subType?: string) {
    const { ecModel, api } = this;
    ecModel.setUpdatePayload(payload);
    const call = (view: any) => { if (view?.__alive) view[method]?.(view.__model, ecModel, api, payload); };
    if (!mainType) {
      for (const view of [...this.componentViews.values(), ...this.chartViews.values()]) call(view);
      return;
    }
    const condition = conditionFromPayload(payload, mainType, subType);
    const excluded = new Set(toArray(payload.excludeSeriesId).map((id: any) => idName(id)));
    const models: any[] = [];
    ecModel.eachComponent(condition, (model: any) => { if (!excluded.has(model.id)) models.push(model); });
    for (const model of models) {
      if (isHoverPayload(payload)) {
        const on = payload.type === 'highlight';
        if (model instanceof SeriesModel) {
          if (on && !payload.notBlur && !model.get(['emphasis', 'disabled'])) blurFromPayload(model, payload, api);
        }
        else {
          const { dispatchers, focusSelf } = componentDispatchers(model.mainType, model.componentIndex, payload.name, api);
          if (on && focusSelf && !payload.notBlur) blurComponent(model.mainType, model.componentIndex, api);
          for (const el of dispatchers || []) (on ? enterEmphasis : leaveEmphasis)(el);
        }
      }
      else if (isSelectPayload(payload) && model instanceof SeriesModel) { selectItems(model, payload); updateSelection(model); }
    }
    const views: Map<string, any> = mainType === 'series' ? this.chartViews : this.componentViews;
    for (const model of models) call(views.get(model.__viewId));
  }
  makeActionFromEvent(event: any) { return { ...event, type: eventActions.get(event.type) }; }

  // ---- events

  on(event: string, query: any, handler?: any, context?: any): this { return super.on(event.toLowerCase(), query, handler, context); }
  off(event?: string, handler?: Function): this { return super.off(event && event.toLowerCase(), handler); }
  one(event: string, query: any, handler?: any, context?: any): this { return super.one(event.toLowerCase(), query, handler, context); }

  private bindEvents() {
    const { zr } = this;
    zr.on('rendered', (params: any) => { this.painted = true; this.trigger('rendered', params); });
    zr.on('finished', () => {
      if (!this.painted || this.pending || this.pendingActions.length || this.statesChanged) return;
      this.painted = false;
      // Listeners to long series may only be added once the option is set.
      this.announced = !this.announced && this.isSilent('finished') && !this.ssr && !!this.ecModel?.getSeries().some(isSlow);
      if (this.announced) zr.announce(); else this.trigger('finished');
    });
    const hoverable = (el: any) => findUp(el, isHoverable);
    zr.on('mouseover', (e: any) => { const el = hoverable(e.target); if (el) { hoverStart(el, e, this.api); this.touchStates(); } });
    zr.on('mouseout', (e: any) => { const el = hoverable(e.target); if (el) { hoverEnd(el, e, this.api); this.touchStates(); } });
    zr.on('click', (e: any) => {
      const el = findUp(e.target, (one: any) => one.ec?.dataIndex != null, true);
      if (!el) return;
      const { dataIndex, dataType, seriesIndex } = ecData(el);
      this.dispatchAction({ type: el.selected ? 'unselect' : 'select', dataType, dataIndexInside: dataIndex, seriesIndex, isFromClick: true });
    });
    for (const name of MOUSE_EVENTS) {
      const publish = (e: any) => this.publishMouse(name, e);
      publish.callAtLast = true; // users hear about it after the parts of the chart did
      zr.on(name, publish);
    }
    for (const type of publicEvents) this.publish(type);
    this.messages.on('selectchanged', (params: any) => this.legacySelect(params));
  }
  private published = new Set<string>();
  /** Passes an event of an action on to listeners and connected charts. */
  private publish(type: string) {
    if (this.published.has(type)) return;
    this.published.add(type);
    this.messages.on(type, (event: any) => {
      this.trigger(type, event);
      this.repeatOnConnected(event);
    });
  }
  private publishMouse(name: string, e: any) {
    if (!this.ecModel) return;
    let params: any;
    const target = e.target;
    if (name === 'globalout') params = {};
    else {
      findUp(target, (el: any) => {
        const data = el.ec;
        if (!data) return false;
        if (data.dataIndex != null) {
          const model = data.dataModel || this.ecModel.getSeriesByIndex(data.seriesIndex);
          params = model?.getDataParams(data.dataIndex, data.dataType, el) || {};
          return true;
        }
        if (data.eventData) { params = { ...data.eventData }; return true; }
        return false;
      }, true);
    }
    if (!params) return;
    let { componentType, componentIndex } = params;
    if (/^mark(Line|Point|Area)$/.test(componentType)) { componentType = 'series'; componentIndex = params.seriesIndex; }
    const model: any = componentType && componentIndex != null && this.ecModel.getComponent(componentType, componentIndex);
    const view = model && (model.mainType === 'series' ? this.chartViews : this.componentViews as Map<string, any>).get(model.__viewId);
    params.event = e;
    params.type = name;
    this._eventProcessor.info = { target, event: params, model, view };
    this.trigger(name, params);
    this._eventProcessor.info = null;
  }
  /** The events of ECharts 4 for pies and maps. */
  private legacySelect(params: any) {
    const suffix = params.isFromClick ? 'selectchanged' : params.fromAction === 'select' ? 'selected' : params.fromAction === 'unselect' ? 'unselected' : null;
    if (!suffix) return;
    for (const type of ['map', 'pie']) {
      const name = type + suffix;
      if (this.isSilent(name)) continue;
      this.ecModel.eachComponent({ mainType: 'series', subType: type }, (series: any) => {
        if (!params.selected.some((item: any) => item.seriesIndex === series.seriesIndex)) return;
        const data = series.getData(), found = queryDataIndex(data, params.fromActionPayload), { selectedMap } = series.option;
        this.trigger(name, {
          type: name, seriesId: series.id, name: data.getName(isArray(found) ? found[0] : found),
          selected: isString(selectedMap) ? selectedMap : { ...selectedMap },
        });
      });
    }
  }
  private repeatOnConnected(event: any) {
    if (!connected.has(this.group) || this.connectStatus === 'pending' || event.escapeConnect || !eventActions.has(event.type)) return;
    const others = Array.from(instances.values()).filter(chart => chart !== this && chart.group === this.group);
    const action = this.makeActionFromEvent(event);
    for (const chart of others) chart.connectStatus = 'pending';
    for (const chart of others) if (chart.connectStatus !== 'updating') chart.dispatchAction(action);
    for (const chart of others) chart.connectStatus = '';
  }

  // ---- positions

  private convert(method: 'convertToPixel' | 'convertFromPixel' | 'convertToLayout', finder: any, value: any, opt?: any): any {
    if (this.gone() || !this.ecModel) return undefined;
    const found = parseFinder(this.ecModel, finder);
    for (const system of this.systems) {
      const result = system[method]?.(this.ecModel, found, value, opt);
      if (result != null) return result;
    }
    return undefined;
  }
  convertToPixel(finder: any, value: any, opt?: any) { return this.convert('convertToPixel', finder, value, opt); }
  convertFromPixel(finder: any, value: any, opt?: any) { return this.convert('convertFromPixel', finder, value, opt); }
  convertToLayout(finder: any, value: any, opt?: any) { return this.convert('convertToLayout', finder, value, opt); }
  containPixel(finder: any, point: number[]): boolean {
    if (this.gone() || !this.ecModel) return undefined;
    const found: any = parseFinder(this.ecModel, finder);
    for (const key of Object.keys(found)) {
      if (!key.endsWith('Models')) continue;
      for (const model of found[key]) {
        const system = model.coordinateSystem;
        if (system?.containPoint ? system.containPoint(point) : key === 'seriesModels' && this.chartViews.get(model.__viewId)?.containPoint?.(point, model)) return true;
      }
    }
    return false;
  }
  getVisual(finder: any, visual: string) {
    const found: any = parseFinder(this.ecModel, finder, { defaultMainType: 'series' }), data = found.seriesModel?.getData();
    if (!data) return undefined;
    const i = found.dataIndexInside ?? (found.dataIndex != null ? data.indexOfRawIndex(found.dataIndex) : null);
    if (i != null) return visual === 'color' ? data.getItemVisual(i, 'style')?.[data.getVisual('drawType')] : visual === 'opacity' ? data.getItemVisual(i, 'style')?.opacity : data.getItemVisual(i, visual);
    return visual === 'color' ? data.getVisual('style')?.[data.getVisual('drawType')] : visual === 'opacity' ? data.getVisual('style')?.opacity : data.getVisual(visual);
  }

  // ---- pictures

  getDevicePixelRatio(): number { return this.zr.painter.dpr || (typeof window !== 'undefined' && window.devicePixelRatio) || 1; }
  getWidth() { return this.zr.getWidth(); }
  getHeight() { return this.zr.getHeight(); }
  renderToCanvas(opts: any = {}) {
    this.applyChangedStates();
    return this.zr.painter.getRenderedCanvas({ backgroundColor: opts.backgroundColor || this.ecModel?.get('backgroundColor'), pixelRatio: opts.pixelRatio || this.getDevicePixelRatio() });
  }
  getRenderedCanvas(opts?: any) { return this.renderToCanvas(opts); }
  renderToSVGString(opts: any = {}): string {
    if (this.gone()) return undefined;
    const { painter } = this.zr;
    if (painter.type !== 'svg') throw new Error('renderToSVGString can only be used in the svg renderer.');
    this.onFrame();
    return painter.renderToString(opts);
  }
  getSvgDataURL(): string {
    for (const el of this.zr.storage.getDisplayList()) el.stopAnimation(null, true);
    return this.zr.painter.toDataURL();
  }
  getDataURL(opts: any = {}): string {
    if (this.gone()) return undefined;
    const hidden: any[] = [];
    for (const mainType of toArray(opts.excludeComponents)) {
      this.ecModel.eachComponent({ mainType }, (model: any) => {
        const group = this.componentViews.get(model.__viewId)?.group;
        if (group && !group.ignore) { hidden.push(group); group.ignore = true; }
      });
    }
    const url = this.zr.painter.getType() === 'svg' ? this.getSvgDataURL() : this.renderToCanvas(opts).toDataURL('image/' + (opts.type || 'png'));
    for (const group of hidden) group.ignore = false;
    return url;
  }
  getConnectedDataURL(opts: any = {}): string {
    if (this.gone()) return undefined;
    if (!connected.has(this.group)) return this.getDataURL(opts);
    const svg = opts.type === 'svg', dpr = opts.pixelRatio || this.getDevicePixelRatio();
    const parts = Array.from(instances.values()).filter(chart => chart.group === this.group).map(chart => {
      const { left, top, right, bottom } = chart.dom.getBoundingClientRect();
      return { left, top, right, bottom, content: svg ? chart.zr.painter.getSvgDom().innerHTML : chart.renderToCanvas({ ...opts }) };
    });
    const left = Math.min(...parts.map(p => p.left)), top = Math.min(...parts.map(p => p.top));
    const width = Math.max(...parts.map(p => p.right)) - left, height = Math.max(...parts.map(p => p.bottom)) - top;
    if (svg) {
      const back = opts.connectedBackgroundColor ? `<rect width="${width}" height="${height}" fill="${opts.connectedBackgroundColor}"/>` : '';
      const content = parts.map(p => `<g transform="translate(${p.left - left},${p.top - top})">${p.content}</g>`).join('');
      return 'data:image/svg+xml;charset=UTF-8,' + encodeURIComponent(
        `<svg xmlns="http://www.w3.org/2000/svg" xmlns:xlink="http://www.w3.org/1999/xlink" width="${width}" height="${height}">${back}${content}</svg>`);
    }
    const canvas = platform.createCanvas();
    canvas.width = width * dpr;
    canvas.height = height * dpr;
    const ctx = canvas.getContext('2d');
    if (opts.connectedBackgroundColor) { ctx.fillStyle = opts.connectedBackgroundColor; ctx.fillRect(0, 0, canvas.width, canvas.height); }
    for (const p of parts) ctx.drawImage(p.content, (p.left - left) * dpr, (p.top - top) * dpr);
    return canvas.toDataURL('image/' + (opts.type || 'png'));
  }

  // ---- loading

  showLoading(name?: any, config?: any) {
    if (this.gone()) return;
    if (isObject(name)) { config = name; name = ''; }
    const effect = loadings[name || 'default'];
    this.hideLoading();
    if (!effect) return;
    this.loading = effect(this.api, config);
    this.zr.add(this.loading);
  }
  hideLoading() {
    if (this.gone()) return;
    if (this.loading) this.zr.remove(this.loading);
    this.loading = null;
  }

  // ---- the rest

  getDom() { return this.dom; }
  getId() { return this.id; }
  getZr() { return this.zr; }
  /** Extensions expect every component to have a view, as in ECharts. */
  getViewOfComponentModel(model: any) { return this.componentViews.get(model.__viewId) || BLANK_VIEW; }
  getViewOfSeriesModel(model: any) { return this.chartViews.get(model.__viewId); }
  isSSR() { return this.ssr; }
  isDisposed() { return this.disposed; }
  private gone() {
    if (this.disposed) logError(`Instance ${this.id} has been disposed`);
    return this.disposed;
  }
  dispose() {
    if (this.gone()) return;
    this.disposed = true;
    if (this.dom?.setAttribute) this.dom.setAttribute(DOM_KEY, '');
    for (const view of [...this.componentViews.values(), ...this.chartViews.values()]) view.dispose(this.ecModel, this.api);
    this.zr.dispose();
    for (const data of this.held) data.release();
    this.held.clear();
    instances.delete(this.id);
    this.dom = this.ecModel = this.api = this.theme = this.pending = null;
    this.componentViews = new Map();
    this.chartViews = new Map();
    this.systems = [];
  }

  private createAPI() {
    const self = this, api: any = {};
    for (const name of API_METHODS) api[name] = (...args: any[]) => (self as any)[name](...args);
    const flag = (fn: (el: any, digit?: number) => void) => (el: any, digit?: number) => { fn(el, digit); self.touchStates(); };
    return Object.assign(api, {
      getCoordinateSystems: () => self.systems,
      getComponentByElement(el: any) {
        for (; el; el = el.parent) if (el.componentInfo) return self.ecModel.getComponent(el.componentInfo.mainType, el.componentInfo.index);
        return undefined;
      },
      enterEmphasis: flag(enterEmphasis), leaveEmphasis: flag(leaveEmphasis), enterBlur: flag(enterBlur), leaveBlur: flag(leaveBlur),
      enterSelect: flag(enterSelect), leaveSelect: flag(leaveSelect),
      getModel: () => self.ecModel,
      getViewOfComponentModel: (model: ComponentModel) => self.getViewOfComponentModel(model),
      getViewOfSeriesModel: (model: ComponentModel) => self.getViewOfSeriesModel(model),
      getECUpdateCycleVersion: () => self.cycle,
      usingTHL: () => false,
    });
  }
}

/** The nearest of an element and its hosts and parents that passes. */
/** Whether ECharts draws a series in portions, so that it is only finished some frames later. */
const PORTIONS = new Set(['scatter', 'lines', 'bar', 'candlestick', 'heatmap', 'parallel', 'custom']);
const isSlow = (series: any) => PORTIONS.has(series.subType) && +series.getProgressive() > 0 && series.getData().count() >= series.getProgressiveThreshold();

function findUp(el: any, test: (el: any) => boolean, first?: boolean): any {
  let found: any;
  for (; el; el = el.__hostTarget || el.parent) {
    if (!test(el)) continue;
    found = el;
    if (first) break;
  }
  return found;
}

/** Takes elements that a view updates in place out of their states while it does so. */
function resetStates(view: any) {
  view.eachRendered((el: any) => {
    if (el.__leaving) return;
    for (const part of [el, el.getTextContent(), el.getTextGuideLine()]) if (part?.stateTransition) part.stateTransition = null;
    if (el.hasState()) { el.stateBefore = el.currentStates; el.clearStates(true); }
    else el.stateBefore = null;
  });
}

// ---- built-in actions

const passThrough = () => {};
registerAction({ type: 'highlight', event: 'highlight', update: 'highlight' }, passThrough);
registerAction({ type: 'downplay', event: 'downplay', update: 'downplay' }, passThrough);
const selectEvent = (_results: any, payload: any, ecModel: any) => ({ eventContent: { selected: selectedIndices(ecModel), isFromClick: payload.isFromClick || false } });
for (const type of ['select', 'unselect', 'toggleSelect']) {
  registerAction({ type, event: 'selectchanged', update: type, refineEvent: selectEvent, publishNonRefinedEvent: true }, passThrough);
}
for (const seriesType of ['pie', 'map', 'funnel', 'sunburst', 'treemap', 'graph', 'sankey']) {
  for (const [name, type] of [['ToggleSelect', 'toggleSelect'], ['Select', 'select'], ['UnSelect', 'unselect']]) {
    if (actions.has(seriesType + name)) continue;
    registerAction(seriesType + name, (payload: any, ecModel: any, api: any) => {
      const seriesIndex: number[] = [];
      ecModel.eachComponent({ mainType: 'series', subType: seriesType, query: payload }, (series: any) => seriesIndex.push(series.seriesIndex));
      api.dispatchAction({ ...payload, type, seriesIndex });
    });
  }
}

registerLoading('default', (api: any, options: any = {}) => {
  const o = {
    text: 'loading', textColor: '#3c3c41', fontSize: 12, fontWeight: 'normal', fontStyle: 'normal', fontFamily: 'sans-serif',
    maskColor: 'rgba(255,255,255,0.8)', showSpinner: true, color: '#5070dd', spinnerRadius: 10, lineWidth: 5, zlevel: 0, ...options,
  };
  const { zlevel } = o, group: any = new Group();
  const mask = new Rect({ style: { fill: o.maskColor }, zlevel, z: 10000 });
  const text = new Text({ style: { text: o.text, fill: o.textColor, fontSize: o.fontSize, fontWeight: o.fontWeight, fontStyle: o.fontStyle, fontFamily: o.fontFamily }, zlevel, z: 10001 });
  const holder = new Rect({ style: { fill: 'none' }, textContent: text, textConfig: { position: 'right', distance: 10 }, zlevel, z: 10001 });
  group.add(mask);
  group.add(holder);
  let arc: any;
  if (o.showSpinner) {
    const top = -Math.PI / 2;
    arc = new Arc({ shape: { startAngle: top, endAngle: top + 0.1, r: o.spinnerRadius }, style: { stroke: o.color, lineCap: 'round', lineWidth: o.lineWidth }, zlevel, z: 10001 });
    arc.animateShape(true).when(1000, { endAngle: Math.PI * 3 / 2 }).start('circularInOut');
    arc.animateShape(true).when(1000, { startAngle: Math.PI * 3 / 2 }).delay(300).start('circularInOut');
    group.add(arc);
  }
  group.resize = () => {
    const width = text.getBoundingRect().width, r = o.showSpinner ? o.spinnerRadius : 0, spins = o.showSpinner && width;
    const cx = (api.getWidth() - r * 2 - (spins ? 10 : 0) - width) / 2 - (spins ? 0 : 5 + width / 2) + (o.showSpinner ? 0 : width / 2) + (width ? 0 : r);
    const cy = api.getHeight() / 2;
    arc?.setShape({ cx, cy });
    holder.setShape({ x: cx - r, y: cy - r, width: r * 2, height: r * 2 });
    mask.setShape({ x: 0, y: 0, width: api.getWidth(), height: api.getHeight() });
  };
  group.resize();
  return group;
});

// ---- instances

export function init(dom?: any, theme?: any, opts: any = {}): BChart {
  if (!opts.ssr) {
    if (!dom) throw new Error('Initialize failed: invalid dom.');
    const existing = getInstanceByDom(dom);
    if (existing) {
      logError('There is a chart instance already initialized on the dom.');
      return existing;
    }
  }
  const chart = new BChart(dom, theme, opts);
  instances.set(chart.id, chart);
  if (dom?.setAttribute) dom.setAttribute(DOM_KEY, chart.id);
  lifecycle('afterinit', chart);
  return chart;
}
export function getInstanceByDom(dom: any): BChart { return instances.get(dom?.getAttribute?.(DOM_KEY)); }
export const getInstanceById = (id: string): BChart => instances.get(id);
export function dispose(chart: any) {
  if (isString(chart)) chart = instances.get(chart);
  else if (!(chart instanceof BChart)) chart = getInstanceByDom(chart);
  if (chart instanceof BChart && !chart.isDisposed()) chart.dispose();
}
/** Links charts so that hovering, zooming and legend changes happen in all of them. */
export function connect(group: string | BChart[]): string {
  if (isArray(group)) {
    const charts = group;
    const found = charts.find(chart => chart.group != null)?.group || 'g_' + nextGroup++;
    for (const chart of charts) chart.group = found;
    group = found;
  }
  connected.add(group as string);
  return group as string;
}
export const disconnect = (group: string) => { connected.delete(group); };

