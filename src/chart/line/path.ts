// The path of a line series and of the area below it.
import { Path } from '../../render/element.ts';
import { curve } from '../../render/geom.ts';
import { CMD } from '../../render/path.ts';
import { missing } from '../helper/points.ts';

type Points = ArrayLike<number>;
type Step = false | 'start' | 'end' | 'middle';
interface Look { smooth: number; monotone: string; connectNulls: boolean }

/** Turns points into steps. `base` is 0 when the base axis is horizontal, `reference` tells which points exist. */
export function stepPoints(points: Points, reference: Points, base: number, step: Step, connectNulls: boolean): Points {
  if (connectNulls) {
    const kept: number[] = [], source = reference || points;
    for (let i = 0; i < points.length; i += 2) if (!missing(source[i], source[i + 1])) kept.push(points[i], points[i + 1]);
    points = kept;
  }
  const out: number[] = [];
  const corner = (along: number, value: number) => { if (base === 0) out.push(along, value); else out.push(value, along); };
  for (let i = 0; i < points.length - 2; i += 2) {
    const a = points[i + base], av = points[i + 1 - base], b = points[i + 2 + base], bv = points[i + 3 - base];
    out.push(points[i], points[i + 1]);
    if (step === 'end') corner(b, av);
    else if (step === 'middle') { corner((a + b) / 2, av); corner((a + b) / 2, bv); }
    else corner(a, bv);
  }
  const n = points.length;
  if (n) out.push(points[n - 2], points[n - 1]);
  return out;
}

/** Draws from `start` until a gap, and returns how many points that took. */
function segment(ctx: any, p: Points, start: number, count: number, total: number, dir: 1 | -1, { smooth, monotone, connectNulls }: Look): number {
  let px: number, py: number, c0x: number, c0y: number, at = start, k = 0;
  for (; k < count; k++) {
    if (at >= total || at < 0) break;
    let x = p[at * 2], y = p[at * 2 + 1];
    if (missing(x, y)) {
      if (!connectNulls) break;
      at += dir;
      continue;
    }
    if (at === start) {
      if (dir > 0) ctx.moveTo(x, y); else ctx.lineTo(x, y);
      c0x = x;
      c0y = y;
    } else {
      let dx = x - px, dy = y - py;
      if (dx * dx + dy * dy < 0.5) { at += dir; continue; }
      if (!(smooth > 0)) ctx.lineTo(x, y);
      else {
        let next = at + dir, nx = p[next * 2], ny = p[next * 2 + 1];
        while (nx === x && ny === y && k < count) {
          k++;
          next += dir;
          at += dir;
          nx = p[next * 2];
          ny = p[next * 2 + 1];
        }
        let ahead = k + 1;
        if (connectNulls) while (missing(nx, ny) && ahead < count) { ahead++; next += dir; nx = p[next * 2]; ny = p[next * 2 + 1]; }
        let c1x = x, c1y = y, n0x: number, n0y: number;
        if (ahead < count && !missing(nx, ny)) {
          const vx = nx - px, vy = ny - py, before = [x - px, y - py], after = [nx - x, ny - y];
          if (monotone === 'x' || monotone === 'y') {
            const d = monotone === 'x' ? 0 : 1, sign = (d ? vy : vx) > 0 ? 1 : -1, back = sign * Math.abs(before[d]) * smooth, forth = sign * Math.abs(after[d]) * smooth;
            c1x = d ? x : x - back; c1y = d ? y - back : y;
            n0x = d ? x : x + forth; n0y = d ? y + forth : y;
          } else {
            const lb = Math.sqrt(before[0] ** 2 + before[1] ** 2), la = Math.sqrt(after[0] ** 2 + after[1] ** 2), ratio = la / (la + lb);
            const within = (v: number, a: number, b: number) => Math.max(Math.min(v, Math.max(a, b)), Math.min(a, b));
            n0x = within(x + vx * smooth * ratio, nx, x);
            n0y = within(y + vy * smooth * ratio, ny, y);
            // Keeping the handles inside the neighbours shortens one side, so the other follows.
            c1x = within(x - (n0x - x) * lb / la, px, x);
            c1y = within(y - (n0y - y) * lb / la, py, y);
            n0x = x + (x - c1x) * la / lb;
            n0y = y + (y - c1y) * la / lb;
          }
        }
        ctx.bezierCurveTo(c0x, c0y, c1x, c1y, x, y);
        c0x = n0x;
        c0y = n0y;
      }
    }
    px = x;
    py = y;
    at += dir;
  }
  return k;
}
/** The stretch of points left once gaps at both ends are dropped. */
function bounds(p: Points, trim: boolean): [number, number] {
  let from = 0, to = p.length / 2;
  if (trim) {
    while (to > 0 && missing(p[to * 2 - 2], p[to * 2 - 1])) to--;
    while (from < to && missing(p[from * 2], p[from * 2 + 1])) from++;
  }
  return [from, to];
}

/** Where a curve that starts and ends on different sides of `value` crosses it. */
function crossing(p0: number, p1: number, p2: number, p3: number, value: number): number {
  if ((p0 - value) * (p3 - value) > 0) return null;
  let lo = 0, hi = 1;
  for (let i = 0; i < 24; i++) {
    const mid = (lo + hi) / 2;
    if ((curve.cubicAt(p0, p1, p2, p3, mid) - value) * (p0 - value) > 0) lo = mid; else hi = mid;
  }
  return (lo + hi) / 2;
}

export class LinePath extends Path {
  getDefaultStyle() { return { stroke: '#000', fill: null as any }; }
  getDefaultShape() { return { points: [], step: false, base: 0, smooth: 0, monotone: null, connectNulls: false }; }
  buildPath(ctx: any, s: any) {
    const p = s.step ? stepPoints(s.points, null, s.base, s.step, s.connectNulls) : s.points;
    let [i, end] = bounds(p, s.connectNulls);
    while (i < end) i += segment(ctx, p, i, end, end, 1, s) + 1;
  }
  /** Where the line crosses a coordinate; used by the label that follows its end. */
  pointOn(at: number, horizontal: boolean): number[] {
    const d = this.getPath().data;
    let x = 0, y = 0;
    const pair = (other: number) => horizontal ? [at, other] : [other, at];
    for (let i = 0; i < d.length;) {
      const cmd = d[i++];
      if (cmd === CMD.M) { x = d[i++]; y = d[i++]; continue; }
      if (cmd === CMD.L) {
        const x1 = d[i++], y1 = d[i++], t = horizontal ? (at - x) / (x1 - x) : (at - y) / (y1 - y);
        if (t >= 0 && t <= 1) return pair(horizontal ? (y1 - y) * t + y : (x1 - x) * t + x);
        x = x1;
        y = y1;
        continue;
      }
      if (cmd !== CMD.C) break;
      const [ax, ay, bx, by, x1, y1] = d.slice(i, i += 6);
      const t = horizontal ? crossing(x, ax, bx, x1, at) : crossing(y, ay, by, y1, at);
      if (t != null) return pair(horizontal ? curve.cubicAt(y, ay, by, y1, t) : curve.cubicAt(x, ax, bx, x1, t));
      x = x1;
      y = y1;
    }
    return null;
  }
}
LinePath.prototype.type = 'ec-polyline';

export class AreaPath extends Path {
  getDefaultShape() { return { points: [], below: [], step: false, base: 0, smooth: 0, belowSmooth: 0, monotone: null, connectNulls: false }; }
  buildPath(ctx: any, s: any) {
    let p = s.points, q = s.below;
    if (s.step) {
      q = stepPoints(q, p, s.base, s.step, s.connectNulls);
      p = stepPoints(p, null, s.base, s.step, s.connectNulls);
    }
    let [i, end] = bounds(p, s.connectNulls);
    while (i < end) {
      const k = segment(ctx, p, i, end, end, 1, s);
      segment(ctx, q, i + k - 1, k, end, -1, { smooth: s.belowSmooth, monotone: s.monotone, connectNulls: s.connectNulls });
      i += k + 1;
      ctx.closePath();
    }
  }
}
AreaPath.prototype.type = 'ec-polygon';
