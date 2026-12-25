// The scene graph: Element -> Group / Displayable -> Path. Property names follow zrender so
// `graphic` components and custom series keep working unchanged.
import { lum, parse, stringify } from '../util/color.ts';
import { clone, extend, guid, hasOwn, isArrayLike, isObject, isString, type Dict } from '../util/util.ts';
import { Animator } from './animation.ts';
import { BoundingRect, matrix, type Mat, type RectLike } from './geom.ts';
import { PathProxy } from './path.ts';

export const REDRAW = 1, STYLE = 2, SHAPE = 4;
export const DARK_LABEL = '#333', LIGHT_LABEL = '#ccc', LIGHTER_LABEL = '#eee';
export const DARK_MODE_THRESHOLD = 0.4;

export class Eventful {
  private _handlers: Dict<{ h: Function; ctx: any; query: any; last?: boolean }[]>;
  _eventProcessor: any;
  /** Set when nobody is to hear anything any more, not even the rest of the listeners being called. */
  protected muted = false;
  constructor(processor?: any) { if (processor) this._eventProcessor = processor; }

  on(event: string, query: any, handler?: any, context?: any): this {
    if (typeof query === 'function') { context = handler; handler = query; query = null; }
    if (!handler || !event) return this;
    const all = this._handlers || (this._handlers = {});
    const list = all[event] || (all[event] = []);
    if (query != null && this._eventProcessor?.normalizeQuery) query = this._eventProcessor.normalizeQuery(query);
    if (list.some(item => item.h === handler)) return this;
    // a handler marked `callAtLast` stays behind those added after it
    const item = { h: handler, ctx: context || this, query, last: handler.callAtLast };
    if (list.length && list[list.length - 1].last) list.splice(-1, 0, item);
    else list.push(item);
    return this;
  }
  one(event: string, query: any, handler?: any, context?: any): this {
    if (typeof query === 'function') { context = handler; handler = query; query = null; }
    const self = this;
    const wrapped = function (this: any, ...args: any[]) { self.off(event, wrapped); handler.apply(this, args); };
    return this.on(event, query, wrapped, context);
  }
  off(event?: string, handler?: Function): this {
    if (!this._handlers) return this;
    if (!event) this._handlers = {};
    else if (!handler) delete this._handlers[event];
    else if (this._handlers[event]) {
      this._handlers[event] = this._handlers[event].filter(item => item.h !== handler);
      if (!this._handlers[event].length) delete this._handlers[event];
    }
    return this;
  }
  isSilent(event: string) { return !this._handlers?.[event]?.length; }
  trigger(event: string, ...args: any[]): this {
    const list = this._handlers?.[event];
    if (!list) return this;
    for (const item of list.slice()) {
      if (this.muted) return this;
      if (item.query != null && this._eventProcessor?.filter && !this._eventProcessor.filter(event, item.query)) continue;
      item.h.apply(item.ctx, args);
    }
    this._eventProcessor?.afterTrigger?.(event);
    return this;
  }
  /** Last argument is the context. */
  triggerWithContext(event: string, ...args: any[]): this {
    const context = args.pop();
    for (const item of this._handlers?.[event]?.slice() || []) item.h.apply(context, args);
    return this;
  }
}

export const TRANSFORM_KEYS = ['x', 'y', 'originX', 'originY', 'anchorX', 'anchorY', 'rotation', 'scaleX', 'scaleY', 'skewX', 'skewY'];
const STATE_KEYS = TRANSFORM_KEYS.concat('ignore', 'z', 'z2', 'zlevel', 'invisible');

export function localTransform(t: any, m: Mat = []): Mat {
  const ox = t.originX || 0, oy = t.originY || 0, ax = t.anchorX || 0, ay = t.anchorY || 0, sx = t.scaleX, sy = t.scaleY;
  const kx = t.skewX ? Math.tan(t.skewX) : 0, ky = t.skewY ? Math.tan(-t.skewY) : 0;
  if (ox || oy || ax || ay) {
    const dx = ox + ax, dy = oy + ay;
    m[4] = -dx * sx - kx * dy * sy;
    m[5] = -dy * sy - ky * dx * sx;
  } else m[4] = m[5] = 0;
  m[0] = sx; m[1] = ky * sx; m[2] = kx * sy; m[3] = sy;
  if (t.rotation) matrix.rotate(m, m, t.rotation);
  m[4] += ox + t.x; m[5] += oy + t.y;
  return m;
}
const needsTransform = (t: any) => !!(t.x || t.y || t.rotation || t.scaleX !== 1 || t.scaleY !== 1 || t.skewX || t.skewY || t.anchorX || t.anchorY);

export interface AnimateConfig {
  duration?: number; delay?: number; easing?: any; done?: () => void; aborted?: () => void;
  during?: (percent: number) => void; force?: boolean; setToFinal?: boolean; scope?: string; additive?: boolean;
}

export class Element extends Eventful {
  type: string;
  id: any; name: string;
  /** Identity across updates: an element replaces the previous one that had the same key (and type and kind). */
  key: string; kind: string;
  x: number; y: number; rotation: number; scaleX: number; scaleY: number; originX: number; originY: number;
  skewX: number; skewY: number; anchorX: number; anchorY: number;
  parent: any; transform: Mat; invTransform: Mat; globalScaleRatio: number;
  ignore: boolean; silent: boolean; isGroup: boolean; draggable: any; dragging: boolean; ignoreClip: boolean;
  textConfig: any; extra: any; ignoreHostSilent: boolean; ignoreCoarsePointer: boolean;
  states: Dict; currentStates: string[]; stateTransition: any; stateProxy: (name: string, targets?: string[]) => any;
  animators: Animator[];
  __zr: any; __dirty: number; __hostTarget: any; __clipPaths: any[];
  _clipPath: any; _textContent: any; _textGuide: any; _normal: any;
  /** Chart data attached to this element; see core/states.ts. */
  ec: any;
  /** Interaction flags; see core/states.ts. `heldBy` has a bit for every caller that highlighted it. */
  hoverState: number; selected: boolean; hoverable: boolean; heldBy: number; highDownSilentOnTouch: boolean;
  z2EmphasisLift: number; z2SelectLift: number;
  /** Fills in `states` the first time the element enters one; most never do. */
  buildStates: () => void;
  /** How it enters on first render, and leaves when it disappears (null: at once). */
  enter: any; leave: any;
  /** Style keys that glide to their new value on updates; the others switch at once. */
  animateStyle: string[];
  /** Replaces how the element continues from the one it stands in for; see reconcile.ts. */
  takeOver: (old: any, config: AnimateConfig) => void;
  /** The element that replaced this one, whether it replaced one itself, and whether it is fading out. */
  __next: any; __taken: boolean; __leaving: boolean;
  /** Where the label was before the last update; see label/manager.ts. */
  labelBefore: { x: number; y: number; rotation: number; points: number[][] };
  disableLabelAnimation: boolean; disableLabelLayout: boolean;
  /** Positions its label itself on every frame. */
  placesLabel: boolean;
  during: any; drift: any; onclick: any;
  onHoverStateChange: (state: number) => void;

  constructor(props?: any) {
    super();
    this.id = guid();
    this.animators = [];
    this.currentStates = [];
    this.states = {};
    this._init(props);
  }
  protected _init(props?: any) { if (props) this.attr(props); }
  beforeUpdate() {}
  afterUpdate() {}
  update() { this.updateTransform(); if (this.__dirty) this.updateInnerText(); }

  // ---- transform
  needLocalTransform() { return needsTransform(this); }
  getLocalTransform(m?: Mat): Mat { return localTransform(this, m); }
  updateTransform() {
    const parentTransform = this.parent?.transform;
    let m = this.transform;
    if (this.needLocalTransform()) {
      m = this.getLocalTransform(m && m !== parentTransform ? m : []);
      if (parentTransform) matrix.mul(m, parentTransform, m);
      this.transform = m;
    } else this.transform = parentTransform ? matrix.copy(m && m !== parentTransform ? m : [], parentTransform) : null;
    this.invTransform = null;
    if (this.globalScaleRatio != null && this.globalScaleRatio !== 1) this.keepScale(this.globalScaleRatio);
  }
  private keepScale(ratio: number) {
    const m = this.transform || (this.transform = matrix.create());
    const scale: number[] = [Math.hypot(m[0], m[1]), Math.hypot(m[2], m[3])];
    if (m[0] < 0) scale[0] = -scale[0];
    if (m[3] < 0) scale[1] = -scale[1];
    const rx = scale[0] < 0 ? -1 : 1, ry = scale[1] < 0 ? -1 : 1;
    const sx = ((scale[0] - rx) * ratio + rx) / scale[0] || 0, sy = ((scale[1] - ry) * ratio + ry) / scale[1] || 0;
    m[0] *= sx; m[1] *= sx; m[2] *= sy; m[3] *= sy;
  }
  getComputedTransform(): Mat {
    const chain: any[] = [];
    for (let el: any = this; el; el = el.parent) chain.push(el);
    while (chain.length) chain.pop().updateTransform();
    return this.transform;
  }
  setLocalTransform(m: Mat) {
    if (!m) return;
    const rotation = Math.atan2(m[1], m[0]), shear = Math.PI / 2 + rotation - Math.atan2(m[3], m[2]);
    this.scaleY = Math.hypot(m[2], m[3]) * Math.cos(shear);
    this.scaleX = Math.hypot(m[0], m[1]);
    this.skewX = shear; this.skewY = 0; this.rotation = -rotation; this.x = m[4]; this.y = m[5]; this.originX = this.originY = 0;
  }
  decomposeTransform() {
    if (!this.transform) return;
    const parent = this.parent?.transform;
    let m = this.transform;
    if (parent) m = matrix.mul([], matrix.invert([], parent) || matrix.create(), m);
    this.setLocalTransform(m);
  }
  copyTransform(source: any) { for (const key of TRANSFORM_KEYS) (this as any)[key] = source[key]; }
  getGlobalScale(out: number[] = []) {
    const m = this.transform;
    out[0] = m ? Math.hypot(m[0], m[1]) : 1; out[1] = m ? Math.hypot(m[2], m[3]) : 1;
    if (m && m[0] < 0) out[0] = -out[0];
    if (m && m[3] < 0) out[1] = -out[1];
    return out;
  }
  getLineScale() {
    const m = this.transform;
    return m && Math.abs(m[0] - 1) > 1e-10 && Math.abs(m[3] - 1) > 1e-10 ? Math.sqrt(Math.abs(m[0] * m[3] - m[2] * m[1])) : 1;
  }
  transformCoordToLocal(x: number, y: number): number[] {
    if (!this.transform) return [x, y];
    const m = this.invTransform || (this.invTransform = matrix.invert([], this.transform) || matrix.create());
    return [m[0] * x + m[2] * y + m[4], m[1] * x + m[3] * y + m[5]];
  }
  transformCoordToGlobal(x: number, y: number): number[] {
    const m = this.transform;
    return m ? [m[0] * x + m[2] * y + m[4], m[1] * x + m[3] * y + m[5]] : [x, y];
  }
  setPosition(p: number[]) { this.x = p[0]; this.y = p[1]; this.markRedraw(); }
  setScale(p: number[]) { this.scaleX = p[0]; this.scaleY = p[1]; this.markRedraw(); }
  setOrigin(p: number[]) { this.originX = p[0]; this.originY = p[1]; this.markRedraw(); }
  setSkew(p: number[]) { this.skewX = p[0]; this.skewY = p[1]; this.markRedraw(); }

  // ---- properties
  attrKV(key: string, value: any) {
    if (key === 'textConfig') this.setTextConfig(value);
    else if (key === 'textContent') this.setTextContent(value);
    else if (key === 'clipPath') this.setClipPath(value);
    else if (key === 'extra') this.extra = extend(this.extra || {}, value);
    // Options written for ECharts 4 use vectors for the transform.
    else if (key === 'position' && isArrayLike(value)) { this.x = value[0]; this.y = value[1]; }
    else if (key === 'scale' && isArrayLike(value)) { this.scaleX = value[0]; this.scaleY = value[1]; }
    else if (key === 'origin' && isArrayLike(value)) { this.originX = value[0]; this.originY = value[1]; }
    else if (key !== '__proto__') (this as any)[key] = value;
  }
  attr(key: any, value?: any): this {
    if (typeof key === 'string') this.attrKV(key, value);
    else if (key) for (const k in key) if (hasOwn(key, k)) this.attrKV(k, key[k]);
    this.markRedraw();
    return this;
  }
  hide() { this.ignore = true; this.markRedraw(); }
  show() { this.ignore = false; this.markRedraw(); }
  markRedraw() {
    this.__dirty |= REDRAW;
    this.__zr?.refresh();
    this.__hostTarget?.markRedraw();
  }
  dirty() { this.markRedraw(); }
  traverse(_cb: (el: any) => any, _ctx?: any): any {}
  getBoundingRect(): BoundingRect { return null; }
  getPaintRect(): BoundingRect { return this.getBoundingRect(); }

  // ---- attachments
  getClipPath() { return this._clipPath; }
  setClipPath(path: any) {
    if (this._clipPath === path) return;
    this.removeClipPath();
    if (!path) return;
    path.__hostTarget = this;
    path.parent = this;
    this._clipPath = path;
    if (this.__zr) path.addSelfToZr(this.__zr);
    this.markRedraw();
  }
  removeClipPath() {
    const path = this._clipPath;
    if (!path) return;
    path.removeSelfFromZr();
    path.parent = path.__hostTarget = null;
    this._clipPath = null;
    this.markRedraw();
  }
  getTextContent() { return this._textContent; }
  setTextContent(text: any) {
    if (this._textContent === text) return;
    this.removeTextContent();
    if (!text) return;
    text.innerTransformable = Object.create(Element.prototype);
    text.__hostTarget = this;
    this._textContent = text;
    if (this.__zr) text.addSelfToZr(this.__zr);
    this.markRedraw();
  }
  removeTextContent() {
    const text = this._textContent;
    if (!text) return;
    text.innerTransformable = null;
    text.__hostTarget = null;
    text.removeSelfFromZr();
    this._textContent = null;
    this.markRedraw();
  }
  setTextConfig(config: any) { this.textConfig = extend(this.textConfig || {}, config); this.markRedraw(); }
  removeTextConfig() { this.textConfig = null; this.markRedraw(); }
  getTextGuideLine() { return this._textGuide; }
  setTextGuideLine(line: any) {
    if (this._textGuide === line) return;
    this.removeTextGuideLine();
    if (!line) return;
    line.__hostTarget = this;
    this._textGuide = line;
    if (this.__zr) line.addSelfToZr(this.__zr);
    this.markRedraw();
  }
  removeTextGuideLine() {
    const line = this._textGuide;
    if (!line) return;
    line.removeSelfFromZr();
    line.__hostTarget = null;
    this._textGuide = null;
    this.markRedraw();
  }
  addSelfToZr(zr: any) {
    if (this.__zr === zr) return;
    this.__zr = zr;
    for (const animator of this.animators) zr.animation.add(animator);
    this._clipPath?.addSelfToZr(zr);
    this._textContent?.addSelfToZr(zr);
    this._textGuide?.addSelfToZr(zr);
  }
  removeSelfFromZr(_zr?: any) {
    const zr = this.__zr;
    if (!zr) return;
    for (const animator of this.animators) zr.animation.remove(animator);
    this.__zr = null;
    this._clipPath?.removeSelfFromZr();
    this._textContent?.removeSelfFromZr();
    this._textGuide?.removeSelfFromZr();
  }

  // ---- text placed relative to this element
  canBeInsideText() { return true; }
  getInsideTextFill(): string { return '#fff'; }
  getInsideTextStroke(_fill?: string): string { return '#000'; }
  getOutsideFill(): string { return this.__zr?.isDarkMode() ? LIGHT_LABEL : DARK_LABEL; }
  getOutsideStroke(_fill?: string): string {
    const background = this.__zr?.getBackgroundColor();
    const c = (typeof background === 'string' && parse(background)) || [255, 255, 255, 1];
    const base = this.__zr?.isDarkMode() ? 0 : 255;
    return stringify([0, 1, 2].map(i => c[i] * c[3] + base * (1 - c[3])).concat(1), 'rgba');
  }
  calculateTextPosition: (out: any, opts: any, rect: RectLike) => any;

  updateInnerText(force?: boolean) {
    const text = this._textContent;
    if (!text || (text.ignore && !force)) return;
    const config = this.textConfig || (this.textConfig = {});
    const inner = text.innerTransformable;
    inner.parent = config.local ? this : null;
    inner.copyTransform(text);
    let align: string, verticalAlign: string, ownOrigin = false;
    const rect = new BoundingRect(0, 0, 0, 0);
    if (config.position != null) {
      rect.copy(config.layoutRect || this.getBoundingRect());
      if (!config.local) rect.applyTransform(this.transform);
      const at = { x: 0, y: 0, align: null as string, verticalAlign: null as string };
      (this.calculateTextPosition || calculateTextPosition).call(this, at, config, rect);
      inner.x = at.x; inner.y = at.y; align = at.align; verticalAlign = at.verticalAlign;
      if (config.origin && config.rotation != null) {
        const [ox, oy] = config.origin === 'center' ? [rect.width / 2, rect.height / 2] : [percent(config.origin[0], rect.width), percent(config.origin[1], rect.height)];
        ownOrigin = true;
        inner.originX = -inner.x + ox + (config.local ? 0 : rect.x);
        inner.originY = -inner.y + oy + (config.local ? 0 : rect.y);
      }
    }
    if (config.rotation != null) inner.rotation = config.rotation;
    if (config.offset) {
      inner.x += config.offset[0]; inner.y += config.offset[1];
      if (!ownOrigin) { inner.originX = -config.offset[0]; inner.originY = -config.offset[1]; }
    }
    let overflowRect: BoundingRect = null;
    if (config.autoOverflowArea) {
      overflowRect = rect.clone();
      overflowRect.applyTransform(matrix.invert([], localTransform(inner)));
    }
    const inside = config.inside == null ? typeof config.position === 'string' && config.position.indexOf('inside') >= 0 : config.inside;
    let fill = inside ? config.insideFill : config.outsideFill, stroke = inside ? config.insideStroke : config.outsideStroke, autoStroke = false;
    if (inside && this.canBeInsideText()) {
      if (fill == null || fill === 'auto') fill = this.getInsideTextFill();
      if (stroke == null || stroke === 'auto') { stroke = this.getInsideTextStroke(fill); autoStroke = true; }
    } else {
      if (inside) { fill = config.outsideFill; stroke = config.outsideStroke; }
      if (fill == null || fill === 'auto') fill = this.getOutsideFill();
      if (stroke == null || stroke === 'auto') { stroke = this.getOutsideStroke(fill); autoStroke = true; }
    }
    text.setDefaultTextStyle({ fill: fill || '#000', stroke, autoStroke, align, verticalAlign, overflowRect });
    text.__dirty |= REDRAW;
  }

  // ---- states (emphasis, blur, select)
  hasState() { return this.currentStates.length > 0; }
  prepareStates() {
    const build = this.buildStates;
    if (!build) return;
    this.buildStates = null;
    build();
  }
  plainZ2(): number { return this._normal && 'z2' in this._normal ? this._normal.z2 : (this as any).z2 || 0; }
  getState(name: string) { return this.states[name]; }
  ensureState(name: string) { return this.states[name] || (this.states[name] = {}); }
  useState(name: string, keep?: boolean, noAnimation?: boolean) {
    this.useStates(name === 'normal' ? [] : keep ? this.currentStates.filter(s => s !== name).concat(name) : [name], noAnimation);
  }
  useStates(names: string[], noAnimation?: boolean) {
    const current = this.currentStates;
    if (names.length === current.length && names.every((n, i) => n === current[i])) return;
    if (names.length) this.prepareStates();
    const states = names.map(name => this.stateProxy?.(name, names) || this.states[name]).filter(Boolean);
    this.currentStates = names.slice();
    this.applyStates(states, !noAnimation && this.stateTransition?.duration > 0 ? this.stateTransition : null);
    this._textContent?.useStates(names, noAnimation);
    this._textGuide?.useStates(names, noAnimation);
    this.markRedraw();
  }
  clearStates(noAnimation?: boolean) { this.useStates([], noAnimation); }
  removeState(name: string) { if (this.currentStates.includes(name)) this.useStates(this.currentStates.filter(s => s !== name)); }
  replaceState(from: string, to: string, force: boolean) {
    const next = this.currentStates.filter(s => s !== from && s !== to);
    if (this.currentStates.includes(from) || force) next.push(to);
    this.useStates(next);
  }
  toggleState(name: string, enable: boolean) { if (enable) this.useState(name, true); else this.removeState(name); }

  /** The value a property has, or will have once running animations end. */
  private settled(group: string, key: string) {
    for (const animator of this.animators) {
      if (animator.fromState || animator.getLoop() || (animator.targetName || '') !== group || !animator.has(key)) continue;
      return animator.getTrack(key).finalValue();
    }
    return group ? styleOf(group, (this as any)[group] || {}, key) : (this as any)[key];
  }
  protected stateGroups(): string[] { return []; }
  protected applyStates(states: any[], transition: AnimateConfig) {
    const normal = this._normal || (this._normal = {});
    const goal: any = {};
    let changed = false;
    for (const key of STATE_KEYS) {
      let value: any;
      for (const s of states) if (s[key] != null) value = s[key];
      if (value !== undefined) { if (!(key in normal)) normal[key] = this.settled('', key); goal[key] = value; }
      else if (key in normal) { goal[key] = normal[key]; delete normal[key]; }
      else continue;
      changed = true;
    }
    if (states.some(s => s.textConfig)) {
      if (!('textConfig' in normal)) normal.textConfig = this.textConfig;
      this.textConfig = states.reduce((all, s) => extend(all, s.textConfig || {}), extend({}, normal.textConfig || {}));
    } else if ('textConfig' in normal) { this.textConfig = normal.textConfig; delete normal.textConfig; }
    for (const group of this.stateGroups()) {
      const saved = normal[group] || (normal[group] = {});
      const merged: any = {};
      for (const s of states) if (s[group]) this.mergeState(merged, s[group], group);
      const target: any = {};
      for (const key in merged) { if (!(key in saved)) saved[key] = this.settled(group, key); target[key] = merged[key]; }
      for (const key in saved) if (!(key in merged)) { target[key] = saved[key]; delete saved[key]; }
      for (const _ in target) { goal[group] = target; changed = true; break; }
    }
    if (!states.length) this._normal = null;
    if (!changed) return;
    if (transition) this.transitionTo(goal, transition);
    else this.assignState(goal);
  }
  protected mergeState(out: any, source: any, _group: string) { extend(out, source); }
  private assignState(goal: any) {
    for (const animator of this.animators.slice()) {
      const values = animator.targetName ? goal[animator.targetName] : goal;
      if (values && !animator.getLoop() && (animator.fromState || animator.targetName !== 'shape')) animator.stopTracks(Object.keys(values));
    }
    for (const key in goal) {
      if (key === 'style') this.assignGroup('style', goal.style);
      else if (key === 'shape') this.assignGroup('shape', goal.shape);
      else (this as any)[key] = goal[key];
    }
  }
  private assignGroup(group: string, values: any) {
    const self = this as any;
    extend(self[group] || (self[group] = {}), values);
    if (group === 'style') self.dirtyStyle(); else self.dirtyShape?.();
  }
  private transitionTo(goal: any, config: AnimateConfig) {
    const now: any = {}, later: any = {};
    for (const key in goal) {
      const value = goal[key];
      if (key === 'style' || key === 'shape') {
        const source = (this as any)[key];
        for (const k in value) {
          const smooth = key === 'shape' || this.canAnimateStyle(k);
          const from = styleOf(key, source, k), bucket = smooth && value[k] != null && from != null && value[k] !== 'none' && from !== 'none' ? later : now;
          (bucket[key] || (bucket[key] = {}))[k] = value[k];
        }
      } else if (typeof value === 'number' && TRANSFORM_KEYS.includes(key)) later[key] = value;
      else now[key] = value;
    }
    this.assignState(now);
    animateTo(this, '', this, later, config, true);
  }
  canAnimateStyle(_key: string) { return false; }

  // ---- animation
  animate(path?: string, loop?: boolean): Animator {
    const target = path ? (this as any)[path] : this;
    const animator = new Animator(target, loop);
    animator.targetName = path || '';
    if (path === 'style') animator.defaults = STYLE_DEFAULTS;
    this.addAnimator(animator, path || '');
    return animator;
  }
  addAnimator(animator: Animator, group: string) {
    animator.during(() => this.touch(group)).done(() => this.dropAnimator(animator)).aborted(() => this.dropAnimator(animator));
    this.animators.push(animator);
    if (this.__zr) animator.timeline = this.__zr.animation;
    this.__zr?.animation.wake();
  }
  private dropAnimator(animator: Animator) { const i = this.animators.indexOf(animator); if (i >= 0) this.animators.splice(i, 1); }
  private touch(group: string) {
    if (group === 'shape') (this as any).dirtyShape(); else if (group === 'style') (this as any).dirtyStyle(); else this.markRedraw();
  }
  updateDuringAnimation(group: string) { this.touch(group); }
  stopAnimation(scope?: string, forwardToLast?: boolean): this {
    for (const animator of this.animators.slice()) if (!scope || animator.scope === scope) animator.stop(forwardToLast);
    if (!scope) this.animators = [];
    return this;
  }
  animateTo(target: any, config?: AnimateConfig, props?: any) { animateTo(this, '', this, target, config || {}, false, props); }
  animateFrom(from: any, config?: AnimateConfig, props?: any) { animateFrom(this, from, config || {}, props); }
}
Object.assign(Element.prototype, {
  type: 'element', name: '', x: 0, y: 0, rotation: 0, scaleX: 1, scaleY: 1, originX: 0, originY: 0, skewX: 0, skewY: 0, anchorX: 0, anchorY: 0,
  ignore: false, silent: false, isGroup: false, draggable: false, dragging: false, ignoreClip: false, __dirty: REDRAW,
  hoverState: 0, selected: false, hoverable: false, heldBy: 0,
});

export const percent = (value: any, max: number): number => typeof value === 'string' ? (value.indexOf('%') >= 0 ? parseFloat(value) / 100 * max : parseFloat(value)) : value;

/** Finds the anchor and alignment for text at a named position around or inside a rectangle. */
export function calculateTextPosition(out: any, opts: any, rect: RectLike) {
  const position = opts.position || 'inside', d = opts.distance != null ? opts.distance : 5;
  const { width: w, height: h } = rect;
  let { x, y } = rect, align = 'left', valign = 'top';
  if (isArrayLike(position)) {
    x += percent(position[0], w); y += percent(position[1], h); align = null; valign = null;
  } else {
    switch (position) {
      case 'left': x -= d; y += h / 2; align = 'right'; valign = 'middle'; break;
      case 'right': x += d + w; y += h / 2; valign = 'middle'; break;
      case 'top': x += w / 2; y -= d; align = 'center'; valign = 'bottom'; break;
      case 'bottom': x += w / 2; y += h + d; align = 'center'; break;
      case 'inside': x += w / 2; y += h / 2; align = 'center'; valign = 'middle'; break;
      case 'insideLeft': x += d; y += h / 2; valign = 'middle'; break;
      case 'insideRight': x += w - d; y += h / 2; align = 'right'; valign = 'middle'; break;
      case 'insideTop': x += w / 2; y += d; align = 'center'; break;
      case 'insideBottom': x += w / 2; y += h - d; align = 'center'; valign = 'bottom'; break;
      case 'insideTopLeft': x += d; y += d; break;
      case 'insideTopRight': x += w - d; y += d; align = 'right'; break;
      case 'insideBottomLeft': x += d; y += h - d; valign = 'bottom'; break;
      case 'insideBottomRight': x += w - d; y += h - d; align = 'right'; valign = 'bottom'; break;
    }
  }
  out = out || {};
  out.x = x; out.y = y; out.align = align; out.verticalAlign = valign;
  return out;
}

const same = (a: any, b: any): boolean => {
  if (a === b) return true;
  if (!isArrayLike(a) || !isArrayLike(b) || a.length !== b.length) return false;
  for (let i = 0; i < a.length; i++) if (!same(a[i], b[i])) return false;
  return true;
};
/** What style values count as while they are not set, so that they can be animated. */
const STYLE_DEFAULTS: Dict<number> = {
  opacity: 1, fillOpacity: 1, strokeOpacity: 1, strokePercent: 1, lineWidth: 1, lineDashOffset: 0, shadowBlur: 0, shadowOffsetX: 0, shadowOffsetY: 0,
};
const styleOf = (group: string, source: any, key: string) => source[key] ?? (group === 'style' ? STYLE_DEFAULTS[key] : undefined);
const isNested = (value: any) => isObject(value) && !isArrayLike(value) && value.colorStops == null && value.image == null;

/** Collects what differs and animates it; nested objects (`shape`, `style`) get their own animator. */
function animateTo(el: Element, group: string, source: any, target: any, config: AnimateConfig, fromState: boolean, only?: any) {
  const animators: Animator[] = [];
  collect(el, group, source, target, config, fromState, only, animators);
  let left = animators.length;
  const { done, aborted } = config;
  if (!left) { done?.(); return; }
  if (config.during) animators[0].during((_t, p) => config.during(p));
  let finished = false;
  for (const animator of animators) {
    animator.done(() => { finished = true; if (--left <= 0) finished ? done?.() : aborted?.(); });
    animator.aborted(() => { if (--left <= 0) finished ? done?.() : aborted?.(); });
    if (config.force) animator.duration(config.duration);
    animator.start(config.easing);
  }
}
function collect(el: Element, group: string, source: any, target: any, config: AnimateConfig, fromState: boolean, only: any, out: Animator[]) {
  const names: string[] = [];
  for (const key in target) {
    if (!hasOwn(target, key) || target[key] === undefined) continue;
    if (only && !only[key]) { if (!fromState && !(only === true)) { source[key] = target[key]; el.updateDuringAnimation(group); } continue; }
    const value = target[key];
    if (!group && isNested(value) && source[key] && isNested(source[key])) {
      collect(el, key, source[key], value, config, fromState, only && only[key], out);
      continue;
    }
    const current = styleOf(group, source, key);
    if (value != null && current != null && !same(value, current)) {
      source[key] = current;
      names.push(key);
    }
    else if (value !== source[key]) { source[key] = value; el.updateDuringAnimation(group); }
  }
  if (!config.additive) {
    const all = Object.keys(target);
    for (const animator of el.animators.slice()) {
      if ((animator.targetName || '') === group && !animator.getLoop() && animator.getTarget() === source) animator.stopTracks(all);
    }
  }
  if (!names.length) return;
  if (!(config.duration > 0) && !config.delay && !config.during) {
    for (const key of names) source[key] = target[key];
    el.updateDuringAnimation(group);
    return;
  }
  const animator = new Animator(source);
  animator.targetName = group;
  animator.scope = config.scope;
  animator.fromState = fromState;
  animator.whenWithKeys(config.duration || 0, target, names).delay(config.delay || 0);
  if (config.setToFinal) for (const key of names) source[key] = target[key];
  el.addAnimator(animator, group);
  if (el.__zr) animator.timeline = el.__zr.animation;
  out.push(animator);
}
function animateFrom(el: Element, from: any, config: AnimateConfig, props?: any) {
  const to: any = {}, self = el as any;
  for (const key in from) {
    if (isNested(from[key]) && self[key]) {
      to[key] = {};
      for (const k in from[key]) {
        const final = styleOf(key, self[key], k);
        if (final == null || from[key][k] == null) continue;
        to[key][k] = final;
        self[key][k] = from[key][k];
      }
      el.updateDuringAnimation(key);
    } else if (self[key] != null && from[key] != null) { to[key] = self[key]; self[key] = from[key]; }
  }
  el.markRedraw();
  el.animateTo(to, config, props);
}

export class Group extends Element {
  _children: any[];
  /** Ends the line in box layouts. */
  newline: boolean;
  protected _init(props?: any) { this._children = []; if (props) { const { children, ...rest } = props; this.attr(rest); if (children) for (const c of children) this.add(c); } }
  childrenRef() { return this._children; }
  children() { return this._children.slice(); }
  childAt(i: number) { return this._children[i]; }
  childOfName(name: string) { return this._children.find(c => c.name === name); }
  childCount() { return this._children.length; }
  add(child: any): this {
    if (child && child !== this && child.parent !== this) { this._children.push(child); this.adopt(child); }
    return this;
  }
  addBefore(child: any, next: any) {
    if (child && child !== this && child.parent !== this && next?.parent === this) {
      this._children.splice(this._children.indexOf(next), 0, child);
      this.adopt(child);
    }
    return this;
  }
  splice(index: number, _count: number, child: any) {
    const old = this._children[index];
    if (old) { old.parent = null; old.removeSelfFromZr(); }
    if (child) { this._children[index] = child; this.adopt(child); }
    return this;
  }
  replace(old: any, next: any) { const i = this._children.indexOf(old); if (i >= 0) this.replaceAt(next, i); return this; }
  replaceAt(child: any, i: number) {
    const old = this._children[i];
    if (child && child !== this && child.parent !== this && child !== old) {
      this._children[i] = child;
      if (old) { old.parent = null; old.removeSelfFromZr(); }
      this.adopt(child);
    }
    return this;
  }
  private adopt(child: any) {
    if (child.parent) child.parent.remove(child);
    child.parent = this;
    if (this.__zr && this.__zr !== child.__zr) child.addSelfToZr(this.__zr);
    this.__zr?.refresh();
  }
  remove(child: any): this {
    const i = this._children.indexOf(child);
    if (i < 0) return this;
    this._children.splice(i, 1);
    child.parent = null;
    if (this.__zr) child.removeSelfFromZr();
    this.__zr?.refresh();
    return this;
  }
  removeAll(): this {
    for (const child of this._children) { if (this.__zr) child.removeSelfFromZr(); child.parent = null; }
    this._children.length = 0;
    this.__zr?.refresh();
    return this;
  }
  /** Sets the whole list; elements already here keep running their animations. */
  setChildren(children: any[]): this {
    const keep = new Set(children);
    for (const child of this._children) if (!keep.has(child)) { child.parent = null; if (this.__zr) child.removeSelfFromZr(); }
    const added = children.filter(child => child.parent !== this);
    this._children = children;
    for (const child of added) {
      if (child.parent) { const list = child.parent._children, i = list.indexOf(child); if (i >= 0 && list !== children) list.splice(i, 1); }
      child.parent = this;
      if (this.__zr && this.__zr !== child.__zr) child.addSelfToZr(this.__zr);
    }
    this.markRedraw();
    return this;
  }
  eachChild(cb: (child: any, index: number) => any, ctx?: any) { this._children.slice().forEach((c, i) => cb.call(ctx, c, i)); return this; }
  traverse(cb: (el: any) => any, ctx?: any) {
    for (const child of this._children.slice()) if (!cb.call(ctx, child) && child.isGroup) child.traverse(cb, ctx);
    return this;
  }
  addSelfToZr(zr: any) { super.addSelfToZr(zr); for (const c of this._children) c.addSelfToZr(zr); }
  removeSelfFromZr() { super.removeSelfFromZr(); for (const c of this._children) c.removeSelfFromZr(); }
  getBoundingRect(includeChildren?: any[]): BoundingRect {
    let rect: BoundingRect = null;
    for (const child of includeChildren || this._children) {
      if (child.ignore || child.invisible) continue;
      const box = child.getBoundingRect();
      if (!box) continue;
      const local = child.needLocalTransform() ? box.clone().applyTransform(child.getLocalTransform([])) : box;
      if (rect) rect.union(local); else rect = local.clone();
    }
    return rect || new BoundingRect(0, 0, 0, 0);
  }
}
Object.assign(Group.prototype, { type: 'group', isGroup: true });

const ANIMATED_STYLE = new Set(['shadowBlur', 'shadowOffsetX', 'shadowOffsetY', 'shadowColor', 'opacity', 'blend',
  'fill', 'stroke', 'strokePercent', 'fillOpacity', 'strokeOpacity', 'lineDashOffset', 'lineWidth', 'miterLimit',
  'x', 'y', 'width', 'height', 'sx', 'sy', 'sWidth', 'sHeight',
  'borderColor', 'borderWidth', 'backgroundColor', 'borderRadius', 'textShadowColor', 'textShadowBlur', 'textShadowOffsetX', 'textShadowOffsetY']);

export class Displayable extends Element {
  style: any;
  invisible: boolean; z: number; z2: number; zlevel: number; culling: boolean; cursor: string; rectHover: boolean;
  progressive: boolean; incremental: any; ignoreHover: any;
  protected _rect: BoundingRect;
  protected _init(props?: any) {
    this.useStyle(this.getDefaultStyle?.() || {});
    if (props) this.attr(props);
  }
  getDefaultStyle(): any { return null; }
  protected stateGroups() { return ['style']; }
  canAnimateStyle(key: string) { return ANIMATED_STYLE.has(key); }
  attrKV(key: string, value: any) {
    if (key !== 'style') super.attrKV(key, value);
    else if (!this.style) this.useStyle(value);
    else this.setStyle(value);
  }
  useStyle(style: any) { this.style = style ? { ...style } : {}; this.dirtyStyle(); }
  createStyle(style?: any) { return { ...style }; }
  setStyle(key: any, value?: any): this {
    if (typeof key === 'string') this.style[key] = value; else extend(this.style, key);
    this.dirtyStyle();
    return this;
  }
  dirtyStyle(_noRedraw?: boolean) { this.__dirty |= STYLE; this._rect = null; this.markRedraw(); }
  styleChanged() { return !!(this.__dirty & STYLE); }
  contain(x: number, y: number) { return this.rectContain(x, y); }
  rectContain(x: number, y: number) { const p = this.transformCoordToLocal(x, y); return this.getBoundingRect().contain(p[0], p[1]); }
  traverse(cb: (el: any) => any, ctx?: any) { cb.call(ctx, this); }
  shouldBePainted() { return true; }
  /** The area it may touch when drawn, shadow included. */
  getPaintRect(): BoundingRect {
    const s = this.style, rect = this.getBoundingRect().clone();
    if (this.transform) rect.applyTransform(this.transform);
    if (s.shadowBlur || s.shadowOffsetX || s.shadowOffsetY) {
      rect.width += (s.shadowBlur || 0) * 2 + Math.abs(s.shadowOffsetX || 0); rect.height += (s.shadowBlur || 0) * 2 + Math.abs(s.shadowOffsetY || 0);
      rect.x = Math.min(rect.x, rect.x + (s.shadowOffsetX || 0) - (s.shadowBlur || 0)); rect.y = Math.min(rect.y, rect.y + (s.shadowOffsetY || 0) - (s.shadowBlur || 0));
    }
    return rect;
  }
}
Object.assign(Displayable.prototype, { type: 'displayable', invisible: false, z: 0, z2: 0, zlevel: 0, culling: false, cursor: 'pointer', rectHover: false, progressive: false, incremental: false });

export class Path extends Displayable {
  shape: any; path: PathProxy;
  strokeContainThreshold: number; segmentIgnoreThreshold: number; subPixelOptimize: boolean; autoBatch: boolean;
  /** While it turns from another shape into its own, and how far that is; see morph.ts. */
  morphing: boolean; morphed: number;
  /** Drawn in its place while other shapes join into it. */
  pieces: Path[];
  /** Keeps it out of transitions between charts. */
  disableMorphing: boolean;
  private strokeRect: BoundingRect;
  protected _init(props?: any) {
    this.shape = this.getDefaultShape();
    this.useStyle(this.getDefaultStyle?.() || {});
    if (props) this.attr(props);
  }
  getDefaultShape(): any { return {}; }
  protected stateGroups() { return ['style', 'shape']; }
  buildPath(_ctx: any, _shape: any, _inBatch?: boolean) {}
  attrKV(key: string, value: any) { if (key === 'shape') this.setShape(value); else super.attrKV(key, value); }
  setShape(key: any, value?: any): this {
    if (typeof key === 'string') this.shape[key] = value; else extend(this.shape, key);
    this.dirtyShape();
    return this;
  }
  dirtyShape() { this.__dirty |= SHAPE; this._rect = null; this.path = null; this.markRedraw(); }
  shapeChanged() { return !!(this.__dirty & SHAPE); }
  createPathProxy() { this.path = new PathProxy(); }
  getUpdatedPathProxy(_inBatch?: boolean) { return this.getPath(); }
  getPath(): PathProxy {
    if (!this.path) { this.createPathProxy(); this.buildPath(this.path, this.shape, false); }
    return this.path;
  }
  /** Shapes are black by default; a style that says `fill: undefined` asks for none. */
  getFill() { const { style } = this, { fill } = style; return fill === undefined && !hasOwn(style, 'fill') ? '#000' : fill; }
  hasFill() { const fill = this.getFill(); return fill != null && fill !== 'none'; }
  hasStroke() { const s = this.style; return s.stroke != null && s.stroke !== 'none' && !(s.lineWidth <= 0); }
  getInsideTextFill() {
    const fill = this.getFill();
    if (fill === 'none') return DARK_LABEL;
    if (isString(fill)) { const l = lum(fill, 0); return l > 0.5 ? DARK_LABEL : l > 0.2 ? LIGHTER_LABEL : LIGHT_LABEL; }
    return fill ? LIGHT_LABEL : DARK_LABEL;
  }
  getInsideTextStroke(textFill?: string) {
    const fill = this.getFill();
    if (isString(fill) && !!this.__zr?.isDarkMode() === lum(textFill, 0) < DARK_MODE_THRESHOLD) return fill;
  }
  /** The bounds of the shape without its outline. Simple shapes know them without a path. */
  measure(): BoundingRect { return this.getPath().getBoundingRect(); }
  getBoundingRect(): BoundingRect {
    let fresh = false;
    if (!this._rect) { this._rect = this.measure(); fresh = true; }
    if (!this.hasStroke() || (this.path && !this.path.len())) return this._rect;
    if (fresh || this.__dirty || !this.strokeRect) {
      const scale = this.style.strokeNoScale ? this.getLineScale() : 1;
      let w = this.style.lineWidth ?? 1;
      if (!this.hasFill()) w = Math.max(w, this.strokeContainThreshold);
      this.strokeRect = this._rect.clone();
      if (scale > 1e-10) this.strokeRect.expand(w / scale / 2);
    }
    return this.strokeRect;
  }
  contain(x: number, y: number) {
    const [px, py] = this.transformCoordToLocal(x, y);
    if (!this.getBoundingRect().contain(px, py)) return false;
    const path = this.getPath().setScale(this.getLineScale()), s = this.style;
    if (this.hasStroke()) {
      const scale = s.strokeNoScale ? this.getLineScale() : 1;
      let w = s.lineWidth ?? 1;
      if (scale > 1e-10) {
        if (!this.hasFill()) w = Math.max(w, this.strokeContainThreshold);
        if (path.containStroke(px, py, w / scale)) return true;
      }
    }
    return this.hasFill() && path.containFill(px, py);
  }
  animateShape(loop?: boolean) { return this.animate('shape', loop); }
  addSelfToZr(zr: any) { super.addSelfToZr(zr); if (this.pieces) for (const piece of this.pieces) piece.addSelfToZr(zr); }
  removeSelfFromZr() { super.removeSelfFromZr(); if (this.pieces) for (const piece of this.pieces) piece.removeSelfFromZr(); }

  static extend(proto: any): any {
    class Sub extends Path {
      getDefaultStyle() { return clone(proto.style); }
      getDefaultShape() { return clone(proto.shape) || {}; }
      constructor(opts?: any) { super(opts); proto.init?.call(this, opts); }
    }
    for (const key in proto) if (typeof proto[key] === 'function' || key === 'type') (Sub.prototype as any)[key] = proto[key];
    return Sub;
  }
}
Object.assign(Path.prototype, {
  type: 'path', strokeContainThreshold: 5, segmentIgnoreThreshold: 0, subPixelOptimize: false, autoBatch: false, morphing: false, pieces: null, disableMorphing: false,
});
