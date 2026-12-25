// Replaces the elements of a group by freshly built ones and animates between the two.
//
// Views build a complete new element tree on every update. An element that has the same `key`, `type`
// and `kind` as a previous one starts from where that one is now and moves to its own values; the
// others enter as described by `el.enter` or leave as described by `el.leave`.

import { isFunction, type Dict } from '../util/util.ts';
import { TRANSFORM_KEYS, type AnimateConfig } from './element.ts';

export interface Motion {
  /** Each returns null to apply the change at once. */
  enter(el: any): AnimateConfig;
  update(el: any): AnimateConfig;
  /** Null removes the element without fading it out. */
  leave(el: any): AnimateConfig;
  /** New labels fade in. */
  labels?: boolean;
  /** All style values glide to their new value, not just those an element names. */
  restyle?: boolean;
}
export const STILL: Motion = { enter: () => null, update: () => null, leave: () => null };

const FADE = { style: { opacity: 0 } };

const different = (a: any, b: any): boolean => {
  if (a === b) return false;
  if (a == null || b == null || typeof a !== 'object' || typeof b !== 'object') return !(a !== a && b !== b);
  if (a.length !== b.length || a.length === undefined) return true;
  for (let i = 0; i < a.length; i++) if (different(a[i], b[i])) return true;
  return false;
};
const comparable = (a: any, b: any): boolean => typeof a === typeof b && (typeof a === 'number' || (!!a && !!b && typeof a === 'object' && a.length === b.length && a.length > 0));

/** Makes `next` continue from the current look of `old`. */
function takeOver(old: any, next: any, config: AnimateConfig, motion: Motion) {
  old.__next = next;
  next.__taken = true;
  if (next.takeOver) next.takeOver(old, config);
  else if (config) {
    const from: any = {};
    let changed = false;
    for (const key of TRANSFORM_KEYS) {
      if (next[key] !== old[key]) {
        from[key] = old[key];
        changed = true;
      }
    }
    if (next.shape && old.shape) {
      const shape: any = {};
      let reshaped = false;
      for (const key in next.shape) {
        const a = old.shape[key], b = next.shape[key];
        if (different(a, b) && comparable(a, b)) {
          shape[key] = a;
          reshaped = true;
        }
      }
      if (reshaped) {
        from.shape = shape;
        changed = true;
      }
    }
    const styles: string[] = motion.restyle && old.style ? Object.keys(old.style).filter(key => next.canAnimateStyle(key)) : next.animateStyle;
    if (styles && next.style && old.style) {
      const style: any = {};
      let restyled = false;
      for (const key of styles) {
        const a = old.style[key], b = next.style[key];
        if (a != null && b != null && a !== b) {
          style[key] = a;
          restyled = true;
        }
      }
      if (restyled) {
        from.style = style;
        changed = true;
      }
    }
    if (changed) next.animateFrom(from, config);
    else config.done?.();
  } else next.afterTakeOver?.(old);

  carryLabel(old, next, config, motion.labels);
  const clip = next.getClipPath?.(), oldClip = old.getClipPath?.();
  if (clip) {
    if (oldClip && oldClip.type === clip.type) takeOver(oldClip, clip, config, motion);
    else clip.enter = null;
  }
  if (old.currentStates.length && !next.currentStates.length) next.useStates(old.currentStates, true);
  if (old.hoverState && !next.hoverState) next.hoverState = old.hoverState;
  if (old.heldBy) next.heldBy |= old.heldBy;
  if (old.selected) next.selected = true;
  if (old.dragging) next.dragging = true;
}

/** Labels that carry their own position glide along, as do their guide lines. */
function carryLabel(old: any, next: any, config: AnimateConfig, labels: boolean) {
  const before = old.getTextContent?.(), lineBefore = old.getTextGuideLine?.();
  if (!before || before.ignore) {
    if (config) enterLabel(next, config, labels);
    return;
  }
  // Labels may still be moved by the `labelLayout` option, see label/manager.ts.
  const { x, y } = old.textConfig?.position == null ? before : before.innerTransformable, points = lineBefore?.ignore ? null : lineBefore?.shape.points;
  next.labelBefore = { x, y, rotation: before.rotation, points };
  if (!config) return;
  const label = next.getTextContent?.(), line = next.getTextGuideLine?.();
  if (label && !label.ignore && !next.placesLabel && next.textConfig?.position == null && (label.x !== x || label.y !== y || label.rotation !== before.rotation)) label.animateFrom({ x, y, rotation: before.rotation }, config);
  if (label?.takeOver) label.takeOver(before, config);
  if (line && points && !line.ignore && different(line.shape.points, points) && comparable(line.shape.points, points)) line.animateFrom({ shape: { points } }, config);
}
/** New labels fade in, unless they count up to their value; lines to them are drawn from the element on. */
function enterLabel(el: any, config: AnimateConfig, labels: boolean) {
  const label = el.getTextContent?.(), line = el.getTextGuideLine?.();
  if (label?.enter) label.enter(config);
  else if (label && labels && !label.ignore && !el.disableLabelAnimation) label.animateFrom({ style: { opacity: 0 } }, config);
  if (line && labels && !line.ignore) line.animateFrom({ style: { strokePercent: 0 } }, config);
}

function start(el: any, motion: Motion) {
  const clip = el.getClipPath?.();
  if (clip?.enter) {
    const config = motion.enter(el);
    if (config) isFunction(clip.enter) ? clip.enter(config) : clip.animateFrom(clip.enter, config);
  }
  if (el.enter) {
    const config = motion.enter(el);
    if (config) isFunction(el.enter) ? el.enter(config) : el.animateFrom(el.enter, config);
    else el.skipEnter?.();
  }
  if (el.getTextContent?.()) {
    const config = motion.enter(el);
    if (config) enterLabel(el, config, motion.labels);
  }
  if (el.isGroup) for (const child of el.childrenRef()) start(child, motion);
}

function dismiss(el: any, parent: any, motion: Motion): boolean {
  const config = motion.leave(el);
  if (!config || el.leave === null || el.ignore || el.invisible) return false;
  if (el.__leaving) return true;
  el.__leaving = true;
  el.silent = true;
  el.stopAnimation();
  const target = el.leave || FADE;
  const gone = () => parent.remove(el);
  const parts: any[] = [];
  if (el.isGroup) el.traverse((child: any) => { child.silent = true; if (!child.isGroup) parts.push(child); else if (child.leave) child.animateTo(child.leave, { ...config }); });
  else parts.push(el);
  for (const part of parts) {
    if (part.fadesLabel) part.getTextContent()?.animateTo(FADE, { ...config }); else part.removeTextContent();
    part.removeTextGuideLine();
  }
  if (!parts.length) return false;
  let left = parts.length;
  if (el.isGroup && el.leave) el.animateTo(el.leave, { ...config });
  for (const part of parts) {
    if (part.style && part.style.opacity == null && target.style?.opacity != null) part.style.opacity = 1;
    part.animateTo(part.leave || (el.isGroup ? FADE : target), { ...config, done: () => { if (--left === 0) gone(); }, aborted: () => { if (--left === 0) gone(); } });
  }
  return true;
}

/** Gives keyless elements an identity: their type and position among siblings of that type. */
function identify(children: any[]): Map<string, any> {
  const out = new Map<string, any>(), counts: Dict<number> = {};
  for (const child of children) {
    if (child.__leaving) continue;
    let key = child.key;
    if (key == null) {
      const n = counts[child.type] = (counts[child.type] || 0) + 1;
      key = `\0${child.type}${n}`;
    }
    if (out.has(key)) key = `${key}\0${out.size}`;
    out.set(key, child);
  }
  return out;
}

export function reconcile(parent: any, nextChildren: any[], motion: Motion = STILL) {
  const before: any[] = parent.childrenRef().slice();
  const old = identify(before), fresh = identify(nextChildren);
  const result: any[] = [];
  const reused = new Set<any>();

  fresh.forEach((next, key) => {
    const previous = old.get(key);
    result.push(next);
    if (previous === next) {
      reused.add(previous);
      return;
    }
    if (previous && previous.type === next.type && previous.kind === next.kind) {
      reused.add(previous);
      if (next.isGroup) {
        takeOver(previous, next, motion.update(next), motion);
        const children = next.children();
        next.removeAll();
        // The previous children move into the new group first, so that they can fade out there.
        const oldChildren = previous.children();
        previous.removeAll();
        for (const child of oldChildren) next.add(child);
        reconcile(next, children, motion);
      } else takeOver(previous, next, motion.update(next), motion);
    } else start(next, motion);
  });

  const leaving: { el: any; after: any }[] = [];
  let last: any = null;
  for (const child of before) {
    if (reused.has(child)) {
      last = child.__next || child;
      continue;
    }
    if (child.__leaving || dismiss(child, parent, motion)) leaving.push({ el: child, after: last });
  }
  // Elements that leave stay behind the one they followed.
  const following = new Map<any, any[]>();
  for (const { el, after } of leaving) {
    const list = following.get(after);
    if (list) list.push(el); else following.set(after, [el]);
  }
  const order: any[] = following.get(null) || [];
  for (const child of result) {
    order.push(child);
    const list = following.get(child);
    if (list) order.push(...list);
  }
  parent.setChildren(order);
}
