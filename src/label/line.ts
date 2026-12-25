// Lines that lead from an element to its label.
import { defaultLineState } from '../core/states.ts';
import { Path } from '../render/element.ts';
import { matrix, Point } from '../render/geom.ts';
import { STATES, type LabelModels } from './style.ts';

class GuideLine extends Path {
  getDefaultShape() { return { points: null as number[][], smooth: 0 }; }
  buildPath(ctx: any, { points, smooth }: any) {
    if (!points) return;
    const [a, b, c] = points;
    ctx.moveTo(a[0], a[1]);
    const before = c && Math.hypot(b[0] - a[0], b[1] - a[1]), after = c && Math.hypot(c[0] - b[0], c[1] - b[1]);
    if (smooth > 0 && before && after) {
      // Rounds the corner over a share of the shorter side.
      const cut = Math.min(before, after) * smooth, on = (to: number[], length: number) => [b[0] + (to[0] - b[0]) * cut / length, b[1] + (to[1] - b[1]) * cut / length];
      const p = on(a, before), q = on(c, after), mx = (p[0] + q[0]) / 2, my = (p[1] + q[1]) / 2;
      ctx.bezierCurveTo(p[0], p[1], p[0], p[1], mx, my);
      ctx.bezierCurveTo(q[0], q[1], q[0], q[1], c[0], c[1]);
    }
    else for (let i = 1; i < points.length; i++) ctx.lineTo(points[i][0], points[i][1]);
  }
}
GuideLine.prototype.type = 'polyline';

const smoothness = (model: any) => { const smooth = model.get('smooth'); return smooth === true ? 0.3 : Math.max(+smooth, 0) || 0; };

/** Gives a labelled element its line, styled by the `labelLine` options. Its points are set separately. */
export function setGuideLine(el: any, models: LabelModels, fallback?: any) {
  const label = el.getTextContent();
  let line = el.getTextGuideLine();
  if (!label) {
    el.removeTextGuideLine();
    return;
  }
  const { normal } = models, wanted = normal.get('show'), shown = wanted && !label.ignore;
  const hidden = (state: typeof STATES[number]) => {
    if (!(models[state].get('show') ?? wanted)) return true;
    label.prepareStates();
    return label.states[state]?.ignore ?? label.ignore;
  };
  if (!shown && STATES.every(hidden)) {
    if (line) line.ignore = true;
    return;
  }
  if (!line) {
    line = new GuideLine();
    el.setTextGuideLine(line);
    if (el.stateProxy) line.stateProxy = defaultLineState;
  }
  line.ignore = !shown;
  line.shape.smooth = smoothness(normal);
  line.useStyle({ ...fallback, ...normal.getModel('lineStyle').getLineStyle(), fill: null });
  line.buildStates = () => {
    for (const name of STATES) {
      const state = line.ensureState(name);
      state.ignore = hidden(name);
      state.shape = { ...state.shape, smooth: smoothness(models[name]) };
      state.style = models[name].getModel('lineStyle').getLineStyle();
    }
  };
  el.textGuideLineConfig = { ...el.textGuideLineConfig, showAbove: normal.get('showAbove') || false };
}

const SIDES = {
  top: (r: any) => [r.x + r.width / 2, r.y, 0, -1], right: (r: any) => [r.x + r.width, r.y + r.height / 2, 1, 0],
  bottom: (r: any) => [r.x + r.width / 2, r.y + r.height, 0, 1], left: (r: any) => [r.x, r.y + r.height / 2, -1, 0],
};
/** Connects the side of the label that is closest to the element. */
export function connectLabel(el: any, model: any) {
  const line = el.getTextGuideLine(), label = el.getTextContent();
  if (!label || !line) return;
  const { candidates, anchor } = el.textGuideLineConfig || {} as any, reach = model.get('length2') || 0;
  const rect = label.getBoundingRect().clone(), at = label.getComputedTransform(), host = el.getComputedTransform();
  if (at) rect.applyTransform(at);
  const inverse = host && matrix.invert([], host);
  let points = [[0, 0], [0, 0], [0, 0]], least = Infinity;
  for (const side of candidates || ['top', 'right', 'bottom', 'left']) {
    const [x, y, dx, dy] = SIDES[side as keyof typeof SIDES](rect), turn = new Point(x + dx * reach, y + dy * reach).transform(inverse);
    let start: { x: number; y: number }, distance: number;
    if (anchor) {
      start = anchor;
      distance = Math.hypot(anchor.x - turn.x, anchor.y - turn.y);
    }
    else if (el.getPath) {
      start = el.getPath().nearest(turn.x, turn.y);
      distance = Math.hypot(start.x - turn.x, start.y - turn.y);
    }
    else {
      const box = el.getBoundingRect();
      start = { x: Math.min(Math.max(turn.x, box.x), box.x + box.width), y: Math.min(Math.max(turn.y, box.y), box.y + box.height) };
      distance = Math.hypot(start.x - turn.x, start.y - turn.y);
    }
    if (distance >= least) continue;
    least = distance;
    const from = new Point(start.x, start.y).transform(host);
    points = [[from.x, from.y], [x + dx * reach, y + dy * reach], [x, y]];
  }
  limitTurnAngle(points, model.get('minTurnAngle'));
  line.setShape({ points });
}

/** Slides the corner along the line's second part until `angle` is satisfied; `shift` says how far from the foot of the first point. */
function moveCorner(points: number[][], shift: (distance: number, ux: number, uy: number) => number) {
  const [a, b, c] = points, dx = c[0] - b[0], dy = c[1] - b[1], length = Math.hypot(dx, dy), ux = dx / length, uy = dy / length;
  const along = (a[0] - b[0]) * ux + (a[1] - b[1]) * uy;
  const distance = Math.hypot(b[0] + ux * along - a[0], b[1] + uy * along - a[1]), to = along + shift(distance, ux, uy);
  if (to === to) points[1] = to < 0 ? b.slice() : to > length ? c.slice() : [b[0] + ux * to, b[1] + uy * to];
}
const usable = (angle: number) => angle > 0 && angle <= 180;
const unit = (from: number[], to: number[]) => { const x = to[0] - from[0], y = to[1] - from[1], length = Math.hypot(x, y); return length < 1e-3 ? null : [x / length, y / length]; };

/** Keeps the bend of the line from being sharper than `least` degrees. */
export function limitTurnAngle(points: number[][], least: number) {
  if (!usable(least)) return;
  const angle = least / 180 * Math.PI, back = unit(points[1], points[0]), on = unit(points[1], points[2]);
  if (!back || !on || Math.cos(angle) >= back[0] * on[0] + back[1] * on[1]) return;
  moveCorner(points, distance => distance / Math.tan(Math.PI - angle));
}
/** Keeps the line from leaving a surface further than `most` degrees from its normal. */
export function limitSurfaceAngle(points: number[][], normal: { x: number; y: number }, most: number) {
  if (!usable(most)) return;
  const angle = most / 180 * Math.PI, out = unit(points[0], points[1]), on = unit(points[1], points[2]);
  if (!out || !on || out[0] * normal.x + out[1] * normal.y >= Math.cos(angle)) return;
  const bend = Math.acos(on[0] * normal.x + on[1] * normal.y) - angle;
  if (bend >= 0) points[1] = points[2].slice();
  else moveCorner(points, distance => distance / Math.tan(-bend));
}
