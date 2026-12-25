// Style sheets for charts that leave a server as SVG text: what moves becomes keyframes, and what reacts to the
// pointer gets a `:hover` rule.
import { encodeCSS, hasOwn, isString } from '../util/util.ts';
import type { Animator } from './animation.ts';
import { resolveEasing } from './easing.ts';
import { PathProxy } from './path.ts';

/** Rounds away what nobody sees; `-0` becomes `0`. */
export const rounded = (value: number, scale: number) => { const r = Math.round(value * scale) / scale; return r === 0 ? 0 : r; };
const n3 = (v: number) => rounded(v, 1e3), n4 = (v: number) => rounded(v, 1e4);
type Rule = Record<string, any>;

export class Sheet {
  private known = new Map<string, string>();
  private rules: string[] = [];
  constructor(private id: any) {}
  private count = 0;
  private add(text: string, make: (name: string) => string, kind: string): string {
    const key = kind + text;
    let name = this.known.get(key);
    if (!name) { this.known.set(key, name = `zr${this.id}-${kind}-${this.count++}`); this.rules.push(make(name)); }
    return name;
  }
  /** The class with these declarations, which come as `[property, value]`. */
  className(declarations: [string, any][], pseudo = '') {
    const text = declarations.map(([key, value]) => `${key}:${encodeCSS(value)};`).join('');
    return this.add(text, name => `.${name}${pseudo}{${text}}`, 'cls');
  }
  keyframes(frames: { at: number; rule: Rule }[]) {
    const text = frames.map(({ at, rule }) => `${n3(at * 100)}%{${Object.keys(rule).map(key => `${key}:${encodeCSS(rule[key])};`).join('')}}`).join('');
    return this.add(text, name => `@keyframes ${name}{${text}}`, 'ani');
  }
  toString() {
    if (!this.rules.length) return '';
    const still = this.rules.some(rule => rule[0] === '@') ? `\n@media (prefers-reduced-motion:reduce){[class*="zr${this.id}-cls-"]{animation:none;}}` : '';
    return `<![CDATA[\n${this.rules.join('\n')}${still}\n]]>`;
  }
}

/** From https://easings.net */
const CURVES: Record<string, string> = {
  cubicIn: '0.32,0,0.67,0', cubicOut: '0.33,1,0.68,1', cubicInOut: '0.65,0,0.35,1',
  quadraticIn: '0.11,0,0.5,0', quadraticOut: '0.5,1,0.89,1', quadraticInOut: '0.45,0,0.55,1',
  quarticIn: '0.5,0,0.75,0', quarticOut: '0.25,1,0.5,1', quarticInOut: '0.76,0,0.24,1',
  quinticIn: '0.64,0,0.78,0', quinticOut: '0.22,1,0.36,1', quinticInOut: '0.83,0,0.17,1',
  sinusoidalIn: '0.12,0,0.39,0', sinusoidalOut: '0.61,1,0.88,1', sinusoidalInOut: '0.37,0,0.63,1',
  exponentialIn: '0.7,0,0.84,0', exponentialOut: '0.16,1,0.3,1', exponentialInOut: '0.87,0,0.13,1',
  circularIn: '0.55,0,1,0.45', circularOut: '0,0.55,0.45,1', circularInOut: '0.85,0,0.15,1',
  backIn: '0.36,0,0.66,-0.56', backOut: '0.34,1.56,0.64,1', backInOut: '0.68,-0.6,0.32,1.6',
};
/** An easing in CSS. Bounces are no curve but a list of points, which older browsers do not know: they get the first of the two. */
function timing(easing: any): string[] {
  if (!easing || easing === 'linear') return ['linear'];
  if (isString(easing)) {
    if (hasOwn(CURVES, easing)) return [`cubic-bezier(${CURVES[easing]})`];
    if (/^ease(-in|-out|-in-out)?$|^cubic-bezier\([\d\s.,+-]+\)$/.test(easing)) return [easing];
  }
  const ease = resolveEasing(easing);
  return ease ? ['linear', `linear(${Array.from({ length: 41 }, (_, i) => n3(ease(i / 40))).join()})`] : ['linear'];
}

const PLACING = ['x', 'y', 'scaleX', 'scaleY', 'rotation', 'originX', 'originY', 'skewX', 'skewY', 'anchorX', 'anchorY'];
interface Mover { node: any; animator: Animator }
/** `progress` is how far an animator is at that moment; `curve` leads to the next frame. */
interface Plan { duration: number; delay: number; loop: boolean; curve: string[]; frames: { at: number; curve?: string[]; progress(animator: Animator): number }[] }

const moversOf = (nodes: any[], part: string, names?: string[]): Mover[] => nodes.flatMap(node => node.animators
  .filter((animator: Animator) => (animator.targetName || '') === part && !animator.fromState && (names || animator.names()).some(name => animator.has(name)))
  .map((animator: Animator) => ({ node, animator })));

/** Browsers fill in between keyframes when one curve leads from each to the next; otherwise there have to be many. */
function planOf(movers: Mover[], dense: boolean): Plan {
  const animators = movers.map(({ animator }) => animator), [first] = animators;
  const alike = animators.every(a => a.getMaxTime() === first.getMaxTime() && a.getDelay() === first.getDelay() && a.getLoop() === first.getLoop() && a.easing === first.easing);
  if (alike && !dense) {
    const marks = new Map(animators.flatMap(a => a.marks())), at = Array.from(marks.keys()).sort((a, b) => a - b), curve = timing(first.easing);
    if (at.length <= 2 || curve[0] === 'linear' && curve.length === 1) {
      const frames = at.map((share, i) => ({ at: share, curve: marks.get(at[i + 1]) ? timing(marks.get(at[i + 1])) : undefined, progress: () => share }));
      return { duration: first.getMaxTime(), delay: first.getDelay(), loop: first.getLoop(), curve, frames };
    }
  }
  const delay = Math.min(...animators.map(a => a.getDelay())), duration = Math.max(...animators.map(a => a.getDelay() + a.getMaxTime())) - delay;
  const count = Math.max(8, Math.min(24, Math.ceil(duration / 60)));
  return {
    duration, delay, loop: alike && first.getLoop(), curve: ['linear'],
    frames: Array.from({ length: count + 1 }, (_, i) => ({
      at: i / count,
      progress(a: Animator) {
        const share = Math.max(0, Math.min(1, a.getMaxTime() ? (delay + duration * i / count - a.getDelay()) / a.getMaxTime() : 1)), ease = resolveEasing(a.easing);
        return ease ? ease(share) : share;
      },
    })),
  };
}

/** The place of an element as steps that browsers can blend one by one, which works for a scale of 0 as well. */
function placeSteps(chain: any[], valuesOf: (node: any) => any): string[] {
  const steps: string[] = [];
  for (const node of chain) {
    const own = valuesOf(node), read = (key: string): number => (own && own[key] !== undefined ? own[key] : node[key]) || 0;
    const x = read('x'), y = read('y'), originX = read('originX'), originY = read('originY'), rotation = read('rotation'), scaleX = read('scaleX'), scaleY = read('scaleY'), skewX = read('skewX'), skewY = read('skewY');
    const anchorX = originX + read('anchorX'), anchorY = originY + read('anchorY');
    if (own || x || y || originX || originY) steps.push(`translate(${n3(x + originX)}px,${n3(y + originY)}px)`);
    if (own || rotation) steps.push(`rotate(${n4(-rotation)}rad)`);
    if (skewX || skewY) steps.push(`matrix(1,${n4(Math.tan(-skewY))},${n4(Math.tan(skewX))},1,0,0)`);
    if (own || scaleX !== 1 || scaleY !== 1) steps.push(`scale(${n4(scaleX)},${n4(scaleY)})`);
    if (own || anchorX || anchorY) steps.push(`translate(${n3(-anchorX)}px,${n3(-anchorY)}px)`);
  }
  return steps;
}
const IDLE = new Set(['translate(0px,0px)', 'rotate(0rad)', 'scale(1,1)']);
/** Steps that do nothing in any of the frames are left out. */
function placeTexts(rules: Rule[]) {
  const lists: string[][] = rules.map(rule => rule.transform), needed = lists[0].map((_, i) => lists.some(list => !IDLE.has(list[i])));
  rules.forEach((rule, k) => { rule.transform = lists[k].filter((_, i) => needed[i]).join(' ') || 'none'; });
}

/** Turns the animators of an element into CSS animations. `paint` gives the attributes for a style, `fill` says what holds before and after. */
export function animateWithCSS(el: any, attrs: any, sheet: Sheet, paint: (style: any) => any, fill = 'both') {
  const chain: any[] = [], runs = new Map<string, { plan: Plan; rules: Rule[] }>();
  let moves = false;
  for (let node = el; node; node = node.parent) { chain.unshift(node); moves ||= node.animators.length > 0; }
  if (!moves) return;
  const add = (movers: Mover[], dense: boolean, declare: (valuesOf: (node: any) => any) => Rule, check?: (rules: Rule[], last?: boolean) => boolean | void) => {
    if (!movers.length) return;
    const plan = planOf(movers, dense), look = (least: number) => plan.frames.map(frame => declare(node => {
      let values: any = null;
      for (const mover of movers) if (mover.node === node) values = mover.animator.valuesAt(frame.progress(mover.animator) || least, values || {});
      return values;
    }));
    let rules = look(0);
    // Shapes without any size can have fewer parts, so they are tried with next to none.
    if (check?.(rules) === false) check(rules = look(0.002), true);
    const key = `${plan.duration} ${plan.delay} ${plan.loop} ${plan.curve[0]} ${plan.frames.map(frame => `${frame.at}${frame.curve || ''}`)}`, run = runs.get(key);
    if (run) run.rules.forEach((rule, i) => Object.assign(rule, rules[i])); else runs.set(key, { plan, rules });
  };

  add(moversOf(chain, '', PLACING), false, valuesOf => ({ transform: placeSteps(chain, valuesOf) }), placeTexts);

  // The corners of arcs have to go around the centre, not straight to their new place.
  const shaping = el.buildPath ? moversOf([el], 'shape') : [], turning = shaping.some(({ animator }) => animator.has('startAngle') || animator.has('endAngle'));
  add(shaping, turning, valuesOf => {
    const path = new PathProxy(), shape = Object.assign(Object.create(Object.getPrototypeOf(el.shape)), el.shape, valuesOf(el));
    el.buildPath(path, shape, false);
    return { d: `path("${path.toSVG(4, true, turning) || 'M0 0'}")` };
  }, (rules, last) => {
    const commands = rules.map(rule => rule.d.replace(/[^A-Za-z]/g, '')), end = rules[rules.length - 1];
    if (commands.some(text => text !== commands[0])) {
      if (!last) return false;
      // Outlines that are too different for the browser fade in instead.
      rules.forEach((rule, i) => { delete rule.d; rule.opacity = n3(i / (rules.length - 1)); });
    } else if (end.d === `path("${attrs.d}")`) delete end.d;
  });

  // The style of a text is the one of all its lines.
  const styled = el.parent?.type === 'text' ? el.parent : el;
  add(moversOf([styled], 'style'), false, valuesOf => {
    const values = valuesOf(styled), style = Object.assign(Object.create(Object.getPrototypeOf(el.style)), el.style);
    for (const key in values) if (styled === el || key === 'opacity' || el.type === 'tspan') style[key] = values[key];
    return paint(style);
  }, rules => {
    const last = rules[rules.length - 1];
    for (const key of Object.keys(last)) {
      if (rules.every(rule => rule[key] === last[key])) for (const rule of rules) delete rule[key];
      else {
        for (const rule of rules) rule[key] ??= /opacity$|width$/.test(key) ? 1 : /offset$/.test(key) ? 0 : 'none';
      }
    }
  });

  const names: string[][] = [];
  for (const { plan: { duration, delay, loop, curve, frames }, rules } of runs.values()) {
    const list = frames.map(({ at, curve: next }, i) => ({ at, rule: next && Object.keys(rules[i]).length ? { ...rules[i], 'animation-timing-function': next[next.length - 1] } : rules[i] })).filter(({ rule }) => Object.keys(rule).length);
    if (!list.length) continue;
    const name = sheet.keyframes(list);
    names.push(curve.map(text => [name, n4(duration / 1e3) + 's', text, delay && n4(delay / 1e3) + 's', loop && 'infinite', fill].filter(Boolean).join(' ')));
  }
  if (!names.length) return;
  const versions = Array.from({ length: Math.max(...names.map(list => list.length)) }, (_, k) => names.map(list => list[Math.min(k, list.length - 1)]).join());
  addClass(attrs, sheet.className(versions.map(text => ['animation', text])));
}

/** Items get another colour under the pointer; what does not react lets it through. */
export function hoverWithCSS(el: any, attrs: any, sheet: Sheet, paint: (style: any) => any) {
  let hoverable = false;
  for (let node = el; node; node = node.parent) {
    if (node.silent) { attrs['pointer-events'] = 'none'; return; }
    hoverable ||= node.hoverable;
  }
  const rule: [string, any][] = [['cursor', el.cursor || 'pointer']];
  if (hoverable) {
    el.prepareStates();
    const state = el.stateProxy?.('emphasis', ['emphasis']) || el.states.emphasis;
    if (state?.style) {
      const now = paint(Object.assign(Object.create(Object.getPrototypeOf(el.style)), el.style, state.style));
      for (const key in now) if (now[key] != null && now[key] !== attrs[key]) rule.push([key, now[key]]);
    }
  }
  addClass(attrs, sheet.className(rule, ':hover'));
}
const addClass = (attrs: any, name: string) => { attrs.class = attrs.class ? `${attrs.class} ${name}` : name; };
