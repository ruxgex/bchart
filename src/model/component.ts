// Component models and the registry of component and series types.

import { clone, merge, toArray, type Dict } from '../util/util.ts';
import { fetchLayoutMode, getBoxLayoutParams, getLayoutParams, mergeLayoutParam } from '../util/layout.ts';
import { AXIS, AXIS_OVERRIDES, DEFAULTS } from './defaults.ts';
import { Model } from './model.ts';
import { queryReferring, SINGLE, type ReferOptions } from './refer.ts';

let nextUid = 1;
export const getUID = (type: string) => `${type || ''}_${nextUid++}`;

/**
 * Main types in the order their options are applied: a type may read the ones before it. It is also the order in which
 * components of the same height are painted, so it is that of ECharts.
 */
const ORDER = [
  'dataset', 'timeline', 'title', 'toolbox', 'graphic', 'matrix', 'calendar', 'singleAxis', 'radiusAxis', 'angleAxis', 'polar', 'axisPointer', 'tooltip',
  'parallelAxis', 'parallel', 'geo', 'radar', 'yAxis', 'xAxis', 'grid', 'series', 'thumbnail', 'visualMap', 'legend', 'markArea', 'markLine', 'markPoint',
  'brush', 'dataZoom',
];

type ModelClass = { new (option: any, parentModel?: any, ecModel?: any): any; type?: string; [key: string]: any };
interface Entry { single?: ModelClass; subs: Map<string, ModelClass>; defaulter?: (option: any) => string }
const registry = new Map<string, Entry>();
const entry = (main: string) => {
  let found = registry.get(main);
  if (!found) registry.set(main, found = { subs: new Map() });
  return found;
};

export const splitType = (type: string) => {
  const [main = '', sub = ''] = (type || '').split('.');
  return { main, sub };
};

export function registerModel(clazz: ModelClass): ModelClass {
  const type: string = clazz.type || clazz.prototype.type;
  if (!type) return clazz;
  clazz.prototype.type = type;
  const { main, sub } = splitType(type);
  clazz.prototype.mainType = main;
  if (sub) entry(main).subs.set(sub, clazz);
  else entry(main).single = clazz;
  return clazz;
}
export const registerSubTypeDefaulter = (main: string, defaulter: (option: any) => string) => { entry(splitType(main).main).defaulter = defaulter; };
export const hasClass = (type: string): boolean => {
  const found = registry.get(splitType(type).main);
  return !!found && !!(found.single || found.subs.size);
};
export function getClass(main: string, sub?: string, strict?: boolean): ModelClass {
  const found = registry.get(main);
  const clazz = found && (found.subs.size ? found.subs.get(sub) : found.single);
  if (!clazz && strict) throw new Error(sub ? `Component ${main}.${sub} is unknown.` : `${main}.type should be specified.`);
  return clazz;
}
export const determineSubType = (main: string, option: any): string => option.type || (registry.get(main)?.subs.size ? registry.get(main).defaulter?.(option) : undefined);
export const getClassesByMainType = (type: string): ModelClass[] => {
  const found = registry.get(splitType(type).main);
  return !found ? [] : found.subs.size ? Array.from(found.subs.values()) : [found.single];
};
export const getAllClassMainTypes = () => Array.from(registry.keys());

/** What a type builds on; everything reads datasets. */
function dependenciesOf(type: string): string[] {
  const found = new Set<string>(type === 'dataset' ? [] : ['dataset']);
  for (const one of getClassesByMainType(type)) for (const name of one.dependencies || one.prototype.dependencies || []) found.add(splitType(name).main);
  found.delete(type);
  return Array.from(found);
}
/** The types that changed and all that build on them, each after the ones it builds on. */
export function affectedTypes(changed: Set<string>): string[] {
  const rank = (type: string) => { const at = ORDER.indexOf(type); return at < 0 ? ORDER.length : at; };
  const out: string[] = [], seen = new Set<string>(), affected = new Set(changed);
  const visit = (type: string) => {
    if (seen.has(type) || !registry.has(type)) return;
    seen.add(type);
    const base = dependenciesOf(type);
    base.forEach(visit);
    if (!affected.has(type) && !base.some(name => affected.has(name))) return;
    affected.add(type);
    out.push(type);
  };
  getAllClassMainTypes().sort((a, b) => rank(a) - rank(b)).forEach(visit);
  return out;
}

const builtDefaults: Dict = {};
/** Default options of a built-in type; axes are put together from their shared parts. */
export function defaultsOf(type: string): any {
  if (type in builtDefaults) return builtDefaults[type];
  const { main, sub } = splitType(type);
  let option = DEFAULTS[type];
  if (!option && AXIS[sub] && /Axis$/.test(main)) {
    const own = AXIS_OVERRIDES[main] || {};
    option = merge(merge(clone(own[sub] || {}), own.all || {}), AXIS[sub]);
  }
  return builtDefaults[type] = option || {};
}

export class ComponentModel<Opt = any> extends Model<Opt> {
  declare type: string;
  declare mainType: string;
  subType = '';
  id = '';
  name = '';
  componentIndex = 0;
  readonly uid: string;
  coordinateSystem: any;
  /** The calendar or matrix whose cell this component is laid out in. */
  boxCoordinateSystem: any;
  /** Set when an update replaced the component, so its view starts afresh. */
  requireNewView: boolean;
  preventAutoZ: boolean;
  static type: string;
  static layoutMode: any;
  static defaultOption: any;

  constructor(option?: any, parentModel?: Model, ecModel?: any) {
    super(option, parentModel, ecModel);
    this.uid = getUID('ec_cpt_model');
  }

  init(option: any, _parentModel?: Model, ecModel?: any) { this.mergeDefaultAndTheme(option, ecModel); }

  mergeDefaultAndTheme(option: any, ecModel: any) {
    const layoutMode = fetchLayoutMode(this);
    const position = layoutMode ? getLayoutParams(option) : {};
    merge(option, ecModel.getTheme().get(this.mainType));
    merge(option, this.getDefaultOption());
    if (layoutMode) mergeLayoutParam(option, position, layoutMode);
  }
  mergeOption(option: any, _ecModel?: any) {
    merge(this.option, option, true);
    const layoutMode = fetchLayoutMode(this);
    if (layoutMode) mergeLayoutParam(this.option, option, layoutMode);
  }
  optionUpdated(_newOption: any, _isInit: boolean) {}

  getDefaultOption(): any {
    const list: any[] = [];
    let clazz: any = this.constructor;
    if (!clazz.isExtended) return clazz.defaultOption || defaultsOf(this.type);
    // Classes made with `extend` keep their defaults on the prototype, one part per level.
    if (Object.prototype.hasOwnProperty.call(clazz, 'mergedDefaults')) return clazz.mergedDefaults;
    for (let c = clazz; c; c = c.superClass) {
      const own = Object.prototype.hasOwnProperty.call(c.prototype, 'defaultOption') ? c.prototype.defaultOption : c.isExtended ? null : c.defaultOption;
      if (own) list.unshift(own);
    }
    return clazz.mergedDefaults = list.reduce((all, own) => merge(all, own, true), {});
  }

  getReferringComponents(mainType: string, options: ReferOptions = SINGLE) {
    return queryReferring(this.ecModel, mainType, { index: this.get(`${mainType}Index`, true), id: this.get(`${mainType}Id`, true) }, options);
  }
  getBoxLayoutParams() { return getBoxLayoutParams(this); }
  getZLevelKey() { return ''; }
  setZLevel(zlevel: number) { (this.option as any).zlevel = zlevel; }

  static registerClass = registerModel;
  static registerSubTypeDefaulter = registerSubTypeDefaulter;
  static hasClass = hasClass;
  static getClass = getClass;
  static getClassesByMainType = getClassesByMainType;
  static getAllClassMainTypes = getAllClassMainTypes;
  static determineSubType = determineSubType;
}

/** Components some features add behind the scenes, such as the zoom of the toolbox. */
const internalCreators = new Map<string, (ecModel: any) => any[]>();
export const registerInternalOptions = (mainType: string, creator: (ecModel: any) => any[]) => { internalCreators.set(mainType, creator); };
export const withInternalOptions = (ecModel: any, mainType: string, options: any): any[] => toArray(options).concat(internalCreators.get(mainType)?.(ecModel) || []);

export interface BoxOptions { type: string; ignoreSize?: boolean | boolean[] }
