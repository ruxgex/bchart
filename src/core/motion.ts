// How long and how things move, from the animation options.
import { isFunction } from '../util/util.ts';
import type { AnimateConfig } from '../render/element.ts';
import type { Motion } from '../render/reconcile.ts';

type Kind = 'enter' | 'update' | 'leave';

/** Null when the model does not animate. */
export function animationConfig(kind: Kind, model: any, dataIndex?: number, options?: any, delayParams?: any): AnimateConfig {
  if (!model?.isAnimationEnabled?.()) return null;
  let duration: any, easing: any, delay: any;
  if (options) {
    duration = options.duration ?? 200;
    easing = options.easing ?? 'cubicOut';
    delay = 0;
  } else {
    const suffix = kind === 'update' ? 'Update' : '';
    duration = model.getShallow('animationDuration' + suffix);
    easing = model.getShallow('animationEasing' + suffix);
    delay = model.getShallow('animationDelay' + suffix);
  }
  // The action that caused an update can say how it should look; dragging a zoom does not animate, for instance.
  const override = model.ecModel?.getUpdatePayload?.()?.animation;
  if (override) {
    if (override.duration != null) duration = override.duration;
    if (override.easing != null) easing = override.easing;
    if (override.delay != null) delay = override.delay;
  }
  if (isFunction(delay)) delay = delay(dataIndex, delayParams);
  if (isFunction(duration)) duration = duration(dataIndex);
  return { duration: duration || 0, delay: delay || 0, easing };
}

/** Elements hold their final values until the first frame, so labels can be laid out before that. */
const moving = (config: AnimateConfig) => config && config.duration > 0 ? { ...config, setToFinal: true } : null;
export const REMOVAL = {};

export function motionOf(model: any): Motion {
  if (!model?.isAnimationEnabled?.()) return undefined;
  const index = (el: any) => el.ec?.dataIndex;
  // Most elements share one timing; it is only worked out per element when it depends on the item.
  const cached: Partial<Record<Kind, AnimateConfig>> = {};
  const suffixed = (kind: Kind) => kind === 'update' ? 'Update' : '';
  const varies = (kind: Kind) => ['animationDuration', 'animationDelay'].some(name => isFunction(model.getShallow(name + suffixed(kind))));
  const perItem = { enter: varies('enter'), update: varies('update') };
  const config = (kind: 'enter' | 'update', el: any) => {
    if (perItem[kind]) return moving(animationConfig(kind, model, index(el), null, model.getAnimationDelayParams?.(el, index(el))));
    if (!(kind in cached)) cached[kind] = moving(animationConfig(kind, model));
    return cached[kind];
  };
  const payload = model.ecModel?.getUpdatePayload?.();
  return {
    labels: model.mainType === 'series',
    restyle: (!payload || payload.newOption != null) && !!model.isUniversalTransitionEnabled?.(),
    enter: el => config('enter', el),
    update: el => config('update', el),
    leave() {
      if (!('leave' in cached)) {
        const leaving = animationConfig('leave', model, null, REMOVAL);
        cached.leave = leaving.duration > 0 ? leaving : null;
      }
      return cached.leave;
    },
  };
}

// ---- the functions custom series and extensions use

function animate(kind: Kind, el: any, props: any, model: any, dataIndex: any, done: any, during?: any) {
  let isFrom = false, removal: any;
  if (isFunction(dataIndex)) { during = done; done = dataIndex; dataIndex = null; }
  else if (dataIndex && typeof dataIndex === 'object') {
    ({ cb: done, during, isFrom, removeOpt: removal, dataIndex } = dataIndex);
  }
  const leaving = kind === 'leave';
  if (!leaving) el.stopAnimation('leave');
  const config = animationConfig(kind, model, dataIndex, leaving ? removal || {} : null, model?.getAnimationDelayParams?.(el, dataIndex));
  if (config && config.duration > 0) {
    const options = { ...config, done, during, force: !!done || !!during, setToFinal: !leaving, scope: kind };
    if (isFrom) el.animateFrom(props, options);
    else el.animateTo(props, options);
  } else {
    el.stopAnimation();
    if (!isFrom) el.attr(props);
    during?.(1);
    done?.();
  }
}
export const updateProps = (el: any, props: any, model?: any, dataIndex?: any, done?: any, during?: any) => animate('update', el, props, model, dataIndex, done, during);
export const initProps = (el: any, props: any, model?: any, dataIndex?: any, done?: any, during?: any) => animate('enter', el, props, model, dataIndex, done, during);
export function removeElement(el: any, props: any, model?: any, dataIndex?: any, done?: any, during?: any) {
  if (!el.__zr || el.__leaving) { done?.(); return; }
  el.__leaving = true;
  animate('leave', el, props, model, dataIndex, done, during);
}
