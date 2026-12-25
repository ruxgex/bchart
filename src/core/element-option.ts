// Elements described by plain options, as custom series and the graphic component use them.
// They stay in place between updates: an option changes what it mentions and leaves the rest.

import { extend, hasOwn, isArray, type Dict } from '../util/util.ts';
import { COLORS } from '../model/theme.ts';
import { copyValue } from '../render/animation.ts';
import { Displayable, Group, Path, TRANSFORM_KEYS, type AnimateConfig } from '../render/element.ts';
import { CompoundPath, ZImage, getShapeClass, makePath } from '../render/shapes.ts';
import { Text } from '../render/text.ts';
import { animationConfig } from './motion.ts';

/** What is remembered about an element that was made from an option. */
interface Own {
  type?: string;
  /** What it was made from; when that changes, a new element is needed. */
  path?: string; image?: any;
  info?: any; option?: any;
  during?: (api: any) => void;
  leaveTo?: any;
  /** The values keyframes have overwritten. */
  before?: any;
}
export const ownOf = (el: any): Own => el.own || (el.own = {});

const pathData = (shape: any): string => shape && (shape.pathData || shape.d);

function shapeOf(type: string): any {
  const Shape = getShapeClass(type);
  if (!Shape) throw new Error(`graphic type "${type}" can not be found.`);
  return Shape;
}
export function makeElement(option: any): any {
  const { type, shape, style } = option;
  let el: any;
  if (type === 'path') {
    const rect = shape?.width != null && shape.height != null ? { x: shape.x || 0, y: shape.y || 0, width: shape.width, height: shape.height } : null;
    el = makePath(pathData(shape) || '', null, rect, shape?.layout || 'center');
  } else if (type === 'image') el = new ZImage({});
  else if (type === 'text') el = new Text({});
  else if (type === 'group') el = new Group();
  else if (type === 'compoundPath') {
    if (!shape?.paths) throw new Error('shape.paths must be specified in compoundPath');
    el = new CompoundPath({ shape: { paths: shape.paths.map((part: any) => part.type === 'path' ? makePath(pathData(part.shape) || '', part, null) : new (shapeOf(part.type))()) } });
  } else el = new (shapeOf(type))();
  const own = ownOf(el);
  own.type = type;
  if (type === 'path') own.path = pathData(shape);
  if (type === 'image') own.image = style?.image;
  return el;
}
/** Whether an option asks for something an existing element cannot turn into. */
export function needsNewElement(el: any, option: any): boolean {
  const own = ownOf(el), { type, shape, style } = option;
  if (type == null) return false;
  if (type !== own.type) return true;
  if (type === 'path') return !!shape && (hasOwn(shape, 'pathData') || hasOwn(shape, 'd')) && pathData(shape) !== own.path;
  return type === 'image' && !!style && hasOwn(style, 'image') && style.image !== own.image;
}

// ---- transitions

const LEGACY_TRANSFORMS: Dict<string[]> = { position: ['x', 'y'], scale: ['scaleX', 'scaleY'], origin: ['originX', 'originY'] };
const PARTS = ['shape', 'extra'];
const FLAGS = ['silent', 'ignore', 'invisible', 'autoBatch'];
const NESTED = new Set(['style', 'shape', 'extra']);

const listed = (transition: any): string[] => transition == null ? [] : isArray(transition) ? transition : [transition];
export const moves = (transition: any, key: string) => transition === 'all' || listed(transition).includes(key);
const pick = (source: any, names: string[]) => { const out: any = {}; for (const name of names) out[name] = source[name]; return out; };
function copied(source: any) { const out: any = {}; for (const key of Object.keys(source)) out[key] = copyValue(source[key]); return out; }
const numeric = (next: any, now: any) => typeof next === 'object' && next ? next !== now : next != null && isFinite(next);

/** What a `during` callback gets to work with. */
function duringApi(el: any) {
  const setter = (part: string, dirty: string) => function (this: any, key: string, value: any) {
    (el[part] || (el[part] = {}))[key] = value;
    el[dirty]?.();
    return this;
  };
  return {
    setTransform(key: string, value: number) { el[key] = value; return this; }, getTransform: (key: string) => el[key],
    setShape: setter('shape', 'dirtyShape'), getShape: (key: string) => el.shape?.[key],
    setStyle: setter('style', 'dirtyStyle'), getStyle: (key: string) => el.style?.[key],
    setExtra: setter('extra', 'markRedraw'), getExtra: (key: string) => el.extra?.[key],
  };
}
function timing(kind: 'enter' | 'update' | 'leave', el: any, option: any, model: any, dataIndex: number): AnimateConfig {
  const config: AnimateConfig = { ...animationConfig(kind, model, dataIndex), ...option?.[`${kind}Animation`] }, { during } = ownOf(el);
  if (config.duration > 0) {
    // A later option may bring another callback; the animation of the previous one then goes on without.
    if (during) { const api = duringApi(el); config.during = () => { if (ownOf(el).during === during) during(api); }; }
    config.setToFinal = true;
    config.scope = kind;
  }
  return config;
}
/** Gathers `enterFrom` or `leaveTo` of the option itself and of its style, shape and extra. */
function gather(option: any, name: string, out?: any): any {
  if (option[name]) extend(out ||= {}, option[name]);
  for (const part of NESTED) if (option[part]?.[name]) (out ||= {})[part] = { ...out?.[part], ...option[part][name] };
  return out;
}

export function applyOption(el: any, option: any, model: any, { dataIndex = 0, fresh = false, clearStyle = false } = {}) {
  const { style, transition } = option, own = ownOf(el), animated = model.isAnimationEnabled(), to: any = {}, from: any = {};
  own.during = option.during;
  for (const name of Object.keys(LEGACY_TRANSFORMS)) if (option[name]) LEGACY_TRANSFORMS[name].forEach((key, k) => { to[key] = option[name][k]; });
  for (const key of TRANSFORM_KEYS) if (option[key] != null) to[key] = option[key];
  if (el.type === 'compound') {
    option.shape?.paths?.forEach((part: any, i: number) => { if (part.shape) el.shape.paths[i]?.setShape(copied(part.shape)); });
    el.dirtyShape();
  } else for (const part of PARTS) if (option[part]) to[part] = copied(option[part]);

  if (animated && !fresh) {
    for (const key of transition === 'all' ? TRANSFORM_KEYS : listed(transition)) if (!NESTED.has(key)) from[key] = el[key];
    for (const part of PARTS) {
      const next = option[part], now = el[part];
      if (!next || !now) continue;
      if (next.transition) from[part] = next.transition === 'all' ? { ...now } : pick(now, listed(next.transition));
      else if (moves(transition, part)) from[part] = pick(now, Object.keys(now).filter(key => numeric(next[key], now[key])));
    }
    if (style && el.style) {
      if (style.transition && style.transition !== 'all') from.style = pick(el.style, listed(style.transition));
      else if (style.transition || moves(transition, 'style')) from.style = pick(el.style, Object.keys(style).filter(key => el.canAnimateStyle(key)));
    }
  }

  if (style && !el.isGroup) {
    if (clearStyle) {
      el.useStyle({});
      for (const animator of el.animators) if (animator.targetName === 'style') animator.changeTarget(el.style);
    }
    el.setStyle(style);
  }
  el.attr(to);
  for (const flag of FLAGS) if (hasOwn(option, flag)) el[flag] = option[flag];

  if (animated) {
    const start = fresh ? gather(option, 'enterFrom') : from, config = timing(fresh ? 'enter' : 'update', el, option, model, dataIndex);
    if (start && config.duration > 0) el.animateFrom(start, config);
  }
  keepLeaveTo(el, option);
}
export function keepLeaveTo(el: any, option: any) { const own = ownOf(el); own.leaveTo = gather(option, 'leaveTo', own.leaveTo); }

/** Takes an element away, by way of its `leaveTo` values if it has any. */
export function dismissElement(el: any, option: any, model: any) {
  const { parent } = el, { leaveTo } = ownOf(el), gone = () => { parent?.remove(el); };
  if (!leaveTo) { gone(); return; }
  el.__leaving = true;
  el.animateTo(leaveTo, { ...timing('update', el, option, model, 0), ...option?.leaveAnimation, done: gone, aborted: gone });
}

export function stopKeyframes(el: any) {
  const own = ownOf(el);
  el.stopAnimation('keyframe');
  if (own.before) el.attr(own.before);
  own.before = null;
}
export function runKeyframes(el: any, animation: any, model: any) {
  if (!animation || !model.isAnimationEnabled()) return;
  if (isArray(animation)) { for (const one of animation) runKeyframes(el, one, model); return; }
  const duration = animation.duration ?? animationConfig('enter', model, 0)?.duration;
  if (!animation.keyframes || !duration) return;
  const frames = animation.keyframes.slice().sort((a: any, b: any) => a.percent - b.percent), own = ownOf(el), before = own.before || (own.before = {});
  for (const part of ['', ...NESTED]) {
    const target = part ? el[part] : el;
    if (!target) continue;
    let animator: any = null;
    for (const frame of frames) {
      const values = part ? frame[part] : frame;
      const names = values ? Object.keys(values).filter(key => part || (key !== 'percent' && key !== 'easing' && !NESTED.has(key))) : [];
      if (!names.length) continue;
      if (!animator) { animator = el.animate(part, animation.loop); animator.scope = 'keyframe'; }
      for (const other of el.animators.slice()) if (other !== animator && other.targetName === animator.targetName) other.stopTracks(names);
      const saved = part ? before[part] || (before[part] = {}) : before;
      for (const name of names) if (!hasOwn(saved, name)) saved[name] = target[name];
      animator.whenWithKeys(duration * frame.percent, values, names, frame.easing);
    }
    animator?.delay(animation.delay || 0).duration(duration).start(animation.easing);
  }
}

// ---- styles from before ECharts 5, where the style of an element also described its text

const FONT_KEYS = ['fontStyle', 'fontWeight', 'fontSize', 'fontFamily'];
/** Names of box values in the text style, and what they were called in the style of the element. */
const BOX_NAMES: Dict<string> = {
  lineWidth: 'textStrokeWidth', align: 'textAlign', verticalAlign: 'textVerticalAlign', lineHeight: 'textLineHeight', width: 'textWidth', height: 'textHeight',
  backgroundColor: 'textBackgroundColor', padding: 'textPadding', borderColor: 'textBorderColor', borderWidth: 'textBorderWidth', borderRadius: 'textBorderRadius',
  shadowColor: 'textBoxShadowColor', shadowBlur: 'textBoxShadowBlur', shadowOffsetX: 'textBoxShadowOffsetX', shadowOffsetY: 'textBoxShadowOffsetY',
};
const CONFIG_NAMES: Dict<string> = { position: 'textPosition', offset: 'textOffset', rotation: 'textRotation', distance: 'textDistance' };

export const isLegacyStyle = (style: any, type: string, hasContent: boolean, hasConfig: boolean): boolean =>
  !!style && (!!style.legacy || (style.legacy !== false && !hasContent && !hasConfig && type !== 'tspan' && (type === 'text' || hasOwn(style, 'text'))));

function readBox(out: any, source: any) {
  if (!source) return;
  if (source.textFont) source.font = source.textFont;
  for (const name of Object.keys(BOX_NAMES)) if (hasOwn(source, BOX_NAMES[name])) out[name] = source[BOX_NAMES[name]];
}
export function fromLegacyStyle(style: any, type: string, normal: boolean): { textConfig?: any; textContent?: any } {
  let text: any = style, out: any = {};
  if (type !== 'text') {
    text = {};
    for (const [name, old] of [['text', 'text'], ['rich', 'rich'], ['fill', 'textFill'], ['stroke', 'textStroke'], ...FONT_KEYS.map(key => [key, key])]) if (hasOwn(style, old)) text[name] = style[old];
    const textConfig: any = normal ? { position: 'inside' } : {};
    for (const name of Object.keys(CONFIG_NAMES)) if (hasOwn(style, CONFIG_NAMES[name])) textConfig[name] = style[CONFIG_NAMES[name]];
    out = { textConfig, textContent: { type: 'text', style: text, silent: true } };
  }
  readBox(text, style);
  for (const name of Object.keys(text.rich || {})) readBox(text.rich[name], text.rich[name]);
  return out;
}

function writeBox(out: any, text: any) {
  if (!text) return;
  if (hasOwn(text, 'fill')) out.textFill = text.fill;
  if (hasOwn(text, 'stroke')) out.textStroke = text.stroke;
  for (const key of ['font', ...FONT_KEYS, 'textShadowColor', 'textShadowBlur', 'textShadowOffsetX', 'textShadowOffsetY']) if (hasOwn(text, key)) out[key] = text[key];
  for (const name of Object.keys(BOX_NAMES)) if (hasOwn(text, name)) out[BOX_NAMES[name]] = text[name];
}
/** What `api.style()` returns: the style of an item together with that of its label. */
export function toLegacyStyle(style: any, text: any, config: any): any {
  const out = style;
  out.textPosition = out.textPosition || config.position || 'inside';
  for (const name of ['offset', 'rotation', 'distance']) if (config[name] != null) out[CONFIG_NAMES[name]] = config[name];
  const host = style.fill || COLORS.neutral99;
  writeBox(out, text);
  const plain = out.textFill == null;
  if (out.textPosition.indexOf('inside') >= 0) {
    if (plain) {
      out.textFill = config.insideFill || COLORS.neutral00;
      out.textStroke = out.textStroke || config.insideStroke || host;
      if (out.textStrokeWidth == null) out.textStrokeWidth = 2;
    }
  } else {
    if (plain) out.textFill = style.fill || config.outsideFill || COLORS.neutral00;
    if (!out.textStroke && config.outsideStroke) out.textStroke = config.outsideStroke;
  }
  out.text = text.text;
  out.rich = text.rich;
  for (const name of Object.keys(text.rich || {})) writeBox(text.rich[name], text.rich[name]);
  return out;
}

/** Copies how an element looks onto the one that replaces it. */
export function copyLook(from: any, to: any) {
  to.copyTransform(from);
  if (!(from instanceof Displayable) || !(to instanceof Displayable)) return;
  to.setStyle((from as any).style);
  for (const key of ['z', 'z2', 'zlevel', 'invisible', 'ignore']) (to as any)[key] = (from as any)[key];
  if (from instanceof Path && to instanceof Path) to.setShape(from.shape);
}
