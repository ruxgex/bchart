// Morphing: a shape turns into another one, falls apart into several, or several join into one.
//
// Outlines are compared as rings of Bézier curves in stage coordinates. While an element morphs its
// own `buildPath` and `updateTransform` are shadowed by ones that draw the shape in between.

import { Path, type AnimateConfig } from './element.ts';
import { curve, type Mat } from './geom.ts';
import { normalizeArc } from './path.ts';
import { Sector } from './shapes.ts';

/** A start point followed by curves of six numbers each. */
interface Ring { points: number[]; curved: boolean }
/** What a shape looks like on the stage at one moment. */
export interface Figure { rings: Ring[]; style: any; cut(count: number, how: Divide): Figure[] }
/** `clone` stacks copies of the whole shape, `split` cuts it up. */
export type Divide = 'clone' | 'split';
/** Timing of one of the shapes that move together. */
export type Timing = (index: number, count: number) => AnimateConfig;

const { PI, abs, min, max, ceil, floor, sin, cos } = Math;
const near = (a: number, b: number) => abs(a - b) < 1e-5;

/** Takes canvas path commands and keeps them as rings. */
class RingPen {
  rings: Ring[] = [];
  private ring: Ring = null;
  private x = 0; private y = 0; private startX = 0; private startY = 0;
  constructor(private m: Mat) {}

  private put(...values: number[]) {
    const { points } = this.ring, { m } = this;
    for (let i = 0; i < values.length; i += 2) {
      const x = values[i], y = values[i + 1];
      if (m) points.push(m[0] * x + m[2] * y + m[4], m[1] * x + m[3] * y + m[5]);
      else points.push(x, y);
    }
  }
  moveTo(x: number, y: number) {
    this.rings.push(this.ring = { points: [], curved: false });
    this.put(x, y);
    this.x = this.startX = x;
    this.y = this.startY = y;
  }
  private open(x: number, y: number) { if (!this.ring) this.moveTo(x, y); }
  lineTo(x: number, y: number) {
    this.open(x, y);
    const { x: x0, y: y0 } = this;
    if (near(x, x0) && near(y, y0)) return;
    this.put(x0 + (x - x0) / 3, y0 + (y - y0) / 3, x0 + (x - x0) * 2 / 3, y0 + (y - y0) * 2 / 3, x, y);
    this.x = x;
    this.y = y;
  }
  bezierCurveTo(x1: number, y1: number, x2: number, y2: number, x: number, y: number) {
    this.open(x1, y1);
    this.put(x1, y1, x2, y2, x, y);
    this.ring.curved = true;
    this.x = x;
    this.y = y;
  }
  quadraticCurveTo(cx: number, cy: number, x: number, y: number) {
    this.open(cx, cy);
    const { x: x0, y: y0 } = this;
    this.bezierCurveTo(x0 + (cx - x0) * 2 / 3, y0 + (cy - y0) * 2 / 3, x + (cx - x) * 2 / 3, y + (cy - y) * 2 / 3, x, y);
  }
  arc(cx: number, cy: number, r: number, start: number, end: number, anticlockwise?: boolean) { this.ellipse(cx, cy, r, r, 0, start, end, anticlockwise); }
  ellipse(cx: number, cy: number, rx: number, ry: number, rotation: number, start: number, end: number, anticlockwise?: boolean) {
    const [from, to] = normalizeArc(start, end, !!anticlockwise), c = cos(rotation), s = sin(rotation);
    const x = (u: number, v: number) => cx + u * rx * c - v * ry * s, y = (u: number, v: number) => cy + u * rx * s + v * ry * c;
    if (this.ring) this.lineTo(x(cos(from), sin(from)), y(cos(from), sin(from)));
    else this.moveTo(x(cos(from), sin(from)), y(cos(from), sin(from)));
    const parts = ceil(abs(to - from) / (PI / 2) - 1e-9), step = (to - from) / parts, handle = Math.tan(step / 4) * 4 / 3;
    for (let i = 0; i < parts; i++) {
      const a = from + step * i, b = a + step, ca = cos(a), sa = sin(a), cb = cos(b), sb = sin(b);
      const u1 = ca - handle * sa, v1 = sa + handle * ca, u2 = cb + handle * sb, v2 = sb - handle * cb;
      this.bezierCurveTo(x(u1, v1), y(u1, v1), x(u2, v2), y(u2, v2), x(cb, sb), y(cb, sb));
    }
  }
  arcTo(x1: number, y1: number, x2: number, y2: number) { this.lineTo(x1, y1); this.lineTo(x2, y2); }
  rect(x: number, y: number, w: number, h: number) {
    this.moveTo(x + w, y);
    this.lineTo(x + w, y + h);
    this.lineTo(x, y + h);
    this.lineTo(x, y);
    this.lineTo(x + w, y);
    this.x = this.startX = x;
    this.y = this.startY = y;
    this.ring = null;
  }
  closePath() {
    if (this.ring) this.lineTo(this.startX, this.startY);
    this.x = this.startX;
    this.y = this.startY;
  }
  polygon(points: number[]) {
    this.moveTo(points[0], points[1]);
    for (let i = 2; i < points.length; i += 2) this.lineTo(points[i], points[i + 1]);
    this.closePath();
  }
}

/** The rings a drawing function leaves; a single point when it draws nothing of any size. */
function trace(m: Mat, draw: (pen: RingPen) => void): Ring[] {
  const pen = new RingPen(m);
  draw(pen);
  const rings = pen.rings.filter(ring => ring.points.length > 2);
  if (rings.length) return rings;
  if (!pen.rings.length) pen.moveTo(0, 0);
  return [pen.rings[0]];
}

// ---- cutting shapes up

/** Rows of cells for an area, such that the cells are about as wide as high. */
function rowsOf(along: number, across: number, count: number): number[] {
  const rows = min(count, ceil(Math.sqrt(abs(along / across) * count)) || 1);
  return Array.from({ length: rows }, (_, i) => floor(count / rows) + (i < count % rows ? 1 : 0));
}
/** Cuts an area along its longer side into rows and those into cells: from, to along and across, as shares. */
function cells(along: number, across: number, count: number): number[][] {
  const rows = rowsOf(along, across, count), out: number[][] = [];
  rows.forEach((columns, row) => {
    for (let i = 0; i < columns; i++) out.push([row / rows.length, (row + 1) / rows.length, i / columns, (i + 1) / columns]);
  });
  return out;
}

/** Cuts a polygon in two across its longer side. */
function halve(points: number[]): [number[], number[]] {
  const low = [Infinity, Infinity], high = [-Infinity, -Infinity], n = points.length / 2;
  for (let i = 0; i < points.length; i++) {
    low[i % 2] = min(low[i % 2], points[i]);
    high[i % 2] = max(high[i % 2], points[i]);
  }
  const axis = high[0] - low[0] > high[1] - low[1] ? 0 : 1, middle = (low[axis] + high[axis]) / 2;
  let first = -1, last = -1, from: number[], to: number[];
  for (let i = 0; i < n; i++) {
    const j = (i + 1) % n, a = points[i * 2 + axis], b = points[j * 2 + axis];
    if (a < middle === b < middle) continue;
    const u = points[i * 2 + 1 - axis], v = u + (points[j * 2 + 1 - axis] - u) * (middle - a) / (b - a), at = axis ? [v, middle] : [middle, v];
    if (first < 0 || v < from[1 - axis]) { first = i; from = at; }
    if (last < 0 || v >= to[1 - axis]) { last = i; to = at; }
  }
  if (first === last) return [points, points];
  if (first > last) { [first, last] = [last, first]; [from, to] = [to, from]; }
  return [
    [...from, ...points.slice((first + 1) * 2, (last + 1) * 2), ...to],
    [...to, ...points.slice((last + 1) * 2), ...points.slice(0, (first + 1) * 2), ...from],
  ];
}
function divide(points: number[], count: number, out: number[][]) {
  if (count <= 1) { out.push(points); return; }
  const [a, b] = halve(points), half = floor(count / 2);
  divide(a, half, out);
  divide(b, count - half, out);
}
function areaOf(points: number[]): number {
  let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
  for (let i = 0; i < points.length; i += 2) {
    x0 = min(x0, points[i]); x1 = max(x1, points[i]);
    y0 = min(y0, points[i + 1]); y1 = max(y1, points[i + 1]);
  }
  return (x1 - x0) * (y1 - y0);
}

/** Cuts a shape into `count` pieces of about the same size. */
function cut(el: any, m: Mat, count: number): Ring[][] {
  const s = el.shape;
  if (el.type === 'rect') {
    const { x, y, width: w, height: h } = s, wide = abs(w) > abs(h);
    return cells(wide ? w : h, wide ? h : w, count).map(([a, b, c, d]) => trace(m, pen => wide
      ? pen.rect(x + w * a, y + h * c, w * (b - a), h * (d - c))
      : pen.rect(x + w * c, y + h * a, w * (d - c), h * (b - a))));
  }
  if (el.type === 'sector' || el.type === 'circle') {
    const { cx, cy, r, r0 = 0, startAngle: start = 0, endAngle: end = PI * 2, clockwise = true } = s;
    const angle = end - start, depth = r - r0, wide = abs(angle * r) > abs(depth);
    return cells(wide ? angle * r : depth, wide ? depth : angle * r, count).map(cell => {
      const [a, b, c, d] = wide ? cell : [cell[2], cell[3], cell[0], cell[1]];
      const piece = { cx, cy, clockwise, startAngle: start + angle * a, endAngle: start + angle * b, r0: r0 + depth * c, r: r0 + depth * d };
      return trace(m, pen => Sector.prototype.buildPath.call(el, pen, piece));
    });
  }
  const polygons = el.getPath().flatten().filter((points: number[]) => points.length > 4).map((points: number[]) => ({ points, area: areaOf(points) }));
  if (!polygons.length) return Array.from({ length: count }, () => trace(m, pen => el.buildPath(pen, s)));
  polygons.sort((a: any, b: any) => b.area - a.area);
  const total = polygons.reduce((sum: number, polygon: any) => sum + polygon.area, 0), pieces: number[][] = [];
  polygons.forEach(({ points, area }: any, i: number) => {
    const left = count - pieces.length, share = i === polygons.length - 1 ? left : min(left, ceil(area / total * count) || 1);
    if (share > 0) divide(points, share, pieces);
  });
  return pieces.map(points => trace(m, pen => pen.polygon(points)));
}

/** Notes what an element looks like now. One that others are joining into counts as those. */
export function capture(el: any): Figure[] {
  if (el.pieces) return el.pieces.flatMap(capture);
  const m = el.getComputedTransform()?.slice(), style = { ...el.style };
  return [{
    rings: trace(m, pen => el.buildPath(pen, el.shape)),
    style,
    cut(count, how) {
      if (how !== 'clone') return cut(el, m, count).map(rings => ({ rings, style, cut: null }));
      // Together the copies are about as opaque as the original.
      const opacity = 1 - (1 - (style.opacity ?? 1)) ** (1 / count);
      return Array.from({ length: count }, () => ({ rings: this.rings, style: { ...style, opacity }, cut: null }));
    },
  }];
}

// ---- matching outlines

/** Cuts the curves of the ring that has fewer, until both have the same number. */
function level(a: number[], b: number[]): [number[], number[]] {
  if (a.length === b.length) return [a, b];
  if (a.length > b.length) { const [q, p] = level(b, a); return [p, q]; }
  const count = (a.length - 2) / 6;
  if (!count) return [Array.from(b, (_, i) => a[i % 2]), b];
  let missing = (b.length - a.length) / 6;
  const most = ceil(missing / count), out = [a[0], a[1]];
  for (let i = 2; i < a.length; i += 6) {
    const extra = min(missing, most);
    missing -= extra;
    let x = [a[i - 2], a[i], a[i + 2], a[i + 4]], y = [a[i - 1], a[i + 1], a[i + 3], a[i + 5]];
    for (let left = extra; left > 0; left--) {
      const cutX = curve.cubicSubdivide(x[0], x[1], x[2], x[3], 1 / (left + 1)), cutY = curve.cubicSubdivide(y[0], y[1], y[2], y[3], 1 / (left + 1));
      out.push(cutX[1], cutY[1], cutX[2], cutY[2], cutX[3], cutY[3]);
      x = cutX.slice(4);
      y = cutY.slice(4);
    }
    out.push(x[1], y[1], x[2], y[2], x[3], y[3]);
  }
  return [out, b];
}

interface Centre { x: number; y: number; area: number }
function centreOf(p: number[]): Centre {
  let area = 0, x = 0, y = 0;
  for (let i = 0, j = p.length - 2; i < p.length; j = i, i += 2) {
    const cross = p[j] * p[i + 1] - p[i] * p[j + 1];
    area += cross;
    x += (p[j] + p[i]) * cross;
    y += (p[j + 1] + p[i + 1]) * cross;
  }
  if (abs(area) > 1e-6) return { x: x / area / 3, y: y / area / 3, area };
  x = y = 0;
  for (let i = 0; i < p.length; i += 2) { x += p[i]; y += p[i + 1]; }
  return { x: x * 2 / p.length, y: y * 2 / p.length, area: 0 };
}
function reversed(p: number[]): number[] {
  const out: number[] = [];
  for (let i = p.length - 2; i >= 0; i -= 2) out.push(p[i], p[i + 1]);
  return out;
}

/** Lets a closed ring start at another of its curves. */
function rotated(p: number[], first: number): number[] {
  if (!first) return p;
  const at = first * 6;
  return [p[at], p[at + 1], ...p.slice(at + 2), ...p.slice(2, at + 2)];
}
const SAMPLES = 64;
/** The curve of ring `a` that should go to the start of `b` for the points to travel least. */
function bestStart(a: number[], b: number[], from: Centre, to: Centre): number {
  const count = (a.length - 2) / 6, size = a.length - 2, step = 2 * ceil(size / 2 / (SAMPLES * 3));
  if (!near(a[0], a[size]) || !near(a[1], a[size + 1])) return 0;
  let best = 0, bestScore = Infinity;
  for (let first = 0; first < count; first++) {
    let score = 0;
    for (let k = 0; k <= size && score < bestScore; k += step) {
      const i = k === 0 ? first * 6 : (first * 6 + k - 2) % size + 2;
      const dx = b[k] - to.x - a[i] + from.x, dy = b[k + 1] - to.y - a[i + 1] + from.y;
      score += dx * dx + dy * dy;
    }
    if (score < bestScore) { bestScore = score; best = first; }
  }
  return best;
}
const TURN = PI / 10;
/** How far to turn `b` for it to lie on `a`, in coarse steps so that similar shapes do not wobble. */
function bestTurn(a: number[], b: number[], from: Centre, to: Centre): number {
  let along = 0, across = 0;
  for (let i = 0; i < a.length; i += 2) {
    const ax = a[i] - from.x, ay = a[i + 1] - from.y, bx = b[i] - to.x, by = b[i + 1] - to.y;
    along += ax * bx + ay * by;
    across += ay * bx - ax * by;
  }
  return max(-PI / 2, min(PI / 2, Math.round(Math.atan2(across, along) / TURN) * TURN));
}

/** The way of one ring: both ends are relative to their centres, the goal is turned towards the start. */
interface Way { from: number[]; to: number[]; start: Centre; end: Centre; turn: number; curved: boolean }

function ways(before: Ring[], after: Ring[]): Way[] {
  const out: Way[] = [];
  let flip: boolean = null, lastA: number[] = null, lastB: number[] = null;
  const end = (p: number[]) => p.slice(-2);
  for (let i = 0; i < max(before.length, after.length); i++) {
    // Rings without a counterpart shrink into the end of the ring before them, or grow out of it.
    const [a, b] = level(before[i]?.points || end(lastA), after[i]?.points || end(lastB));
    lastA = a;
    lastB = b;
    const start = centreOf(a), goal = centreOf(b);
    if (flip == null) flip = start.area < 0 !== goal.area < 0;
    let from = flip ? reversed(a) : a;
    from = rotated(from, bestStart(from, b, start, goal));
    const turn = bestTurn(from, b, start, goal), c = cos(turn), s = sin(turn);
    const relative = from.map((v, k) => v - (k % 2 ? start.y : start.x)), to = new Array<number>(b.length);
    for (let k = 0; k < b.length; k += 2) {
      const x = b[k] - goal.x, y = b[k + 1] - goal.y;
      to[k] = x * c - y * s;
      to[k + 1] = x * s + y * c;
    }
    out.push({ from: relative, to, start, end: goal, turn: -turn, curved: !!(before[i]?.curved || after[i]?.curved) });
  }
  return out;
}

function drawBetween(ctx: any, list: Way[], t: number) {
  for (const { from, to, start, end, turn, curved } of list) {
    const c = cos(turn * t), s = sin(turn * t), cx = start.x + (end.x - start.x) * t, cy = start.y + (end.y - start.y) * t;
    const px = (k: number) => (from[k] + (to[k] - from[k]) * t) * c - (from[k + 1] + (to[k + 1] - from[k + 1]) * t) * s + cx;
    const py = (k: number) => (from[k] + (to[k] - from[k]) * t) * s + (from[k + 1] + (to[k + 1] - from[k + 1]) * t) * c + cy;
    ctx.moveTo(px(0), py(0));
    for (let k = 2; k < from.length; k += 6) {
      if (curved) ctx.bezierCurveTo(px(k), py(k), px(k + 2), py(k + 2), px(k + 4), py(k + 4));
      else ctx.lineTo(px(k + 4), py(k + 4));
    }
  }
}

// ---- running

const stay = function (this: any) { this.transform = this.invTransform = null; };

/** Lets an element grow out of a figure into `rings`; pieces (`hold`) keep that shape afterwards. */
function change(from: Figure, el: any, rings: Ring[], config: AnimateConfig, hold = false) {
  const list = ways(from.rings, rings);
  if (!el.morphing) el.ownBuildPath = Object.prototype.hasOwnProperty.call(el, 'buildPath') ? el.buildPath : null;
  el.morphing = true;
  el.buildPath = (ctx: any) => drawBetween(ctx, list, el.morphed);
  el.updateTransform = stay;
  el.morphed = 0;
  el.updateTransform();
  el.animateTo({ morphed: 1 }, {
    ...config, setToFinal: true,
    during: () => el.dirtyShape(),
    done() { if (!hold) settle(el); config.done?.(); },
  });
  el.dirtyShape();
  restyle(el, from.style, config);
}
/** Gives a morphing element its own shape back. */
function settle(el: any) {
  el.morphing = false;
  if (el.ownBuildPath) el.buildPath = el.ownBuildPath; else delete el.buildPath;
  delete el.updateTransform;
  el.dirtyShape();
}

/** Animates every style value from what it was before. */
export function restyle(el: any, before: any, config: AnimateConfig) {
  const style: any = {};
  for (const key in before) if (el.canAnimateStyle(key)) style[key] = before[key];
  style.opacity = before.opacity ?? 1;
  el.animateFrom({ style }, { ...config, setToFinal: true, done: null });
}

/** Place on a Hilbert curve, so that what is close in the order is close on the stage. */
function hilbert(x: number, y: number): number {
  let place = 0;
  for (let s = 1 << 14; s > 0; s >>= 1) {
    const right = (x & s) > 0 ? 1 : 0, low = (y & s) > 0 ? 1 : 0;
    place += s * s * ((3 * right) ^ low);
    if (!low) {
      if (right) { x = s - 1 - (x & (s - 1)); y = s - 1 - (y & (s - 1)); }
      [x, y] = [y, x];
    }
  }
  return place;
}
/** Sorts by position on the stage, so that pieces do not have to cross each other's way. */
function inOrder<T>(list: T[], ringsOf: (item: T) => Ring[]): T[] {
  let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
  const places = list.map(item => {
    let left = Infinity, top = Infinity, right = -Infinity, bottom = -Infinity;
    for (const { points } of ringsOf(item)) {
      for (let i = 0; i < points.length; i += 2) {
        left = min(left, points[i]); right = max(right, points[i]);
        top = min(top, points[i + 1]); bottom = max(bottom, points[i + 1]);
      }
    }
    const x = (left + right) / 2, y = (top + bottom) / 2;
    x0 = min(x0, x); x1 = max(x1, x); y0 = min(y0, y); y1 = max(y1, y);
    return { item, x, y, at: 0 };
  });
  const scaled = (v: number, lo: number, hi: number) => hi > lo ? Math.round(32767 * (v - lo) / (hi - lo)) : 0;
  for (const place of places) place.at = hilbert(scaled(place.x, x0, x1), scaled(place.y, y0, y1));
  return places.sort((a, b) => a.at - b.at).map(place => place.item);
}

/** Several shapes join into one, which is drawn as its pieces until they are all in place. */
function join(from: Figure[], el: any, how: Divide, timing: (index: number) => AnimateConfig) {
  const [goal] = capture(el), sources = inOrder(from, figure => figure.rings), goals = inOrder(goal.cut(from.length, how), figure => figure.rings);
  let left = goals.length;
  el.pieces = goals.map(({ rings, style }, i) => {
    const piece: any = new Path({ style, cursor: el.cursor });
    piece.parent = el;
    if (el.__zr) piece.addSelfToZr(el.__zr);
    change(sources[i], piece, rings, {
      ...timing(i),
      done() {
        if (--left > 0) return;
        el.pieces = null;
        el.dirtyShape();
      },
    }, true);
    return piece;
  });
  el.markRedraw();
}
/** One shape falls apart into several. */
function split(from: Figure, elements: any[], how: Divide, timing: (index: number) => AnimateConfig) {
  const goals = inOrder(elements.map(el => ({ el, rings: capture(el)[0].rings })), goal => goal.rings);
  const sources = inOrder(from.cut ? from.cut(goals.length, how) : goals.map(() => from), figure => figure.rings);
  goals.forEach(({ el, rings }, i) => change(sources[i], el, rings, timing(i)));
}

/** Deals the paths of several elements out among those of one. */
function deal<One, Many>(one: One[], many: Many[][]): { one: One; many: Many[] }[] {
  const out = one.map(item => ({ one: item, many: [] as Many[] }));
  for (const list of many) list.forEach((item, k) => out[k % out.length].many.push(item));
  // Those left without any take half of what another one has.
  for (let i = out.length - 1, giver = 0; i >= 0; i--) {
    if (out[i].many.length) continue;
    if (out[giver].many.length <= 1) {
      if (!giver) break;
      giver = 0;
      if (out[0].many.length <= 1) break;
    }
    const { many: list } = out[giver];
    out[i].many = list.splice(ceil(list.length / 2));
    giver++;
  }
  return out;
}

/**
 * Turns what is given per old element into the paths given per new element; at least one of the two
 * lists must have just one entry.
 */
export function morph(before: Figure[][], after: any[][], how: Divide, timing: Timing) {
  before = before.filter(list => list.length);
  after = after.filter(list => list.length);
  if (!before.length || !after.length) return;
  const joins = before.length > 1 || (after.length === 1 && before[0].length > after[0].length);
  if (joins) {
    const batches = deal<any, Figure>(after[0], before), count = batches.reduce((sum, batch) => sum + batch.many.length, 0);
    let index = 0;
    for (const { one, many } of batches) {
      const first = index, at = (i: number) => timing(first + i, count);
      if (many.length === 1) change(many[0], one, capture(one)[0].rings, at(0));
      else if (many.length) join(many, one, how, at);
      index += many.length;
    }
  } else {
    const batches = deal<Figure, any>(before[0], after), count = batches.reduce((sum, batch) => sum + batch.many.length, 0);
    let index = 0;
    for (const { one, many } of batches) {
      const first = index, at = (i: number) => timing(first + i, count);
      if (many.length === 1) change(one, many[0], capture(many[0])[0].rings, at(0));
      else if (many.length) split(one, many, how, at);
      index += many.length;
    }
  }
}

/** The shapes of an element that can morph. */
export function pathsOf(el: any): any[] {
  const out: any[] = [];
  const add = (child: any) => { if (child instanceof Path && !(child as any).disableMorphing && !child.invisible && !child.ignore) out.push(child); };
  if (el.isGroup) el.traverse(add); else add(el);
  return out;
}

/** Stops everything an element and its parts are doing. */
export function halt(el: any) {
  el.stopAnimation();
  el.pieces?.forEach(halt);
  if (el.isGroup) el.traverse((child: any) => { child.stopAnimation(); child.pieces?.forEach(halt); });
}