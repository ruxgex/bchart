// A view onto an option object that falls back to a parent model for missing values.

import { clone, merge } from '../util/util.ts';
import { makeFont, Text } from '../render/text.ts';

/** `[style key, option key]` pairs shared by every model that carries a paint style. */
type StyleMap = readonly (readonly [string, string?])[];

export const ITEM_STYLE_MAP: StyleMap = [
  ['fill', 'color'], ['stroke', 'borderColor'], ['lineWidth', 'borderWidth'], ['opacity'],
  ['shadowBlur'], ['shadowOffsetX'], ['shadowOffsetY'], ['shadowColor'],
  ['lineDash', 'borderType'], ['lineDashOffset', 'borderDashOffset'], ['lineCap', 'borderCap'],
  ['lineJoin', 'borderJoin'], ['miterLimit', 'borderMiterLimit'],
];
export const LINE_STYLE_MAP: StyleMap = [
  ['lineWidth', 'width'], ['stroke', 'color'], ['opacity'],
  ['shadowBlur'], ['shadowOffsetX'], ['shadowOffsetY'], ['shadowColor'],
  ['lineDash', 'type'], ['lineDashOffset', 'dashOffset'], ['lineCap', 'cap'], ['lineJoin', 'join'], ['miterLimit'],
];
export const AREA_STYLE_MAP: StyleMap = [
  ['fill', 'color'], ['shadowBlur'], ['shadowOffsetX'], ['shadowOffsetY'], ['opacity'], ['shadowColor'],
];

export function makeStyleMapper(properties: StyleMap, ignoreParent = false) {
  return (model: Model, excludes?: readonly string[], includes?: readonly string[]) => {
    const style: any = {};
    for (const [target, source = target] of properties) {
      if (excludes?.includes(source) || (includes && !includes.includes(source))) continue;
      const value = model.getShallow(source, ignoreParent);
      if (value != null) style[target] = value;
    }
    return style;
  };
}
const itemStyle = makeStyleMapper(ITEM_STYLE_MAP);
const lineStyle = makeStyleMapper(LINE_STYLE_MAP);
const areaStyle = makeStyleMapper(AREA_STYLE_MAP);

const TEXT_RECT_KEYS = ['fontStyle', 'fontWeight', 'fontSize', 'fontFamily', 'padding', 'lineHeight', 'rich', 'width', 'height', 'overflow'];

export class Model<Opt = any> {
  option: Opt;
  parentModel: Model;
  ecModel: any;
  static superClass: any;

  constructor(option?: Opt, parentModel?: Model, ecModel?: any) {
    this.option = option;
    this.parentModel = parentModel;
    this.ecModel = ecModel;
  }

  init(_option: Opt, _parentModel?: Model, _ecModel?: any, ..._rest: any[]) {}
  mergeOption(option: any, _ecModel?: any) { merge(this.option, option, true); }

  get(path?: string | readonly string[], ignoreParent?: boolean): any {
    if (path == null) return this.option;
    if (typeof path === 'string') {
      if (path.indexOf('.') < 0) {
        const option: any = this.option;
        const value = option == null || typeof option !== 'object' ? undefined : option[path];
        if (value != null || ignoreParent || !this.parentModel) return value;
      }
      path = this.parsePath(path);
    }
    return this._lookup(path, ignoreParent ? null : this.parentModel);
  }

  getShallow(key: string, ignoreParent?: boolean): any {
    const option: any = this.option;
    const value = option == null ? option : option[key];
    return value == null && !ignoreParent && this.parentModel ? this.parentModel.getShallow(key) : value;
  }

  getModel(path?: string | readonly string[], parentModel?: Model): Model {
    const keys = path == null ? null : this.parsePath(path);
    const value = keys ? this._lookup(keys) : this.option;
    return new Model(value, parentModel || (this.parentModel && this.parentModel.getModel(this.resolveParentPath(keys))), this.ecModel);
  }

  isEmpty() { return this.option == null; }
  restoreData() {}
  clone(): Model { return new (this.constructor as any)(clone(this.option)); }
  parsePath(path: string | readonly string[]): readonly string[] { return typeof path === 'string' ? path.split('.') : path; }
  /** Lets a model look a path up under another name in its parent (levels, visual periods). */
  resolveParentPath(path: readonly string[]): readonly string[] { return path; }

  isAnimationEnabled(): boolean {
    const option: any = this.option;
    if (option?.animation != null) return !!option.animation;
    return this.parentModel ? this.parentModel.isAnimationEnabled() : undefined;
  }

  _lookup(path: readonly string[], parentModel?: Model): any {
    let value: any = this.option;
    if (!path) return value;
    for (const key of path) {
      if (!key) continue;
      value = value && typeof value === 'object' ? value[key] : null;
      if (value == null) break;
    }
    return value == null && parentModel ? parentModel._lookup(this.resolveParentPath(path), parentModel.parentModel) : value;
  }

  getItemStyle(excludes?: readonly string[], includes?: readonly string[]): any { return itemStyle(this, excludes, includes); }
  getLineStyle(excludes?: readonly string[]): any { return lineStyle(this, excludes); }
  getAreaStyle(excludes?: readonly string[], includes?: readonly string[]): any { return areaStyle(this, excludes, includes); }

  getTextColor(isEmphasis?: boolean): any {
    return this.getShallow('color') || (!isEmphasis && this.ecModel ? this.ecModel.get(['textStyle', 'color']) : null);
  }
  getFont(): string {
    return fontOf({
      fontStyle: this.getShallow('fontStyle'),
      fontWeight: this.getShallow('fontWeight'),
      fontSize: this.getShallow('fontSize'),
      fontFamily: this.getShallow('fontFamily'),
    }, this.ecModel);
  }
  getTextRect(text: string) {
    const style: any = { text, verticalAlign: this.getShallow('verticalAlign') || this.getShallow('baseline') };
    for (const key of TEXT_RECT_KEYS) style[key] = this.getShallow(key);
    return new Text({ style }).getBoundingRect();
  }

  /** Classic prototype-style subclassing, kept because extensions written for ECharts rely on it. */
  static extend(proto: any): any {
    const Super: any = this;
    const Extended: any = class extends Super {
      constructor(...args: any[]) {
        super(...args);
        if (proto.$constructor) proto.$constructor.apply(this, args);
      }
    };
    Object.assign(Extended.prototype, proto);
    Extended.extend = Super.extend;
    Extended.superClass = Super;
    Extended.superCall = (context: any, method: string, ...args: any[]) => Super.prototype[method].apply(context, args);
    Extended.superApply = (context: any, method: string, args: any[]) => Super.prototype[method].apply(context, args);
    Extended.isExtended = true;
    return Extended;
  }
  static isInstance(value: any) { return value instanceof Model; }
}

export function fontOf(option: any, ecModel?: any): string {
  const base = ecModel?.getModel('textStyle');
  return makeFont({
    fontStyle: option.fontStyle || base?.getShallow('fontStyle') || '',
    fontWeight: option.fontWeight || base?.getShallow('fontWeight') || '',
    fontSize: option.fontSize || base?.getShallow('fontSize') || 12,
    fontFamily: option.fontFamily || base?.getShallow('fontFamily') || 'sans-serif',
  });
}

/** What has been picked so far, by whom it is kept: a model, or an object of its own for one kind of item. */
interface Picks { index: number; names: Map<string, any> }
const pickedKey = (kind: 'color' | 'decal') => `__palette_${kind}`;
/** Picks from `palette` in order, always the same for the same name; from the first of `layers` that is long enough if there are any. */
function pick(host: any, kind: 'color' | 'decal', palette: any[], layers: any[][], name: any, scope?: any, count?: number) {
  const picks: Picks = (scope || host)[pickedKey(kind)] ||= { index: 0, names: new Map() };
  name = name == null ? '' : String(name);
  if (picks.names.has(name)) return picks.names.get(name);
  if (count != null && layers) palette = layers.find(layer => layer.length > count) || layers[layers.length - 1] || palette;
  if (!palette?.length) return undefined;
  const picked = palette[picks.index];
  if (name) picks.names.set(name, picked);
  picks.index = (picks.index + 1) % palette.length;
  return picked;
}

const asArray = (value: any) => value instanceof Array ? value : value == null ? [] : [value];

export const PaletteMixin = {
  getColorFromPalette(this: any, name: string, scope?: any, requestNum?: number): any {
    return pick(this, 'color', asArray(this.get('color', true)), this.get('colorLayer', true), name, scope, requestNum);
  },
  clearColorPalette(this: any) { this[pickedKey('color')] = null; },
};
export const getDecalFromPalette = (ecModel: any, name: string, scope: any, requestNum?: number) =>
  pick(ecModel, 'decal', asArray(ecModel.get(['aria', 'decal', 'decals'])), null, name, scope, requestNum);
