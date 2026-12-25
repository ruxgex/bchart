// Marks that run along the lines of a series, such as planes along their routes.
import { isArray, isFunction } from '../../util/util.ts';
import { curve } from '../../render/geom.ts';
import { createSymbol } from '../../render/symbol.ts';

const STRETCHED = new Set(['line', 'rect', 'roundRect']);
interface Track { length: number; at(t: number): { x: number; y: number; dx: number; dy: number } }

/** A straight line or a curve with one control point. */
function bend([a, b, c]: number[][]): Track {
  const [cx, cy] = c || [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2], { quadraticAt, quadraticDerivativeAt } = curve;
  return {
    length: Math.hypot(cx - a[0], cy - a[1]) + Math.hypot(b[0] - cx, b[1] - cy),
    at: t => ({ x: quadraticAt(a[0], cx, b[0], t), y: quadraticAt(a[1], cy, b[1], t), dx: quadraticDerivativeAt(a[0], cx, b[0], t), dy: quadraticDerivativeAt(a[1], cy, b[1], t) }),
  };
}
function chain(points: number[][]): Track {
  const lengths = [0];
  for (let i = 1; i < points.length; i++) lengths.push(lengths[i - 1] + Math.hypot(points[i][0] - points[i - 1][0], points[i][1] - points[i - 1][1]));
  const length = lengths[lengths.length - 1];
  return length ? {
    length,
    at(t) {
      const target = t * length;
      let lo = 0, hi = points.length - 2;
      while (lo < hi) { const middle = (lo + hi + 1) >> 1; if (lengths[middle] <= target) lo = middle; else hi = middle - 1; }
      const [x0, y0] = points[lo], [x1, y1] = points[lo + 1], p = (target - lengths[lo]) / (lengths[lo + 1] - lengths[lo] || 1);
      return { x: x0 + (x1 - x0) * p, y: y0 + (y1 - y0) * p, dx: x1 - x0, dy: y1 - y0 };
    },
  } : null;
}

/** Builds the mark that runs along line `i`, or returns null when the options ask for none. */
export function buildTraveller(data: any, i: number, model: any, points: number[][], polyline: boolean): any {
  const type = model.get('symbol'), wanted = model.get('symbolSize'), size: number[] = isArray(wanted) ? wanted : [wanted, wanted];
  const color = model.get('color') || data.getItemVisual(i, 'style')?.stroke, el: any = createSymbol(type, -0.5, -0.5, 1, 1, color), track = polyline ? chain(points) : bend(points);
  if (!el || !track) return null;
  el.key = 'traveller';
  el.leave = null;
  el.z2 = 100;
  el.culling = true;
  el.setStyle('shadowColor', color);
  el.setStyle(model.getItemStyle(['color']));
  el.scaleX = size[0];
  el.scaleY = size[1];
  el.setColor(color);
  el.ignore = true;

  const loop = model.get('loop'), back = model.get('roundTrip'), speed = model.get('constantSpeed'), delay = model.get('delay');
  const period = speed > 0 ? track.length / speed * 1000 : model.get('period') * 1000;
  el.look = [period, loop, back, type];
  /** How far it is: up to 1 on the way, up to 2 on the way back. */
  el.travelled = 0;
  let before: number, x = 0, y = 0;
  const place = () => {
    const { travelled } = el, there = travelled <= 1, t = there ? travelled : 2 - travelled, at = track.at(t);
    let nextX = at.x, nextY = at.y;
    // Marks shaped like a line grow into the trail they leave between two frames.
    if (STRETCHED.has(type) && !polyline) {
      if (before !== undefined && before < travelled) {
        el.scaleY = Math.hypot(nextX - x, nextY - y) * 1.05;
        if (t === 1) { nextX = (x + nextX) / 2; nextY = (y + nextY) / 2; }
      } else el.scaleY = before === 1 ? 2 * Math.hypot(points[0][0] - nextX, points[0][1] - nextY) : size[1];
    }
    before = travelled;
    el.ignore = false;
    el.x = x = nextX;
    el.y = y = nextY;
    el.rotation = -Math.atan2(there ? at.dy : -at.dy, there ? at.dx : -at.dx) - Math.PI / 2;
    el.markRedraw();
  };
  const run = (wait: number) => {
    if (!(period > 0)) return;
    const animator = el.animate('', loop).when(back ? period * 2 : period, { travelled: back ? 2 : 1 }).delay(wait).during(place);
    if (!loop) animator.done(() => el.parent?.remove(el));
    animator.start();
  };
  run(isFunction(delay) ? delay(i) : delay ?? i / data.count() * period / 3);
  el.takeOver = (old: any) => {
    if (!(old.travelled > 0)) return;
    el.stopAnimation();
    el.travelled = 0;
    run(-old.look[0] * old.travelled * (period / old.look[0]));
    el.travelled = old.travelled;
    place();
  };
  return el;
}
