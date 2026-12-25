// The merged option of a chart and the component models made from it.

import { clone, each, hasOwn, isArray, isFunction, isObject, isString, isTypedArray, merge, mixin, notProtoKey, toArray, type Dict } from '../util/util.ts';
import {
  affectedTypes, determineSubType, getClass, hasClass, withInternalOptions, type ComponentModel,
} from './component.ts';
import { backwardCompat } from './compat.ts';
import { DATA_KEYS, SeriesModel } from './series.ts';
import { Model, PaletteMixin } from './model.ts';
import { idName, isInternalId, mapToExisting } from './refer.ts';
import { modifyHSL } from '../util/color.ts';

const THEME_COLORS = ['#5070dd', '#b6d634', '#505372', '#ff994d', '#0ca8df', '#ffd10a', '#fb628b', '#785db0', '#3fbe95'];
const DECAL_COLOR = 'rgba(0, 0, 0, 0.2)';
const isWindows = typeof navigator !== 'undefined' && /^Win/.test(navigator.platform || '');
const GLOBAL_DEFAULTS = {
  darkMode: 'auto',
  colorBy: 'series',
  color: THEME_COLORS,
  gradientColor: [modifyHSL(THEME_COLORS[0], null, null, 0.9), THEME_COLORS[0]],
  aria: {
    decal: {
      decals: [
        { color: DECAL_COLOR, dashArrayX: [1, 0], dashArrayY: [2, 5], symbolSize: 1, rotation: Math.PI / 6 },
        { color: DECAL_COLOR, symbol: 'circle', dashArrayX: [[8, 8], [0, 8, 8, 0]], dashArrayY: [6, 0], symbolSize: 0.8 },
        { color: DECAL_COLOR, dashArrayX: [1, 0], dashArrayY: [4, 3], rotation: -Math.PI / 4 },
        { color: DECAL_COLOR, dashArrayX: [[6, 6], [0, 6, 6, 0]], dashArrayY: [6, 0] },
        { color: DECAL_COLOR, dashArrayX: [[1, 0], [1, 6]], dashArrayY: [1, 0, 6, 0], rotation: Math.PI / 4 },
        { color: DECAL_COLOR, symbol: 'triangle', dashArrayX: [[9, 9], [0, 9, 9, 0]], dashArrayY: [7, 2], symbolSize: 0.75 },
      ],
    },
  },
  textStyle: { fontFamily: isWindows ? 'Microsoft YaHei' : 'sans-serif', fontSize: 12, fontStyle: 'normal', fontWeight: 'normal' },
  blendMode: null as any,
  stateAnimation: { duration: 300, easing: 'cubicOut' },
  animation: 'auto',
  animationDuration: 1000,
  animationDurationUpdate: 500,
  animationEasing: 'cubicInOut',
  animationEasingUpdate: 'cubicInOut',
  animationThreshold: 2000,
  progressiveThreshold: 3000,
  progressive: 400,
  hoverLayerThreshold: 3000,
  useUTC: false,
};

/** Types whose change can alter how the data of every series is read. */
const DATA_CONTEXT = new Set([
  'dataset', 'grid', 'xAxis', 'yAxis', 'polar', 'angleAxis', 'radiusAxis', 'singleAxis', 'geo', 'calendar', 'matrix', 'parallel', 'parallelAxis', 'radar',
]);
const INNER_KEY = '\0_ec_inner';

export type Preprocessor = (option: any, isNew: boolean) => void;

// ---- user options

/** Copies an option so that the user's objects are never changed. Data arrays are only copied one level deep. */
export function copyOption(option: any): any {
  if (!isObject(option)) return option;
  const out: Dict = {};
  for (const key of Object.keys(option).filter(notProtoKey)) {
    const value = option[key];
    if (key === 'series' || key === 'dataset') out[key] = isArray(value) ? value.map(copyWithData) : copyWithData(value);
    else if (key === 'options') out[key] = isArray(value) ? value.map(copyOption) : value;
    else if (key === 'baseOption') out[key] = copyOption(value);
    else if (key === 'media') out[key] = isArray(value) ? value.map(unit => isObject(unit) ? { ...unit, query: clone(unit.query), option: copyOption(unit.option) } : unit) : value;
    else out[key] = clone(value);
  }
  return out;
}
function copyWithData(option: any): any {
  if (!isObject(option)) return option;
  const out: Dict = {};
  for (const key of Object.keys(option).filter(notProtoKey)) {
    const value = option[key];
    out[key] = DATA_KEYS.has(key) && (isArray(value) || isTypedArray(value) || key === 'source') ? (isArray(value) ? value.slice() : value) : clone(value);
  }
  return out;
}

interface Parsed { base: any; timeline: any[]; media: any[]; mediaDefault: any }

/** Holds the options as given, with their timeline steps and media variants. */
class OptionStore {
  private fresh: any;
  private backup: Parsed;
  private appliedMedia = '';
  constructor(private api: { getWidth(): number; getHeight(): number }) {}

  setOption(raw: any, preprocessors: Preprocessor[]) {
    const option = copyOption(raw), parsed = this.parse(option, preprocessors, !this.backup);
    this.fresh = parsed.base;
    if (!this.backup) this.backup = parsed;
    else {
      if (parsed.timeline.length) this.backup.timeline = parsed.timeline;
      if (parsed.media.length) this.backup.media = parsed.media;
      if (parsed.mediaDefault) this.backup.mediaDefault = parsed.mediaDefault;
    }
  }
  private parse(raw: any, preprocessors: Preprocessor[], isNew: boolean): Parsed {
    const { timeline, options, media } = raw;
    let base = raw.baseOption;
    if (base) {
      if (!base.timeline) base.timeline = timeline;
    } else {
      if (options || timeline || media) raw.options = raw.media = null;
      base = raw;
    }
    const units: any[] = isArray(media) ? media.filter((unit: any) => unit?.option) : [];
    const prepare = (option: any) => preprocessors.forEach(run => run(option, isNew));
    prepare(base);
    each(options, prepare);
    units.forEach(unit => prepare(unit.option));
    return { base, timeline: options || [], media: units.filter(unit => unit.query), mediaDefault: units.find(unit => !unit.query) };
  }
  mount(recreate: boolean): any {
    this.appliedMedia = '';
    return copyOption(recreate ? this.backup.base : this.fresh);
  }
  timelineOption(ecModel: GlobalModel): any {
    const steps = this.backup.timeline, model = steps.length && ecModel.getComponent('timeline');
    return model ? copyOption(steps[(model as any).getCurrentIndex()]) : null;
  }
  mediaOptions(): any[] {
    const { media, mediaDefault } = this.backup;
    if (!media.length && !mediaDefault) return [];
    const width = this.api.getWidth(), height = this.api.getHeight();
    let hits = media.filter(unit => matchesMedia(unit.query, width, height));
    if (!hits.length && mediaDefault) hits = [mediaDefault];
    const key = hits.map(unit => unit === mediaDefault ? -1 : media.indexOf(unit)).join();
    if (key === this.appliedMedia) return [];
    this.appliedMedia = key;
    return hits.map(unit => copyOption(unit.option));
  }
}

function matchesMedia(query: any, width: number, height: number): boolean {
  const real: Dict<number> = { width, height, aspectratio: width / height };
  return Object.keys(query || {}).every(key => {
    const match = /^(min|max)?(.+)$/.exec(key), value = match && real[match[2].toLowerCase()];
    if (value === undefined) return true;
    return match[1] === 'min' ? value >= query[key] : match[1] === 'max' ? value <= query[key] : value === query[key];
  });
}

// ---- the model

export class GlobalModel extends Model {
  private components = new Map<string, ComponentModel[]>();
  private visible: number[];
  private visibleSet: Set<number>;
  private theme: Model;
  private store: OptionStore;
  private encodeRecords: Dict<{ category: number; value: number }> = {};
  private payload: any;
  /** True while an update must read the data of all series again. */
  reloadSeries = false;
  ssr = false;
  noAnimation = false;

  declare getColorFromPalette: (name: string, scope?: any, count?: number) => any;
  declare clearColorPalette: () => void;

  constructor(theme: any, private locale: Model, api: any) {
    super(null);
    this.ecModel = null;
    this.theme = new Model(theme || {});
    this.store = new OptionStore(api);
  }

  setOption(option: any, opts: { replaceMerge?: string | string[] }, preprocessors: Preprocessor[]) {
    this.store.setOption(option, preprocessors);
    this.reset(null, opts);
  }
  /** Applies the base option again (`recreate`), or the current timeline step or media variant. */
  resetOption(type: 'recreate' | 'timeline' | 'media', opts?: any): boolean { return this.reset(type, opts); }

  private reset(type: string, opts: any): boolean {
    const replace = new Set<string>(toArray(opts?.replaceMerge));
    let changed = false;
    if (!type || type === 'recreate') {
      const base = this.store.mount(type === 'recreate');
      if (!this.option || type === 'recreate') this.start(base);
      else {
        this.restoreData();
        this.merge(base, replace);
      }
      changed = true;
    } else this.restoreData();
    if (type !== 'media') {
      const step = this.store.timelineOption(this);
      if (step) {
        changed = true;
        this.merge(step, replace);
      }
    }
    if (type !== 'timeline') {
      for (const option of this.store.mediaOptions()) {
        changed = true;
        this.merge(option, replace);
      }
    }
    return changed;
  }

  private start(base: any) {
    this.option = { [INNER_KEY]: 1 };
    this.components = new Map([['series', []]]);
    if (isObject(base.aria) && base.aria.enabled == null) base.aria.enabled = true;
    const theme = this.theme.option as any, ownColors = base.color && !base.colorLayer;
    each(theme, (value, name) => {
      if ((name === 'colorLayer' && ownColors) || (name === 'color' && base.color) || hasClass(name)) return;
      if (isObject(value)) base[name] = hasOwn(base, name) && base[name] ? merge(base[name], value, false) : clone(value);
      else if (base[name] == null) base[name] = value;
    });
    merge(base, GLOBAL_DEFAULTS, false);
    this.merge(base, new Set());
  }

  mergeOption(option: any) { this.merge(option, new Set()); }

  private merge(newOption: any, replace: Set<string>) {
    const { option, components } = this as any;
    const touched = new Set<string>();
    this.encodeRecords = {};
    each(newOption, (value, key) => {
      if (value == null) return;
      if (hasClass(key)) touched.add(key);
      else option[key] = hasOwn(option, key) && option[key] != null ? merge(option[key], value, true) : clone(value);
    });
    replace.forEach(type => { if (hasClass(type)) touched.add(type); });

    const first = !components.get('series')?.length;
    this.reloadSeries = first || replace.has('series') || Array.from(touched).some(type => DATA_CONTEXT.has(type)) || this.needsReload(newOption.series);

    for (const type of affectedTypes(touched)) this.visit(type, newOption[type], replace.has(type));
    this.reloadSeries = false;
    if (!this.visible) this.indexSeries();
  }

  /** New data in one series can shift categories or default columns of the others. */
  private needsReload(series: any): boolean {
    const list = toArray(series);
    const changesData = list.some(item => item && Object.keys(item).some(key => DATA_KEYS.has(key)));
    if (!changesData) return false;
    if (this.components.get('dataset')?.length) return true;
    for (const type of ['xAxis', 'yAxis', 'angleAxis', 'radiusAxis', 'singleAxis', 'parallelAxis']) {
      for (const axis of this.components.get(type) || []) if ((axis as any)?.getOrdinalMeta?.()?.collecting) return true;
    }
    return false;
  }

  private visit(mainType: string, newOptions: any, replace: boolean) {
    const list = withInternalOptions(this, mainType, newOptions);
    const existing = this.components.get(mainType);
    const mapping = mapToExisting(existing, list, !existing ? 'replaceAll' : replace ? 'replaceMerge' : 'normalMerge');
    const models: ComponentModel[] = [], options: any[] = [];
    (this.option as any)[mainType] = options;
    this.components.set(mainType, models);
    let hasTooltip = false;
    mapping.forEach((item, index) => {
      let model: any = item.existing;
      const option = item.newOption;
      if (!option) {
        if (model) {
          model.mergeOption({}, this);
          model.optionUpdated({}, false);
        }
      } else {
        item.keyInfo.mainType = mainType;
        item.keyInfo.subType = option.type || model?.subType || determineSubType(mainType, option);
        const Class = getClass(mainType, item.keyInfo.subType, mainType !== 'series');
        if (!Class) {
          if (item.keyInfo.subType) console.error(`[bchart] Unknown series type "${item.keyInfo.subType}".`);
          models[index] = options[index] = undefined;
          return;
        }
        if (mainType === 'tooltip') {
          if (hasTooltip) return;
          hasTooltip = true;
        }
        if (model && model.constructor === Class) {
          model.name = item.keyInfo.name;
          model.mergeOption(option, this);
          model.optionUpdated(option, false);
        } else {
          const { id, name, subType } = item.keyInfo;
          const info = { componentIndex: index, id, name, mainType, subType: subType || '' };
          model = new Class(option, this, this);
          Object.assign(model, info);
          if (item.brandNew) model.requireNewView = true;
          model.init(option, this, this);
          model.optionUpdated(null, true);
        }
      }
      models[index] = model || undefined;
      options[index] = model ? model.option : undefined;
    });
    if (mainType === 'series') this.indexSeries();
  }

  getOption(): any {
    const out = clone(this.option) as any;
    each(out, (value, key) => {
      if (!hasClass(key)) return;
      const list = toArray(value);
      let length = list.length, met = false;
      for (let i = list.length - 1; i >= 0; i--) {
        if (list[i] && !isInternalId(list[i])) met = true;
        else {
          list[i] = null;
          if (!met) length--;
        }
      }
      list.length = length;
      out[key] = list;
    });
    delete out[INNER_KEY];
    return out;
  }

  setTheme(theme: any) {
    this.theme = new Model(theme);
    this.reset('recreate', null);
  }
  getTheme() { return this.theme; }
  getLocaleModel() { return this.locale; }
  setUpdatePayload(payload: any) { this.payload = payload; }
  getUpdatePayload() { return this.payload; }

  /** Columns already taken by earlier series of a dataset, for the default encoding. */
  encodeRecord(key: string) { return this.encodeRecords[key] || (this.encodeRecords[key] = { category: -1, value: 0 }); }

  // ---- components
  getComponent(mainType: string, index?: number): ComponentModel {
    const list = this.components.get(mainType);
    if (!list) return undefined;
    return list[index || 0] || (index == null ? list.find(Boolean) : undefined);
  }
  queryComponents(condition: { mainType: string; subType?: string; index?: any; id?: any; name?: any }): any[] {
    const { mainType, index, id, name } = condition;
    const all = (this.components.get(mainType) || []) as any[];
    const by = (attr: 'id' | 'name', value: any) => {
      const wanted = new Set(toArray(value).map(v => idName(v)).filter(v => v != null));
      return all.filter(model => model && wanted.has(model[attr]));
    };
    const found = index != null ? toArray(index).map(i => all[i]).filter(Boolean) : id != null ? by('id', id) : name != null ? by('name', name) : all.filter(Boolean);
    return 'subType' in condition ? found.filter(model => model.subType === condition.subType) : found;
  }
  findComponents(condition: { mainType: string; subType?: string; query?: any; filter?: (model: any) => boolean }): any[] {
    const { mainType, query, filter } = condition;
    const index = query?.[`${mainType}Index`], id = query?.[`${mainType}Id`], name = query?.[`${mainType}Name`];
    const wanted: any = { mainType, index, id, name };
    if ('subType' in condition) wanted.subType = condition.subType;
    const found = this.queryComponents(wanted);
    return filter ? found.filter(filter) : found;
  }
  eachComponent(mainType: any, callback?: any, context?: any) {
    if (isFunction(mainType)) {
      this.components.forEach((list, type) => list.forEach(model => { if (model) (mainType as any).call(callback, type, model, model.componentIndex); }));
      return;
    }
    const list = isString(mainType) ? (this.components.get(mainType) || []).slice() : isObject(mainType) ? this.findComponents(mainType) : [];
    list.forEach((model: any) => { if (model) callback.call(context, model, model.componentIndex); });
  }

  // ---- series
  private indexSeries() {
    this.visible = (this.components.get('series') || []).filter(Boolean).map(series => series.componentIndex);
    this.visibleSet = new Set(this.visible);
  }
  getSeries(): any[] { return (this.components.get('series') || []).filter(Boolean); }
  getSeriesByIndex(index: number): any { return this.components.get('series')?.[index]; }
  getSeriesByName(name: string): any[] { return this.getSeries().filter(series => series.name === idName(name)); }
  getSeriesByType(subType: string): any[] { return this.getSeries().filter(series => series.subType === subType); }
  getSeriesCount(): number { return this.getSeries().length; }
  eachSeries(callback: (series: any, index: number) => void, context?: any) {
    for (const index of this.visible || []) callback.call(context, this.getSeriesByIndex(index), index);
  }
  eachRawSeries(callback: (series: any, index: number) => void, context?: any) { for (const series of this.getSeries()) callback.call(context, series, series.componentIndex); }
  eachSeriesByType(subType: string, callback: (series: any, index: number) => void, context?: any) {
    this.eachSeries((series, index) => { if (series.subType === subType) callback.call(context, series, index); });
  }
  eachRawSeriesByType(subType: string, callback: (series: any, index: number) => void, context?: any) {
    for (const series of this.getSeriesByType(subType)) callback.call(context, series, series.componentIndex);
  }
  isSeriesFiltered(series: any): boolean { return !this.visibleSet.has(series.componentIndex); }
  getCurrentSeriesIndices(): number[] { return (this.visible || []).slice(); }
  filterSeries(keep: (series: any, index: number) => boolean, context?: any) {
    this.visible = this.visible.filter(index => keep.call(context, this.getSeriesByIndex(index), index));
    this.visibleSet = new Set(this.visible);
  }

  /** Undoes filtering and calculations of the last update. */
  restoreData(payload?: any) {
    this.indexSeries();
    this.components.forEach((list, type) => list.forEach((model: any) => {
      if (!model) return;
      if (type === 'series' && payload && ((payload.seriesIndex != null && model.componentIndex !== payload.seriesIndex)
        || (payload.seriesId != null && model.id !== payload.seriesId) || (payload.seriesName != null && model.name !== payload.seriesName))) return;
      model.restoreData();
    }));
  }

  isAnimationEnabled(): boolean { return this.noAnimation ? false : !!this.option?.animation; }
}
mixin(GlobalModel, PaletteMixin);

export { SeriesModel, backwardCompat };
