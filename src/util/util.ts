// General helpers. Names match the ones ECharts exposes as `echarts.util`.

export type Dict<T = any> = Record<string, T>;

const objectToString = Object.prototype.toString;
const BUILTIN = new Set(['Function', 'RegExp', 'Date', 'Error', 'CanvasGradient', 'CanvasPattern', 'Image', 'Canvas'].map(name => `[object ${name}]`));

export const isArray = Array.isArray as (value: any) => value is any[];
export const isFunction = (value: any): value is Function => typeof value === 'function';
export const isString = (value: any): value is string => typeof value === 'string';
export const isNumber = (value: any): value is number => typeof value === 'number';
export const isObject = (value: any): boolean => typeof value === 'function' || (!!value && typeof value === 'object');
export const isTypedArray = (value: any): boolean => ArrayBuffer.isView(value) && !(value instanceof DataView);
export const isArrayLike = (value: any): boolean => !!value && typeof value === 'object' && typeof value.length === 'number';
export const isDom = (value: any): boolean => typeof value === 'object' && !!value && typeof value.nodeType === 'number' && typeof value.ownerDocument === 'object';
export const isBuiltInObject = (value: any) => BUILTIN.has(objectToString.call(value));
export const isGradient = (value: any): boolean => !!value && value.colorStops != null;
export const isPattern = (value: any): boolean => !!value && value.image != null;
export { isGradient as isGradientObject, isPattern as isImagePatternObject };
/** Also true for `new String('…')`. */
export const isStringSafe = (value: any) => objectToString.call(value) === '[object String]';
export const isRegExp = (value: any) => objectToString.call(value) === '[object RegExp]';
export const isPlain = (value: any): boolean => isObject(value) && !isArray(value) && !isBuiltInObject(value) && !isDom(value) && !isTypedArray(value);
export const hasOwn = (object: any, key: PropertyKey): boolean => Object.prototype.hasOwnProperty.call(object, key);
/** Keys that would let an option object reach a prototype are never copied. */
export const notProtoKey = (key: string): boolean => key !== '__proto__';
export const noop = () => {};
export const identity = <T>(value: T) => value;
export const eqNaN = (value: any): boolean => value !== value;

export function clone<T>(source: T): T {
  if (source == null || typeof source !== 'object') return source;
  if (isArray(source)) {
    const out = new Array(source.length);
    for (let i = 0; i < out.length; i++) out[i] = clone((source as any)[i]);
    return out as any;
  }
  if (isTypedArray(source)) return (source as any).slice();
  if (isBuiltInObject(source) || isDom(source) || isPrimitive(source)) return source;
  const out: any = {};
  for (const key in source) if (hasOwn(source, key) && notProtoKey(key)) out[key] = clone(source[key]);
  return out;
}

export function merge(target: any, source: any, overwrite?: boolean): any {
  if (!isObject(source) || !isObject(target)) return overwrite ? clone(source) : target;
  for (const key in source) {
    if (!hasOwn(source, key) || !notProtoKey(key)) continue;
    const from = source[key];
    const to = target[key];
    if (isMergeable(from) && isMergeable(to)) merge(to, from, overwrite);
    else if (overwrite || !(key in target)) target[key] = clone(from);
  }
  return target;
}
const isMergeable = (value: any) => isObject(value) && !isArray(value) && !isDom(value) && !isBuiltInObject(value) && !isPrimitive(value) && !isTypedArray(value);

export function mergeAll(targetAndSources: any[], overwrite?: boolean): any {
  let result = targetAndSources[0];
  for (let i = 1; i < targetAndSources.length; i++) result = merge(result, targetAndSources[i], overwrite);
  return result;
}

export function assignProps(target: any, source: any, names: string[]): any {
  target = target || {};
  for (const name of names) target[name] = source[name];
  return target;
}
export const RADIAN_TO_DEGREE = 180 / Math.PI;
export const { EPSILON } = Number;
export const extend: <T, S>(target: T, source: S) => T & S = Object.assign as any;

export function defaults<T, S>(target: T, source: S, overlay?: boolean): T & S {
  for (const key in source) {
    if (hasOwn(source, key) && (overlay ? source[key] != null : (target as any)[key] == null)) (target as any)[key] = source[key];
  }
  return target as any;
}

export function each(source: any, callback: (value: any, key: any, source: any) => any, context?: any) {
  if (!source || !callback) return;
  if (isArrayLike(source)) {
    for (let i = 0; i < source.length; i++) callback.call(context, source[i], i, source);
  } else {
    for (const key in source) if (hasOwn(source, key)) callback.call(context, source[key], key, source);
  }
}
export const map = (source: any, callback: (value: any, index: number, source: any) => any, context?: any): any[] =>
  source ? Array.prototype.map.call(source, callback, context) : [];
export const filter = (source: any, callback: (value: any, index: number, source: any) => any, context?: any): any[] =>
  source ? Array.prototype.filter.call(source, callback, context) : [];
export function reduce(source: any, callback: (memo: any, value: any, index: number, source: any) => any, memo?: any, context?: any) {
  if (!source) return;
  for (let i = 0; i < source.length; i++) memo = callback.call(context, memo, source[i], i, source);
  return memo;
}
export function find(source: any, callback: (value: any, index: number, source: any) => any, context?: any) {
  if (source) for (let i = 0; i < source.length; i++) if (callback.call(context, source[i], i, source)) return source[i];
}
export const indexOf = (source: any, value: any): number => source ? Array.prototype.indexOf.call(source, value) : -1;
export const keys = (source: any): string[] => source ? Object.keys(source) : [];
export const slice = (source: any, ...range: number[]) => Array.prototype.slice.apply(source, range as any);
export const bind = (fn: Function, context: any, ...args: any[]) => fn.bind(context, ...args);
export const curry = (fn: Function, ...args: any[]) => function (this: any, ...rest: any[]) { return fn.apply(this, args.concat(rest)); };
export const trim = (value: string) => value == null ? null : value.trim();

export function inherits(clazz: any, base: any) {
  const own = clazz.prototype;
  clazz.prototype = Object.create(base.prototype);
  for (const key in own) if (hasOwn(own, key)) clazz.prototype[key] = own[key];
  clazz.prototype.constructor = clazz;
  clazz.superClass = base;
}
export function mixin(target: any, source: any, override?: boolean) {
  target = 'prototype' in target ? target.prototype : target;
  source = 'prototype' in source ? source.prototype : source;
  for (const key of Object.getOwnPropertyNames(source)) {
    if (key !== 'constructor' && (override ? source[key] != null : target[key] == null)) target[key] = source[key];
  }
}

export const retrieve = <T>(...values: T[]): T => { for (const value of values) if (value != null) return value; };
export const retrieve2 = <A, B>(a: A, b: B): A | B => a != null ? a : b;
export const retrieve3 = <A, B, C>(a: A, b: B, c: C): A | B | C => a != null ? a : b != null ? b : c;

/** Expands CSS shorthand (`5`, `[v, h]`, `[t, h, b]`) to `[top, right, bottom, left]`. */
export function normalizeCssArray(value: any): number[] {
  if (typeof value === 'number') return [value, value, value, value];
  const n = value?.length;
  if (n === 2) return [value[0], value[1], value[0], value[1]];
  if (n === 3) return [value[0], value[1], value[2], value[1]];
  if (n === 1) return [value[0], value[0], value[0], value[0]];
  return value || [0, 0, 0, 0];
}

export function assert(condition: any, message?: string) { if (!condition) throw new Error(message); }

const PRIMITIVE = '__ec_primitive__';
export const setAsPrimitive = (value: any) => { value[PRIMITIVE] = true; };
export const isPrimitive = (value: any) => value[PRIMITIVE];

export class HashMap<T = any> {
  data: Map<any, T>;
  constructor(source?: any) {
    this.data = new Map();
    if (source instanceof HashMap) source.data.forEach((value: any, key: any) => this.data.set(key, value));
    else if (source) each(source, (value, key) => isArray(source) ? this.set(value, key) : this.set(key, value));
  }
  hasKey(key: any) { return this.data.has(String(key)); }
  get(key: any): T { return this.data.get(String(key)); }
  set(key: any, value: T): T { this.data.set(String(key), value); return value; }
  each(callback: (value: T, key: string) => any, context?: any) { this.data.forEach((value, key) => callback.call(context, value, key)); }
  keys(): string[] { return Array.from(this.data.keys()); }
  removeKey(key: any) { this.data.delete(String(key)); }
}
export const createHashMap = <T = any>(source?: any) => new HashMap<T>(source);
export const concatArray = (a: any, b: any) => {
  const out = new a.constructor(a.length + b.length);
  for (let i = 0; i < a.length; i++) out[i] = a[i];
  for (let i = 0; i < b.length; i++) out[i + a.length] = b[i];
  return out;
};
export const createObject = (proto?: any, properties?: any) => properties ? Object.assign(Object.create(proto || null), properties) : Object.create(proto || null);
export const disableUserSelect = (dom: HTMLElement) => {
  dom.style.userSelect = 'none';
  (dom.style as any).webkitUserSelect = 'none';
  (dom.style as any)['-webkit-tap-highlight-color'] = 'rgba(0,0,0,0)';
};
let nextId = 0x0907;
export const guid = () => nextId++;
export const logError = (...args: any[]) => { if (typeof console !== 'undefined') console.error(...args); };

const ENTITIES: Dict<string> = { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', '\'': '&#39;' };
export const encodeHTML = (source: any): string => source == null ? '' : String(source).replace(/[&<>"']/g, c => ENTITIES[c]);
/** Keeps values from ending a declaration or a style sheet. Escapes that are there already stay as they are. */
export const encodeCSS = (source: any): string => source == null ? '' : String(source)
  .replace(/\\?([;{}@<>\0-\x1f\x7f])|\\[^]/g, (text, special) => special ? `\\${special.charCodeAt(0).toString(16)} ` : text);

/** Normalizes "one or many" options. */
export const toArray = <T>(value: T | T[]): T[] => value instanceof Array ? value : value == null ? [] : [value];

export const warned: Dict<boolean> = {};
export function warnOnce(message: string) {
  if (warned[message]) return;
  warned[message] = true;
  if (typeof console !== 'undefined') console.warn('[Bchart] ' + message);
}

const THROTTLE_KEYS = ['\0__throttleOriginMethod', '\0__throttleRate', '\0__throttleType'];
export type Throttled<T extends Function> = T & { clear(): void; debounceNextCall(delay: number): void };

export function throttle<T extends Function>(fn: T, delay?: number, debounce?: boolean): Throttled<T> {
  let lastCall = 0, lastExec = 0, timer: any = null, scope: any, args: any, nextDelay: number;
  delay = delay || 0;
  const exec = () => { lastExec = Date.now(); timer = null; fn.apply(scope, args || []); };
  const wrapped: any = function (this: any, ...params: any[]) {
    const now = Date.now();
    scope = this;
    args = params;
    const wait = nextDelay || delay;
    const debounced = nextDelay || debounce;
    nextDelay = null;
    const remaining = now - (debounced ? lastCall : lastExec) - wait;
    clearTimeout(timer);
    if (debounced) timer = setTimeout(exec, wait);
    else if (remaining >= 0) exec();
    else timer = setTimeout(exec, -remaining);
    lastCall = now;
  };
  wrapped.clear = () => { if (timer) { clearTimeout(timer); timer = null; } };
  wrapped.debounceNextCall = (wait: number) => { nextDelay = wait; };
  return wrapped;
}
export function createOrUpdateThrottle(target: any, name: string, rate: number, type: 'fixRate' | 'debounce') {
  let fn = target[name];
  if (!fn) return;
  const origin = fn[THROTTLE_KEYS[0]] || fn;
  if (fn[THROTTLE_KEYS[1]] !== rate || fn[THROTTLE_KEYS[2]] !== type) {
    if (rate == null || !type) return (target[name] = origin);
    fn = target[name] = throttle(origin, rate, type === 'debounce');
    fn[THROTTLE_KEYS[0]] = origin;
    fn[THROTTLE_KEYS[1]] = rate;
    fn[THROTTLE_KEYS[2]] = type;
  }
  return fn;
}
export function clearThrottle(target: any, name: string) {
  const fn = target[name];
  if (fn?.[THROTTLE_KEYS[0]]) { fn.clear?.(); target[name] = fn[THROTTLE_KEYS[0]]; }
}

/** Smallest map that forgets its oldest entries; used for text widths and parsed colours. */
export class LRU<T> {
  private map = new Map<any, T>();
  constructor(private limit: number) {}
  get(key: any): T { return this.map.get(key); }
  put(key: any, value: T) {
    if (this.map.size >= this.limit) this.map.delete(this.map.keys().next().value);
    this.map.set(key, value);
  }
}
