// What happens to elements once a view has drawn them: their place in the drawing order, and their states.
import { applyStates } from './states.ts';

/** Labels go above everything that comes before them. */
export function lift(el: any, z: number, zlevel: number, top: number): number {
  if (el.ignoreModelZ) return top;
  const text = el.getTextContent(), line = el.getTextGuideLine();
  if (el.isGroup) for (const child of el.childrenRef()) top = Math.max(lift(child, z, zlevel, top), top);
  else {
    el.z = z;
    el.zlevel = zlevel;
    top = Math.max(el.z2 || 0, top);
  }
  if (text) {
    text.z = z;
    text.zlevel = zlevel;
    if (isFinite(top)) text.z2 = top + 2;
  }
  if (line) {
    line.z = z;
    line.zlevel = zlevel;
    if (isFinite(top)) line.z2 = top + (el.textGuideLineConfig?.showAbove ? 1 : -1);
  }
  return top;
}

/** How changes between states are animated. */
function transitionOf(model: any): any {
  const timing = model.getModel('stateAnimation'), duration = timing.get('duration');
  return duration > 0 && model.isAnimationEnabled() ? { duration, delay: timing.get('delay'), easing: timing.get('easing') } : null;
}
function rest(el: any, transition: any) {
  if ((!el.states.emphasis && !el.buildStates) || el.__leaving) return;
  if (el.stateBefore) {
    el.useStates(el.stateBefore, true);
    el.stateBefore = null;
  }
  applyStates(el);
  if (transition) for (const part of [el, el.getTextContent(), el.getTextGuideLine()]) if (part) part.stateTransition = transition;
}

export function settle(model: any, view: any) {
  if (!model.preventAutoZ) lift(view.group, model.get('z') || 0, model.get('zlevel') || 0, -Infinity);
  const transition = transitionOf(model);
  view.eachRendered((el: any) => rest(el, transition));
}
/** The same for a single element that joins what is on screen. */
export function settleElement(model: any, el: any) {
  lift(el, model.get('z') || 0, model.get('zlevel') || 0, -Infinity);
  rest(el, transitionOf(model));
}
