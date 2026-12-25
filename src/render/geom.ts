// Matrices, vectors and rectangles. Matrices are [a, b, c, d, tx, ty].
export type Mat = number[];
export type Vec = number[];
export interface RectLike { x: number; y: number; width: number; height: number }

export const matrix = {
  create: (): Mat => [1, 0, 0, 1, 0, 0],
  identity(out: Mat): Mat { out[0] = 1; out[1] = 0; out[2] = 0; out[3] = 1; out[4] = 0; out[5] = 0; return out; },
  copy(out: Mat, m: Mat): Mat { for (let i = 0; i < 6; i++) out[i] = m[i]; return out; },
  /** `m2` is applied first. */
  mul(out: Mat, m1: Mat, m2: Mat): Mat {
    const a = m1[0] * m2[0] + m1[2] * m2[1], b = m1[1] * m2[0] + m1[3] * m2[1];
    const c = m1[0] * m2[2] + m1[2] * m2[3], d = m1[1] * m2[2] + m1[3] * m2[3];
    const e = m1[0] * m2[4] + m1[2] * m2[5] + m1[4], f = m1[1] * m2[4] + m1[3] * m2[5] + m1[5];
    out[0] = a; out[1] = b; out[2] = c; out[3] = d; out[4] = e; out[5] = f;
    return out;
  },
  translate(out: Mat, a: Mat, v: Vec): Mat { matrix.copy(out, a); out[4] = a[4] + v[0]; out[5] = a[5] + v[1]; return out; },
  rotate(out: Mat, m: Mat, rad: number, pivot: Vec = [0, 0]): Mat {
    const [a, b, c, d, x, y] = m, s = Math.sin(rad), k = Math.cos(rad);
    out[0] = a * k + b * s; out[1] = -a * s + b * k; out[2] = c * k + d * s; out[3] = -c * s + k * d;
    out[4] = k * (x - pivot[0]) + s * (y - pivot[1]) + pivot[0];
    out[5] = k * (y - pivot[1]) - s * (x - pivot[0]) + pivot[1];
    return out;
  },
  scale(out: Mat, m: Mat, v: Vec): Mat {
    out[0] = m[0] * v[0]; out[1] = m[1] * v[1]; out[2] = m[2] * v[0]; out[3] = m[3] * v[1]; out[4] = m[4] * v[0]; out[5] = m[5] * v[1];
    return out;
  },
  invert(out: Mat, m: Mat): Mat {
    const [a, b, c, d, x, y] = m;
    let det = a * d - b * c;
    if (!det) return null;
    det = 1 / det;
    out[0] = d * det; out[1] = -b * det; out[2] = -c * det; out[3] = a * det;
    out[4] = (c * y - d * x) * det; out[5] = (b * x - a * y) * det;
    return out;
  },
  clone: (m: Mat): Mat => m.slice(),
};
/** Places that are not numbers or infinite cannot be painted. */
export const isPlaced = (m: Mat) => !m || Math.abs(m[0] + m[1] + m[2] + m[3] + m[4] + m[5]) < Infinity;
export const isIdentity = (m: Mat) => !m || (m[0] === 1 && !m[1] && !m[2] && m[3] === 1 && !m[4] && !m[5]);

export const vector = {
  create: (x = 0, y = 0): Vec => [x, y],
  copy(out: Vec, v: Vec): Vec { out[0] = v[0]; out[1] = v[1]; return out; },
  clone: (v: Vec): Vec => [v[0], v[1]],
  set(out: Vec, a: number, b: number): Vec { out[0] = a; out[1] = b; return out; },
  add(out: Vec, a: Vec, b: Vec): Vec { out[0] = a[0] + b[0]; out[1] = a[1] + b[1]; return out; },
  scaleAndAdd(out: Vec, a: Vec, b: Vec, k: number): Vec { out[0] = a[0] + b[0] * k; out[1] = a[1] + b[1] * k; return out; },
  sub(out: Vec, a: Vec, b: Vec): Vec { out[0] = a[0] - b[0]; out[1] = a[1] - b[1]; return out; },
  len: (v: Vec) => Math.sqrt(v[0] * v[0] + v[1] * v[1]),
  lenSquare: (v: Vec) => v[0] * v[0] + v[1] * v[1],
  lengthSquare: (v: Vec) => v[0] * v[0] + v[1] * v[1],
  mul(out: Vec, a: Vec, b: Vec): Vec { out[0] = a[0] * b[0]; out[1] = a[1] * b[1]; return out; },
  div(out: Vec, a: Vec, b: Vec): Vec { out[0] = a[0] / b[0]; out[1] = a[1] / b[1]; return out; },
  dot: (a: Vec, b: Vec) => a[0] * b[0] + a[1] * b[1],
  scale(out: Vec, v: Vec, k: number): Vec { out[0] = v[0] * k; out[1] = v[1] * k; return out; },
  normalize(out: Vec, v: Vec): Vec {
    const d = Math.sqrt(v[0] * v[0] + v[1] * v[1]);
    out[0] = d ? v[0] / d : 0; out[1] = d ? v[1] / d : 0;
    return out;
  },
  distance: (a: Vec, b: Vec) => Math.sqrt((a[0] - b[0]) * (a[0] - b[0]) + (a[1] - b[1]) * (a[1] - b[1])),
  distanceSquare: (a: Vec, b: Vec) => (a[0] - b[0]) * (a[0] - b[0]) + (a[1] - b[1]) * (a[1] - b[1]),
  negate(out: Vec, v: Vec): Vec { out[0] = -v[0]; out[1] = -v[1]; return out; },
  lerp(out: Vec, a: Vec, b: Vec, t: number): Vec { out[0] = a[0] + t * (b[0] - a[0]); out[1] = a[1] + t * (b[1] - a[1]); return out; },
  applyTransform(out: Vec, v: Vec, m: Mat): Vec {
    const x = v[0], y = v[1];
    out[0] = m[0] * x + m[2] * y + m[4]; out[1] = m[1] * x + m[3] * y + m[5];
    return out;
  },
  min(out: Vec, a: Vec, b: Vec): Vec { out[0] = Math.min(a[0], b[0]); out[1] = Math.min(a[1], b[1]); return out; },
  max(out: Vec, a: Vec, b: Vec): Vec { out[0] = Math.max(a[0], b[0]); out[1] = Math.max(a[1], b[1]); return out; },
  length: (v: Vec) => vector.len(v),
  dist: (a: Vec, b: Vec) => vector.distance(a, b),
  distSquare: (a: Vec, b: Vec) => vector.distanceSquare(a, b),
};

export class Point {
  constructor(public x = 0, public y = 0) {}
  copy(p: any) { this.x = p.x; this.y = p.y; return this; }
  clone() { return new Point(this.x, this.y); }
  set(x: number, y: number) { this.x = x; this.y = y; return this; }
  transform(m: Mat) {
    if (!m) return this;
    const { x, y } = this;
    this.x = m[0] * x + m[2] * y + m[4]; this.y = m[1] * x + m[3] * y + m[5];
    return this;
  }
  toArray(out: number[]) { out[0] = this.x; out[1] = this.y; return out; }
  fromArray(input: number[]) { this.x = input[0]; this.y = input[1]; }
}

export interface IntersectOptions {
  /** Radian of the only direction the second shape may be moved in. */
  direction?: number;
  /** Whether it may also be moved the opposite way. */
  bidirectional?: boolean;
  touchThreshold?: number;
}
/** Keeps the shortest of several moves that separate two shapes. */
class Escape {
  x = 0;
  y = 0;
  private shortest = Infinity;
  private directed: boolean;
  private both: boolean;
  private cos = 0;
  private sin = 0;
  constructor(options?: IntersectOptions) {
    this.directed = options?.direction != null;
    this.both = !this.directed || options.bidirectional !== false;
    if (this.directed) { this.cos = Math.cos(options.direction); this.sin = Math.sin(options.direction); }
  }
  /** Moving by `ahead` along an axis, or by `behind` against it, separates the shapes. */
  offer(ax: number, ay: number, ahead: number, behind: number) {
    if (!this.both || ahead < behind) this.consider(ax * ahead, ay * ahead);
    if (!this.both || ahead >= behind) this.consider(-ax * behind, -ay * behind);
  }
  private consider(x: number, y: number) {
    if (this.directed) {
      const along = this.sin * y + this.cos * x;
      if (Math.abs(along) < 1e-10) {
        if (Math.abs(x) < 1e-10 && Math.abs(y) < 1e-10) { this.x = this.y = 0; this.shortest = 0; }
        return;
      }
      const length = (x * x + y * y) / along;
      if (!this.both && length <= 0) return;
      x = length * this.cos;
      y = length * this.sin;
    }
    const distance = Math.hypot(x, y);
    if (distance < this.shortest) { this.shortest = distance; this.x = x; this.y = y; }
  }
}

export class BoundingRect implements RectLike {
  x: number; y: number; width: number; height: number;
  constructor(x: number, y: number, width: number, height: number) {
    if (width < 0) { x += width; width = -width; }
    if (height < 0) { y += height; height = -height; }
    this.x = x; this.y = y; this.width = width; this.height = height;
  }
  static create = (r: RectLike) => r ? new BoundingRect(r.x, r.y, r.width, r.height) : new BoundingRect(0, 0, 0, 0);
  static copy(target: any, source: RectLike) { target.x = source.x; target.y = source.y; target.width = source.width; target.height = source.height; return target; }
  static set(target: any, x: number, y: number, width: number, height: number) { target.x = x; target.y = y; target.width = width; target.height = height; return target; }
  static applyTransform(target: any, source: RectLike, m: Mat) {
    if (!m) { if (target !== source) BoundingRect.copy(target, source); return; }
    if (m[1] < 1e-5 && m[1] > -1e-5 && m[2] < 1e-5 && m[2] > -1e-5) {
      target.x = source.x * m[0] + m[4]; target.y = source.y * m[3] + m[5];
      target.width = source.width * m[0]; target.height = source.height * m[3];
      if (target.width < 0) { target.x += target.width; target.width = -target.width; }
      if (target.height < 0) { target.y += target.height; target.height = -target.height; }
      return;
    }
    const x0 = source.x, y0 = source.y, x1 = x0 + source.width, y1 = y0 + source.height;
    let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
    for (const [x, y] of [[x0, y0], [x1, y0], [x1, y1], [x0, y1]]) {
      const tx = m[0] * x + m[2] * y + m[4], ty = m[1] * x + m[3] * y + m[5];
      if (tx < minX) minX = tx;
      if (tx > maxX) maxX = tx;
      if (ty < minY) minY = ty;
      if (ty > maxY) maxY = ty;
    }
    BoundingRect.set(target, minX, minY, maxX - minX, maxY - minY);
  }
  /** `mtv` receives the move that takes `b` off `a`. */
  static intersect(a: RectLike, b: RectLike, mtv?: any, options?: IntersectOptions): boolean {
    if (mtv) mtv.x = mtv.y = 0;
    if (!a || !b) return false;
    const t = options?.touchThreshold || 0;
    const ax0 = a.x + t, ax1 = a.x + a.width - t, ay0 = a.y + t, ay1 = a.y + a.height - t;
    const bx0 = b.x + t, bx1 = b.x + b.width - t, by0 = b.y + t, by1 = b.y + b.height - t;
    if (ax0 > ax1 || ay0 > ay1 || bx0 > bx1 || by0 > by1) return false;
    if (ax1 < bx0 || bx1 < ax0 || ay1 < by0 || by1 < ay0) return false;
    if (mtv) {
      const escape = new Escape(options);
      escape.offer(1, 0, ax1 - bx0, bx1 - ax0);
      escape.offer(0, 1, ay1 - by0, by1 - ay0);
      mtv.x = escape.x;
      mtv.y = escape.y;
    }
    return true;
  }
  static contain(r: RectLike, x: number, y: number) { return x >= r.x && x <= r.x + r.width && y >= r.y && y <= r.y + r.height; }
  union(o: RectLike) {
    const x = Math.min(o.x, this.x), y = Math.min(o.y, this.y);
    if (isFinite(this.x) && isFinite(this.width)) this.width = Math.max(o.x + o.width, this.x + this.width) - x; else this.width = o.width;
    if (isFinite(this.y) && isFinite(this.height)) this.height = Math.max(o.y + o.height, this.y + this.height) - y; else this.height = o.height;
    this.x = x; this.y = y;
    return this;
  }
  applyTransform(m: Mat) { BoundingRect.applyTransform(this, this, m); return this; }
  calculateTransform(b: RectLike): Mat {
    const m = matrix.create();
    matrix.translate(m, m, [-this.x, -this.y]);
    matrix.scale(m, m, [b.width / this.width, b.height / this.height]);
    matrix.translate(m, m, [b.x, b.y]);
    return m;
  }
  intersect(b: RectLike, mtv?: any, options?: IntersectOptions) { return BoundingRect.intersect(this, b, mtv, options); }
  contain(x: number, y: number) { return BoundingRect.contain(this, x, y); }
  clone() { return new BoundingRect(this.x, this.y, this.width, this.height); }
  copy(o: RectLike) { return BoundingRect.copy(this, o); }
  plain(): RectLike { return { x: this.x, y: this.y, width: this.width, height: this.height }; }
  isFinite() { return isFinite(this.x) && isFinite(this.y) && isFinite(this.width) && isFinite(this.height); }
  isZero() { return this.width === 0 || this.height === 0; }
  /** Expands on every side. `padding` is `[top, right, bottom, left]` or a number. */
  expand(padding: number | number[]) {
    const [t, r, b, l] = typeof padding === 'number' ? [padding, padding, padding, padding] : padding;
    this.x -= l; this.y -= t; this.width += l + r; this.height += t + b;
    return this;
  }
}

/** A rotated rectangle; labels use it to test overlap exactly. */
export class OrientedBoundingRect {
  corners: number[][] = [];
  private axes: number[][];
  private range: number[][];
  constructor(rect?: RectLike, transform?: Mat) { if (rect) this.fromBoundingRect(rect, transform); }
  fromBoundingRect(rect: RectLike, m: Mat) {
    const x = rect.x, y = rect.y, x2 = x + rect.width, y2 = y + rect.height;
    this.corners = [[x, y], [x2, y], [x2, y2], [x, y2]].map(p => m ? vector.applyTransform([0, 0], p, m) : p);
    this.axes = [1, 3].map(k => vector.normalize([0, 0], vector.sub([0, 0], this.corners[k], this.corners[0])));
    this.range = this.axes.map(axis => this.project(axis, this));
  }
  private project(axis: number[], o: OrientedBoundingRect): number[] {
    let lo = Infinity, hi = -Infinity;
    for (const corner of o.corners) {
      const d = corner[0] * axis[0] + corner[1] * axis[1];
      if (d < lo) lo = d;
      if (d > hi) hi = d;
    }
    return [lo, hi];
  }
  /** Returns whether they overlap; `mtv` receives the move that takes `o` off this one. */
  intersect(o: OrientedBoundingRect, mtv?: any, options?: IntersectOptions): boolean {
    if (mtv) mtv.x = mtv.y = 0;
    const t = options?.touchThreshold || 0, escape = mtv && new Escape(options);
    for (const [self, other, sign] of [[this, o, 1], [o, this, -1]] as [OrientedBoundingRect, OrientedBoundingRect, number][]) {
      for (let i = 0; i < 2; i++) {
        const axis = self.axes[i], a = self.range[i], b = self.project(axis, other);
        const a0 = a[0] + t, a1 = a[1] - t, b0 = b[0] + t, b1 = b[1] - t;
        if (a0 > a1 || b0 > b1 || a1 < b0 || a0 > b1) return false;
        escape?.offer(axis[0] * sign, axis[1] * sign, a1 - b0, b1 - a0);
      }
    }
    if (mtv) { mtv.x = escape.x; mtv.y = escape.y; }
    return true;
  }
}

export const curve = {
  cubicAt: (p0: number, p1: number, p2: number, p3: number, t: number) => {
    const u = 1 - t;
    return u * u * (u * p0 + 3 * t * p1) + t * t * (t * p3 + 3 * u * p2);
  },
  cubicDerivativeAt: (p0: number, p1: number, p2: number, p3: number, t: number) => {
    const u = 1 - t;
    return 3 * (((p1 - p0) * u + 2 * (p2 - p1) * t) * u + (p3 - p2) * t * t);
  },
  quadraticAt: (p0: number, p1: number, p2: number, t: number) => { const u = 1 - t; return u * (u * p0 + 2 * t * p1) + t * t * p2; },
  quadraticDerivativeAt: (p0: number, p1: number, p2: number, t: number) => 2 * ((1 - t) * (p1 - p0) + t * (p2 - p1)),
  /** Control values of the two halves: [a0..a3, b0..b3]. */
  cubicSubdivide(p0: number, p1: number, p2: number, p3: number, t: number): number[] {
    const p01 = (p1 - p0) * t + p0, p12 = (p2 - p1) * t + p1, p23 = (p3 - p2) * t + p2;
    const p012 = (p12 - p01) * t + p01, p123 = (p23 - p12) * t + p12, mid = (p123 - p012) * t + p012;
    return [p0, p01, p012, mid, mid, p123, p23, p3];
  },
  quadraticSubdivide(p0: number, p1: number, p2: number, t: number): number[] {
    const p01 = (p1 - p0) * t + p0, p12 = (p2 - p1) * t + p1, mid = (p12 - p01) * t + p01;
    return [p0, p01, mid, mid, p12, p2];
  },
  cubicExtrema(p0: number, p1: number, p2: number, p3: number): number[] {
    const b = 6 * p2 - 12 * p1 + 6 * p0, a = 9 * p1 + 3 * p3 - 3 * p0 - 9 * p2, c = 3 * p1 - 3 * p0;
    const inside = (t: number) => t >= 0 && t <= 1;
    if (Math.abs(a) < 1e-8) return Math.abs(b) > 1e-8 ? [-c / b].filter(inside) : [];
    const disc = b * b - 4 * a * c;
    if (disc < 0) return [];
    const root = Math.sqrt(disc);
    return [(-b + root) / (2 * a), (-b - root) / (2 * a)].filter(inside);
  },
};

/** Aligns 1px (odd-width) strokes to the pixel grid. */
export function subPixelOptimize(position: number, lineWidth?: number, positive?: boolean): number {
  if (!lineWidth) return position;
  const doubled = Math.round(position * 2);
  return (doubled + Math.round(lineWidth)) % 2 === 0 ? doubled / 2 : (doubled + (positive ? 1 : -1)) / 2;
}
/** Strokes are one pixel wide unless the style says otherwise. */
const strokeWidth = (style: any): number => style ? style.lineWidth ?? 1 : 0;
export function subPixelOptimizeLine(out: any, s: any, style: any) {
  out.x1 = s.x1; out.x2 = s.x2; out.y1 = s.y1; out.y2 = s.y2;
  const w = strokeWidth(style);
  if (!w) return out;
  if (Math.round(s.x1 * 2) === Math.round(s.x2 * 2)) out.x1 = out.x2 = subPixelOptimize(s.x1, w, true);
  if (Math.round(s.y1 * 2) === Math.round(s.y2 * 2)) out.y1 = out.y2 = subPixelOptimize(s.y1, w, true);
  return out;
}
export function subPixelOptimizeRect(out: any, s: any, style: any) {
  const { x, y, width, height } = s, w = strokeWidth(style);
  out.x = x; out.y = y; out.width = width; out.height = height;
  if (!w) return out;
  out.x = subPixelOptimize(x, w, true);
  out.y = subPixelOptimize(y, w, true);
  out.width = Math.max(subPixelOptimize(x + width, w, false) - out.x, width === 0 ? 0 : 1);
  out.height = Math.max(subPixelOptimize(y + height, w, false) - out.y, height === 0 ? 0 : 1);
  return out;
}

/** The matrix from the coordinates of `target` to those of an ancestor. */
export function transformTo(target: any, ancestor?: any): Mat {
  const out = matrix.create();
  for (let el = target; el && el !== ancestor; el = el.parent) matrix.mul(out, el.getLocalTransform(), out);
  return out;
}
const DIRECTIONS: Record<string, Vec> = { left: [-1, 0], right: [1, 0], top: [0, -1], bottom: [0, 1] };
/** Where left, right, top or bottom point to after a transform. */
export function turnDirection(direction: string, m: Mat): string {
  const [x, y] = DIRECTIONS[direction], dx = m[0] * x + m[2] * y, dy = m[1] * x + m[3] * y;
  return Math.abs(dx) > Math.abs(dy) ? (dx > 0 ? 'right' : 'left') : dy > 0 ? 'bottom' : 'top';
}

/** Whether a point is inside a closed polygon, by the winding rule. Points on an edge count. */
export function insidePolygon(points: ArrayLike<number>[], x: number, y: number): boolean {
  let turns = 0;
  for (let i = 0, last = points[points.length - 1]; i < points.length; last = points[i++]) {
    const [x0, y0] = last as any, [x1, y1] = points[i] as any;
    if ((y > y0 && y > y1) || (y < y0 && y < y1) || y0 === y1) continue;
    const t = (y - y0) / (y1 - y0), at = t * (x1 - x0) + x0;
    if (at === x) return true;
    if (at > x) turns += (y1 < y0 ? 1 : -1) * (t === 0 || t === 1 ? 0.5 : 1);
  }
  return turns !== 0;
}
export function segmentsCross(ax: number, ay: number, bx: number, by: number, cx: number, cy: number, dx: number, dy: number): boolean {
  const mx = bx - ax, my = by - ay, nx = dx - cx, ny = dy - cy, cross = nx * my - ny * mx;
  if (Math.abs(cross) <= 1e-6) return false;
  const px = ax - cx, py = ay - cy, q = (px * my - py * mx) / cross, p = (px * ny - py * nx) / cross;
  return q >= 0 && q <= 1 && p >= 0 && p <= 1;
}
