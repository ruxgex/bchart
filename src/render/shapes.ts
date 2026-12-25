// Built-in shapes. Geometry matches zrender's so option-driven shapes look identical.
import { extend, isArray } from '../util/util.ts';
import { Displayable, Path } from './element.ts';
import { BoundingRect, curve, subPixelOptimizeLine, subPixelOptimizeRect } from './geom.ts';
import { parsePathData, PathProxy } from './path.ts';

type Ctx = CanvasRenderingContext2D | PathProxy | any;
const { cos, sin, PI, min, max, abs, sqrt, atan2, acos } = Math;

function define(type: string, shape: () => any, build: (this: any, ctx: Ctx, s: any, inBatch?: boolean) => void, extra?: any): any {
  const C = class extends Path {
    getDefaultShape() { return shape(); }
  };
  (C.prototype as any).type = type;
  (C.prototype as any).buildPath = build;
  if (extra) for (const key of Object.keys(extra)) (C.prototype as any)[key] = extra[key];
  return C;
}
/** Bounds of a box, or those of the path if something about it is odd. */
export function boxBounds(el: any, x: number, y: number, width: number, height: number): BoundingRect {
  return isFinite(x + y + width + height) && !el.morphing ? new BoundingRect(x, y, width, height) : Path.prototype.measure.call(el);
}
const LINE_STYLE = { getDefaultStyle: () => ({ stroke: '#000', fill: null as string }) };

export const Circle = define('circle', () => ({ cx: 0, cy: 0, r: 0 }), (ctx, s) => {
  ctx.moveTo(s.cx + s.r, s.cy);
  ctx.arc(s.cx, s.cy, max(s.r, 0), 0, PI * 2);
}, { measure(this: any) { const { cx, cy, r } = this.shape; return r >= 0 ? boxBounds(this, cx - r, cy - r, r * 2, r * 2) : Path.prototype.measure.call(this); } });

export const Ellipse = define('ellipse', () => ({ cx: 0, cy: 0, rx: 0, ry: 0 }), (ctx, s) => {
  const k = 0.5522848, x = s.cx, y = s.cy, a = s.rx, b = s.ry, ox = a * k, oy = b * k;
  ctx.moveTo(x - a, y);
  ctx.bezierCurveTo(x - a, y - oy, x - ox, y - b, x, y - b);
  ctx.bezierCurveTo(x + ox, y - b, x + a, y - oy, x + a, y);
  ctx.bezierCurveTo(x + a, y + oy, x + ox, y + b, x, y + b);
  ctx.bezierCurveTo(x - ox, y + b, x - a, y + oy, x - a, y);
  ctx.closePath();
});

export const Ring = define('ring', () => ({ cx: 0, cy: 0, r: 0, r0: 0 }), (ctx, s) => {
  ctx.moveTo(s.cx + s.r, s.cy);
  ctx.arc(s.cx, s.cy, s.r, 0, PI * 2, false);
  ctx.moveTo(s.cx + s.r0, s.cy);
  ctx.arc(s.cx, s.cy, s.r0, 0, PI * 2, true);
});

export const Arc = define('arc', () => ({ cx: 0, cy: 0, r: 0, startAngle: 0, endAngle: PI * 2, clockwise: true }), (ctx, s) => {
  const r = max(s.r, 0);
  ctx.moveTo(cos(s.startAngle) * r + s.cx, sin(s.startAngle) * r + s.cy);
  ctx.arc(s.cx, s.cy, r, s.startAngle, s.endAngle, !s.clockwise);
}, LINE_STYLE);

export function roundRectPath(ctx: Ctx, s: any) {
  let { x, y, width: w, height: h } = s;
  const r = s.r;
  if (w < 0) { x += w; w = -w; }
  if (h < 0) { y += h; h = -h; }
  let r1: number, r2: number, r3: number, r4: number;
  if (typeof r === 'number') r1 = r2 = r3 = r4 = r;
  else if (isArray(r)) {
    if (r.length === 1) r1 = r2 = r3 = r4 = r[0];
    else if (r.length === 2) { r1 = r3 = r[0]; r2 = r4 = r[1]; } else if (r.length === 3) { r1 = r[0]; r2 = r4 = r[1]; r3 = r[2]; } else [r1, r2, r3, r4] = r;
  } else r1 = r2 = r3 = r4 = 0;
  const fit = (a: number, b: number, size: number) => { const total = a + b; return total > size ? [a * size / total, b * size / total] : [a, b]; };
  [r1, r2] = fit(r1, r2, w); [r3, r4] = fit(r3, r4, w); [r2, r3] = fit(r2, r3, h); [r1, r4] = fit(r1, r4, h);
  ctx.moveTo(x + r1, y);
  ctx.lineTo(x + w - r2, y);
  if (r2) ctx.arc(x + w - r2, y + r2, r2, -PI / 2, 0);
  ctx.lineTo(x + w, y + h - r3);
  if (r3) ctx.arc(x + w - r3, y + h - r3, r3, 0, PI / 2);
  ctx.lineTo(x + r4, y + h);
  if (r4) ctx.arc(x + r4, y + h - r4, r4, PI / 2, PI);
  ctx.lineTo(x, y + r1);
  if (r1) ctx.arc(x + r1, y + r1, r1, PI, PI * 1.5);
  ctx.closePath();
}
export const Rect = define('rect', () => ({ x: 0, y: 0, width: 0, height: 0 }), function (ctx, s) {
  let box = s;
  if (this.subPixelOptimize) { box = subPixelOptimizeRect({}, s, this.style); box.r = s.r; }
  if (box.r) roundRectPath(ctx, box);
  else ctx.rect(box.x, box.y, box.width, box.height);
}, {
  isZeroArea(this: any) { return !this.shape.width || !this.shape.height; },
  measure(this: any) { const { x, y, width, height } = this.shape; return this.subPixelOptimize ? Path.prototype.measure.call(this) : boxBounds(this, x, y, width, height); },
});

export const Line = define('line', () => ({ x1: 0, y1: 0, x2: 0, y2: 0, percent: 1 }), function (ctx, s) {
  const { x1, y1, x2, y2 } = this.subPixelOptimize ? subPixelOptimizeLine({}, s, this.style) : s;
  const p = s.percent ?? 1;
  if (p === 0) return;
  ctx.moveTo(x1, y1);
  ctx.lineTo(x1 + (x2 - x1) * p, y1 + (y2 - y1) * p);
}, { ...LINE_STYLE, pointAt(this: any, t: number) { const s = this.shape; return [s.x1 * (1 - t) + s.x2 * t, s.y1 * (1 - t) + s.y2 * t]; } });

export const BezierCurve = define('bezier-curve', () => ({ x1: 0, y1: 0, x2: 0, y2: 0, cpx1: 0, cpy1: 0, percent: 1 }), (ctx, s) => {
  let { x1, y1, x2, y2, cpx1, cpy1, cpx2, cpy2 } = s;
  const p = s.percent ?? 1;
  if (p === 0) return;
  ctx.moveTo(x1, y1);
  if (cpx2 == null || cpy2 == null) {
    if (p < 1) { [, cpx1, x2] = curve.quadraticSubdivide(x1, cpx1, x2, p); [, cpy1, y2] = curve.quadraticSubdivide(y1, cpy1, y2, p); }
    ctx.quadraticCurveTo(cpx1, cpy1, x2, y2);
  } else {
    if (p < 1) { [, cpx1, cpx2, x2] = curve.cubicSubdivide(x1, cpx1, cpx2, x2, p); [, cpy1, cpy2, y2] = curve.cubicSubdivide(y1, cpy1, cpy2, y2, p); }
    ctx.bezierCurveTo(cpx1, cpy1, cpx2, cpy2, x2, y2);
  }
}, {
  ...LINE_STYLE,
  pointAt(this: any, t: number) {
    const s = this.shape;
    return s.cpx2 != null || s.cpy2 != null
      ? [curve.cubicAt(s.x1, s.cpx1, s.cpx2, s.x2, t), curve.cubicAt(s.y1, s.cpy1, s.cpy2, s.y2, t)]
      : [curve.quadraticAt(s.x1, s.cpx1, s.x2, t), curve.quadraticAt(s.y1, s.cpy1, s.y2, t)];
  },
  tangentAt(this: any, t: number) {
    const s = this.shape;
    const v = s.cpx2 != null || s.cpy2 != null
      ? [curve.cubicDerivativeAt(s.x1, s.cpx1, s.cpx2, s.x2, t), curve.cubicDerivativeAt(s.y1, s.cpy1, s.cpy2, s.y2, t)]
      : [curve.quadraticDerivativeAt(s.x1, s.cpx1, s.x2, t), curve.quadraticDerivativeAt(s.y1, s.cpy1, s.y2, t)];
    const l = Math.hypot(v[0], v[1]) || 1;
    return [v[0] / l, v[1] / l];
  },
});

/** Control points for zrender's `smooth` polylines: two per vertex, in drawing order. */
export function smoothBezier(points: number[][], smooth: number, loop?: boolean, constraint?: number[][]): number[][] {
  const cps: number[][] = [], n = points.length;
  let lo: number[], hi: number[];
  if (constraint) {
    lo = [Infinity, Infinity]; hi = [-Infinity, -Infinity];
    for (const p of points.concat(constraint)) for (const i of [0, 1]) { lo[i] = min(lo[i], p[i]); hi[i] = max(hi[i], p[i]); }
  }
  for (let i = 0; i < n; i++) {
    const p = points[i];
    if (!loop && (i === 0 || i === n - 1)) { cps.push([p[0], p[1]]); continue; }
    const prev = points[i ? i - 1 : n - 1], next = points[(i + 1) % n];
    const vx = (next[0] - prev[0]) * smooth, vy = (next[1] - prev[1]) * smooth;
    let d0 = Math.hypot(p[0] - prev[0], p[1] - prev[1]), d1 = Math.hypot(p[0] - next[0], p[1] - next[1]);
    const sum = d0 + d1;
    if (sum) { d0 /= sum; d1 /= sum; }
    const a = [p[0] - vx * d0, p[1] - vy * d0], b = [p[0] + vx * d1, p[1] + vy * d1];
    if (lo) for (const c of [a, b]) for (const k of [0, 1]) c[k] = min(max(c[k], lo[k]), hi[k]);
    cps.push(a, b);
  }
  if (loop) cps.push(cps.shift());
  return cps;
}
function polyPath(ctx: Ctx, s: any, closed: boolean) {
  const points = s.points;
  if (!points || points.length < 2) return;
  ctx.moveTo(points[0][0], points[0][1]);
  if (s.smooth) {
    const cps = smoothBezier(points, s.smooth, closed, s.smoothConstraint), n = points.length;
    for (let i = 0; i < (closed ? n : n - 1); i++) {
      const a = cps[i * 2], b = cps[i * 2 + 1], p = points[(i + 1) % n];
      ctx.bezierCurveTo(a[0], a[1], b[0], b[1], p[0], p[1]);
    }
  } else for (let i = 1; i < points.length; i++) ctx.lineTo(points[i][0], points[i][1]);
  if (closed) ctx.closePath();
}
export const Polygon = define('polygon', () => ({ points: null, smooth: 0, smoothConstraint: null }), (ctx, s) => polyPath(ctx, s, true));
export const Polyline = define('polyline', () => ({ points: null, percent: 1, smooth: 0, smoothConstraint: null }), (ctx, s) => polyPath(ctx, s, false), LINE_STYLE);

export const Sector = define('sector', () => ({ cx: 0, cy: 0, r0: 0, r: 0, startAngle: 0, endAngle: PI * 2, clockwise: true, cornerRadius: 0 }),
  (ctx, s) => sectorPath(ctx, s), { isZeroArea(this: any) { return this.shape.startAngle === this.shape.endAngle || this.shape.r === this.shape.r0; } });

const EPS = 1e-4;
function cornerTangents(x0: number, y0: number, x1: number, y1: number, radius: number, cr: number, clockwise: boolean) {
  const x01 = x0 - x1, y01 = y0 - y1, lo = (clockwise ? cr : -cr) / sqrt(x01 * x01 + y01 * y01);
  const ox = lo * y01, oy = -lo * x01, x11 = x0 + ox, y11 = y0 + oy, x10 = x1 + ox, y10 = y1 + oy;
  const x00 = (x11 + x10) / 2, y00 = (y11 + y10) / 2, dx = x10 - x11, dy = y10 - y11, d2 = dx * dx + dy * dy;
  const r = radius - cr, s = x11 * y10 - x10 * y11, d = (dy < 0 ? -1 : 1) * sqrt(max(0, r * r * d2 - s * s));
  let cx = (s * dy - dx * d) / d2, cy = (-s * dx - dy * d) / d2;
  const cx1 = (s * dy + dx * d) / d2, cy1 = (-s * dx + dy * d) / d2;
  if ((cx - x00) ** 2 + (cy - y00) ** 2 > (cx1 - x00) ** 2 + (cy1 - y00) ** 2) { cx = cx1; cy = cy1; }
  return { cx, cy, x0: -ox, y0: -oy, x1: cx * (radius / r - 1), y1: cy * (radius / r - 1) };
}
function lineIntersect(x0: number, y0: number, x1: number, y1: number, x2: number, y2: number, x3: number, y3: number): number[] {
  const dx10 = x1 - x0, dy10 = y1 - y0, dx32 = x3 - x2, dy32 = y3 - y2;
  let t = dy32 * dx10 - dx32 * dy10;
  if (t * t < EPS) return;
  t = (dx32 * (y0 - y2) - dy32 * (x0 - x2)) / t;
  return [x0 + t * dx10, y0 + t * dy10];
}
export function sectorPath(ctx: Ctx, s: any) {
  let r = max(s.r, 0), r0 = max(s.r0 || 0, 0);
  if (!r && !r0) return;
  if (!r) { r = r0; r0 = 0; }
  if (r0 > r) [r, r0] = [r0, r];
  const { startAngle: a0, endAngle: a1, cx, cy } = s, cw = !!s.clockwise;
  if (isNaN(a0) || isNaN(a1)) return;
  let arc = abs(a1 - a0);
  const mod = arc > PI * 2 ? arc % (PI * 2) : 0;
  if (mod > EPS) arc = mod;
  if (!(r > EPS)) ctx.moveTo(cx, cy);
  else if (arc > PI * 2 - EPS) {
    ctx.moveTo(cx + r * cos(a0), cy + r * sin(a0));
    ctx.arc(cx, cy, r, a0, a1, !cw);
    if (r0 > EPS) { ctx.moveTo(cx + r0 * cos(a1), cy + r0 * sin(a1)); ctx.arc(cx, cy, r0, a1, a0, cw); }
  } else {
    const xrs = r * cos(a0), yrs = r * sin(a0), xire = r0 * cos(a1), yire = r0 * sin(a1), hasArc = arc > EPS;
    let icrStart = 0, icrEnd = 0, ocrStart = 0, ocrEnd = 0, ocrMax = 0, icrMax = 0, limO = 0, limI = 0;
    let xre: number, yre: number, xirs: number, yirs: number;
    if (hasArc) {
      const c = s.cornerRadius;
      if (c) {
        if (isArray(c)) [icrStart, icrEnd, ocrStart, ocrEnd] = c.length === 1 ? [c[0], c[0], 0, 0] : c.length === 2 ? [c[0], c[0], c[1], c[1]] : c.length === 3 ? c.concat(c[2]) : c;
        else icrStart = icrEnd = ocrStart = ocrEnd = c;
      }
      const half = abs(r - r0) / 2;
      limO = ocrMax = max(min(half, ocrStart), min(half, ocrEnd));
      limI = icrMax = max(min(half, icrStart), min(half, icrEnd));
      if (ocrMax > EPS || icrMax > EPS) {
        xre = r * cos(a1); yre = r * sin(a1); xirs = r0 * cos(a0); yirs = r0 * sin(a0);
        if (arc < PI) {
          const it = lineIntersect(xrs, yrs, xirs, yirs, xre, yre, xire, yire);
          if (it) {
            const x0 = xrs - it[0], y0 = yrs - it[1], x1 = xre - it[0], y1 = yre - it[1];
            const a = 1 / sin(acos((x0 * x1 + y0 * y1) / (sqrt(x0 * x0 + y0 * y0) * sqrt(x1 * x1 + y1 * y1))) / 2), b = sqrt(it[0] * it[0] + it[1] * it[1]);
            limO = min(ocrMax, (r - b) / (a + 1));
            limI = min(icrMax, (r0 - b) / (a - 1));
          }
        }
      }
    }
    if (!hasArc) ctx.moveTo(cx + xrs, cy + yrs);
    else if (limO > EPS) {
      const start = min(ocrStart, limO), end = min(ocrEnd, limO);
      const t0 = cornerTangents(xirs, yirs, xrs, yrs, r, start, cw), t1 = cornerTangents(xre, yre, xire, yire, r, end, cw);
      ctx.moveTo(cx + t0.cx + t0.x0, cy + t0.cy + t0.y0);
      if (limO < ocrMax && start === end) ctx.arc(cx + t0.cx, cy + t0.cy, limO, atan2(t0.y0, t0.x0), atan2(t1.y0, t1.x0), !cw);
      else {
        if (start > 0) ctx.arc(cx + t0.cx, cy + t0.cy, start, atan2(t0.y0, t0.x0), atan2(t0.y1, t0.x1), !cw);
        ctx.arc(cx, cy, r, atan2(t0.cy + t0.y1, t0.cx + t0.x1), atan2(t1.cy + t1.y1, t1.cx + t1.x1), !cw);
        if (end > 0) ctx.arc(cx + t1.cx, cy + t1.cy, end, atan2(t1.y1, t1.x1), atan2(t1.y0, t1.x0), !cw);
      }
    } else { ctx.moveTo(cx + xrs, cy + yrs); ctx.arc(cx, cy, r, a0, a1, !cw); }
    if (!(r0 > EPS) || !hasArc) ctx.lineTo(cx + xire, cy + yire);
    else if (limI > EPS) {
      const start = min(icrStart, limI), end = min(icrEnd, limI);
      const t0 = cornerTangents(xire, yire, xre, yre, r0, -end, cw), t1 = cornerTangents(xrs, yrs, xirs, yirs, r0, -start, cw);
      ctx.lineTo(cx + t0.cx + t0.x0, cy + t0.cy + t0.y0);
      if (limI < icrMax && start === end) ctx.arc(cx + t0.cx, cy + t0.cy, limI, atan2(t0.y0, t0.x0), atan2(t1.y0, t1.x0), !cw);
      else {
        if (end > 0) ctx.arc(cx + t0.cx, cy + t0.cy, end, atan2(t0.y0, t0.x0), atan2(t0.y1, t0.x1), !cw);
        ctx.arc(cx, cy, r0, atan2(t0.cy + t0.y1, t0.cx + t0.x1), atan2(t1.cy + t1.y1, t1.cx + t1.x1), cw);
        if (start > 0) ctx.arc(cx + t1.cx, cy + t1.cy, start, atan2(t1.y1, t1.x1), atan2(t1.y0, t1.x0), !cw);
      }
    } else { ctx.lineTo(cx + xire, cy + yire); ctx.arc(cx, cy, r0, a1, a0, cw); }
  }
  ctx.closePath();
}

/** Bar on a polar axis with fully rounded ends. */
export const Sausage = define('sausage', () => ({ cx: 0, cy: 0, r0: 0, r: 0, startAngle: 0, endAngle: PI * 2, clockwise: true }), (ctx, s) => {
  const { cx, cy, endAngle: a1, clockwise } = s, r0 = max(s.r0 || 0, 0), r = max(s.r, 0);
  const dr = (r - r0) * 0.5, rc = r0 + dr, end = PI * 2;
  const ex = cos(a1), ey = sin(a1);
  const lessThanCircle = clockwise ? a1 - s.startAngle < end : s.startAngle - a1 < end;
  // Beyond a full turn only the last one is seen.
  const a0 = lessThanCircle ? s.startAngle : clockwise ? a1 - end : a1 + end;
  if (lessThanCircle) {
    ctx.moveTo(cos(a0) * r0 + cx, sin(a0) * r0 + cy);
    ctx.arc(cos(a0) * rc + cx, sin(a0) * rc + cy, dr, -PI + a0, a0, !clockwise);
  }
  ctx.arc(cx, cy, r, a0, a1, !clockwise);
  ctx.arc(ex * rc + cx, ey * rc + cy, dr, a1 - end, a1 - PI, !clockwise);
  if (r0 !== 0) ctx.arc(cx, cy, r0, a1, a0, clockwise);
});

/** Several paths drawn as one. */
export const CompoundPath = define('compound', () => ({ paths: null }), (ctx, s) => {
  for (const path of s.paths || []) path.buildPath(ctx, path.shape, true);
});

export const Star = define('star', () => ({ cx: 0, cy: 0, n: 3, r: 0 }), (ctx, s) => {
  const { n, cx, cy, r } = s;
  if (!n || n < 2) return;
  const r0 = s.r0 ?? (n > 4 ? r * cos(2 * PI / n) / cos(PI / n) : r / 3);
  for (let i = 0; i < n * 2; i++) { const a = -PI / 2 + i * PI / n, q = i % 2 ? r0 : r; ctx[i ? 'lineTo' : 'moveTo'](cx + q * cos(a), cy + q * sin(a)); }
  ctx.closePath();
});
export const Isogon = define('isogon', () => ({ x: 0, y: 0, r: 0, n: 0 }), (ctx, s) => {
  if (!s.n || s.n < 2) return;
  for (let i = 0; i < s.n; i++) { const a = -PI / 2 + i * 2 * PI / s.n; ctx[i ? 'lineTo' : 'moveTo'](s.x + s.r * cos(a), s.y + s.r * sin(a)); }
  ctx.closePath();
});
export const Heart = define('heart', () => ({ cx: 0, cy: 0, width: 0, height: 0 }), (ctx, { cx: x, cy: y, width: a, height: b }) => {
  ctx.moveTo(x, y);
  ctx.bezierCurveTo(x + a / 2, y - b * 2 / 3, x + a * 2, y + b / 3, x, y + b);
  ctx.bezierCurveTo(x - a * 2, y + b / 3, x - a / 2, y - b * 2 / 3, x, y);
});
export const Droplet = define('droplet', () => ({ cx: 0, cy: 0, width: 0, height: 0 }), (ctx, { cx: x, cy: y, width: a, height: b }) => {
  ctx.moveTo(x, y + a);
  ctx.bezierCurveTo(x + a, y + a, x + a * 1.5, y - a / 3, x, y - b);
  ctx.bezierCurveTo(x - a * 1.5, y - a / 3, x - a, y + a, x, y + a);
  ctx.closePath();
});
export const Rose = define('rose', () => ({ cx: 0, cy: 0, r: [], k: 0, n: 1 }), (ctx, s) => {
  ctx.moveTo(s.cx, s.cy);
  for (const r of s.r) for (let j = 0; j <= 360 * s.n; j++) {
    const q = r * sin(s.k / s.n * j % 360 * PI / 180);
    ctx.lineTo(q * cos(j * PI / 180) + s.cx, q * sin(j * PI / 180) + s.cy);
  }
}, LINE_STYLE);
export const Trochoid = define('trochoid', () => ({ cx: 0, cy: 0, r: 0, r0: 0, d: 0, location: 'out' }), (ctx, s) => {
  const { r: R, r0: r, d, cx, cy } = s, k = s.location === 'out' ? 1 : -1;
  if (s.location && R <= r) return;
  const at = (t: number) => [(R + k * r) * cos(t) - k * d * cos((R / r + k) * t) + cx, (R + k * r) * sin(t) - d * sin((R / r + k) * t) + cy];
  let turns = 1;
  while ((r * turns) % (R + k * r) !== 0 && turns < 1000) turns++;
  const [x, y] = at(0);
  ctx.moveTo(x, y);
  for (let i = 1; i <= r * turns / (R + k * r) * 360; i++) { const p = at(PI / 180 * i); ctx.lineTo(p[0], p[1]); }
}, LINE_STYLE);

export class LinearGradient {
  type = 'linear'; x: number; y: number; x2: number; y2: number; colorStops: any[]; global: boolean;
  constructor(x?: number, y?: number, x2?: number, y2?: number, colorStops?: any[], globalCoord?: boolean) {
    this.x = x ?? 0; this.y = y ?? 0; this.x2 = x2 ?? 1; this.y2 = y2 ?? 0; this.colorStops = colorStops || []; this.global = globalCoord || false;
  }
  addColorStop(offset: number, color: string) { this.colorStops.push({ offset, color }); }
}
export class RadialGradient {
  type = 'radial'; x: number; y: number; r: number; colorStops: any[]; global: boolean;
  constructor(x?: number, y?: number, r?: number, colorStops?: any[], globalCoord?: boolean) {
    this.x = x ?? 0.5; this.y = y ?? 0.5; this.r = r ?? 0.5; this.colorStops = colorStops || []; this.global = globalCoord || false;
  }
  addColorStop(offset: number, color: string) { this.colorStops.push({ offset, color }); }
}
export class Pattern {
  type = 'pattern'; image: any; repeat: string; x = 0; y = 0; rotation = 0; scaleX = 1; scaleY = 1;
  constructor(image: any, repeat: string) { this.image = image; this.repeat = repeat; }
}

const images = new Map<string, any>();
/** What waits for image elements that are still loading. */
const loading = new WeakMap<any, ((image: any) => void)[]>();
/** Loads an image once; `onload` fires again for every element that waits for it. */
export function loadImage(source: any, onload?: (image: any) => void): any {
  if (typeof source !== 'string') {
    if (onload && source?.complete === false && source.addEventListener) {
      let waiting = loading.get(source);
      if (!waiting) {
        loading.set(source, waiting = []);
        source.addEventListener('load', () => { loading.delete(source); for (const cb of waiting) cb(source); }, { once: true });
      }
      waiting.push(onload);
    }
    return source;
  }
  let entry = images.get(source);
  if (!entry) {
    if (typeof Image === 'undefined') return null;
    const image: any = new Image();
    entry = { image, ready: false, waiting: [] };
    images.set(source, entry);
    image.onload = () => { entry.ready = true; for (const cb of entry.waiting.splice(0)) cb(image); };
    image.onerror = () => { entry.waiting.length = 0; };
    if (!/^data:/.test(source)) image.crossOrigin = 'anonymous';
    image.src = source;
    if (image.complete && image.width) entry.ready = true;
  }
  if (!entry.ready && onload) entry.waiting.push(onload);
  return entry.ready ? entry.image : null;
}
export const isImageReady = (image: any) => !!image && (image.width > 0 || image.naturalWidth > 0) && image.height > 0;

export class ZImage extends Displayable {
  __image: any; __imageSrc: string; onload: (image: any) => void;
  private size(dim: 'width' | 'height'): number {
    const s = this.style;
    if (s[dim] != null) return s[dim];
    const image = typeof s.image === 'string' ? this.__image : s.image;
    if (!image) return 0;
    const other = dim === 'width' ? 'height' : 'width';
    return s[other] == null ? image[dim] : image[dim] / image[other] * s[other];
  }
  getWidth() { return this.size('width'); }
  getHeight() { return this.size('height'); }
  getBoundingRect() {
    const s = this.style;
    return this._rect || (this._rect = new BoundingRect(s.x || 0, s.y || 0, this.getWidth(), this.getHeight()));
  }
}
(ZImage.prototype as any).type = 'image';

const shapeClasses: Record<string, any> = {
  circle: Circle, ellipse: Ellipse, sector: Sector, ring: Ring, polygon: Polygon, polyline: Polyline, rect: Rect, line: Line,
  bezierCurve: BezierCurve, arc: Arc, star: Star, isogon: Isogon, heart: Heart, droplet: Droplet, rose: Rose, trochoid: Trochoid,
};
export const registerShape = (name: string, ShapeClass: any) => { shapeClasses[name] = ShapeClass; };
export const getShapeClass = (name: string) => Object.prototype.hasOwnProperty.call(shapeClasses, name) ? shapeClasses[name] : undefined;
export const extendShape = (opts: any) => Path.extend(opts);

/** An element that replays a prepared path; the optional rectangle is where it is fitted. */
export class SVGPath extends Path {
  source: PathProxy;
  buildPath(ctx: any) { this.source?.rebuildPath(ctx); }
  applyTransform(m: number[]) { this.source.transform(m); this.dirtyShape(); }
}
export function pathFromString(data: string, opts?: any): SVGPath {
  const el = new SVGPath();
  el.source = parsePathData(data);
  if (opts) el.attr(opts);
  return el;
}
export function extendPath(data: string, opts?: any): any {
  const source = parsePathData(data);
  const Base = Path.extend({ ...opts });
  return class extends Base {
    source = source.clone();
    buildPath(ctx: any) { this.source.rebuildPath(ctx); }
    applyTransform(m: number[]) { this.source.transform(m); this.dirtyShape(); }
  };
}
export function makePath(data: string, opts?: any, rect?: any, layout?: string): SVGPath {
  const el = pathFromString(data, opts);
  if (rect) resizePath(el, layout === 'center' ? centerGraphic(rect, el.getBoundingRect()) : rect);
  return el;
}
export function makeImage(url: string, rect: any, layout?: string): ZImage {
  const el: ZImage = new ZImage({
    style: { image: url, x: rect.x, y: rect.y, width: rect.width, height: rect.height },
    onload(image: any) { if (layout === 'center') el.setStyle(centerGraphic(rect, { width: image.width, height: image.height })); },
  });
  return el;
}
export function centerGraphic(rect: any, bounding: any) {
  const aspect = bounding.width / bounding.height;
  let width = rect.height * aspect, height: number;
  if (width <= rect.width) height = rect.height; else { width = rect.width; height = width / aspect; }
  return { x: rect.x + rect.width / 2 - width / 2, y: rect.y + rect.height / 2 - height / 2, width, height };
}
export function resizePath(path: any, rect: any) {
  if (!path.applyTransform) return;
  path.applyTransform(path.getBoundingRect().calculateTransform(rect));
}
export function mergePath(paths: any[], opts?: any): SVGPath {
  const el = new SVGPath(opts);
  el.source = new PathProxy();
  for (const path of paths) {
    const proxy = path.getPath().clone();
    const m = path.getComputedTransform();
    if (m) proxy.transform(m);
    for (const value of proxy.data) el.source.data.push(value);
  }
  return el;
}
export function createIcon(icon: string, opts?: any, rect?: any): any {
  const inner = extend({ rectHover: true }, opts) as any;
  inner.style = extend({ strokeNoScale: true }, inner.style);
  rect = rect || { x: -1, y: -1, width: 2, height: 2 };
  if (!icon) return;
  if (icon.indexOf('image://') === 0) {
    inner.style = extend({ ...rect, image: icon.slice(8) }, inner.style);
    return new ZImage(inner);
  }
  return makePath(icon.replace('path://', ''), inner, rect, 'center');
}
