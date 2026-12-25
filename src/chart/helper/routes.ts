// The lines of a large series: drawn in portions into one picture, to which added lines are added.
import { curve, BoundingRect } from '../../render/geom.ts';
import { paintList } from '../../render/canvas.ts';
import { Path } from '../../render/element.ts';
import { grow } from '../../util/grow.ts';
import { ecData } from '../../core/states.ts';
import { Picture } from './picture.ts';
import { placing } from './points.ts';

/** Lines are looked for in groups of this many. */
const GROUP = 64;
/** Curves are tested as this many straight pieces. */
const CHORDS = 16;

/** Where the lines run: one after the other, `starts` tells where each one begins. */
export interface Routes {
  /** Describes how the places come about; null if they may be different ones next time. */
  key: string;
  raw: any;
  points: Float32Array; starts: Uint32Array;
  /** Left, top, right and bottom of every group of lines. */
  boxes: Float32Array;
  curveness: number;
}

const bendX = (x0: number, y0: number, x1: number, y1: number, curveness: number) => (x0 + x1) / 2 - (y0 - y1) * curveness;
const bendY = (x0: number, y0: number, x1: number, y1: number, curveness: number) => (y0 + y1) / 2 - (x1 - x0) * curveness;

/** Works out the places of the lines, or only of those that are not in `known` yet. */
export function routesOf(series: any, known: Routes): Routes {
  const system = series.coordinateSystem, raw = series.getRawData(), n = series.getData().count(), polyline = !!series.get('polyline');
  const curveness = polyline ? 0 : series.get(['lineStyle', 'curveness']) || 0, key = n === raw.count() ? placing(system, [`${polyline}`, `${curveness}`]) : null;
  const old = key && known?.key === key && known.raw === raw ? known : null, from = old ? old.starts.length - 1 : 0;
  if (old && from === n) return old;
  const starts = old ? grow(old.starts, n + 1) : new Uint32Array(n + 1), coords: number[][] = [], at: number[] = [];
  for (let i = from; i < n; i++) {
    const size = series.getLineCoordsCount(i);
    starts[i + 1] = starts[i] + (size < 2 ? 0 : polyline ? size : 2);
  }
  const points = old ? grow(old.points, starts[n] * 2) : new Float32Array(starts[n] * 2);
  for (let i = from; i < n; i++) {
    series.getLineCoords(i, coords);
    for (let k = starts[i], end = starts[i + 1], c = 0; k < end; k++, c++) {
      const [x, y] = system.dataToPoint(coords[c], undefined, at);
      points[k * 2] = x;
      points[k * 2 + 1] = y;
    }
  }
  const groups = Math.ceil(n / GROUP), first = Math.floor(from / GROUP), boxes = new Float32Array(groups * 4);
  if (old) boxes.set(old.boxes.subarray(0, first * 4));
  for (let g = first; g < groups; g++) boxes.set(around(points, starts, curveness, g * GROUP, Math.min((g + 1) * GROUP, n)), g * 4);
  // The object stays the same for as long as lines are only added.
  return Object.assign(old || {} as Routes, { key, raw, points, starts, boxes, curveness });
}
/** Left, top, right and bottom of some of the lines. */
function around(points: Float32Array, starts: Uint32Array, curveness: number, from: number, to: number): [number, number, number, number] {
  let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
  const include = (x: number, y: number) => {
    if (x < x0) x0 = x;
    if (x > x1) x1 = x;
    if (y < y0) y0 = y;
    if (y > y1) y1 = y;
  };
  for (let k = starts[from] * 2, end = starts[to] * 2; k < end; k += 2) {
    include(points[k], points[k + 1]);
    if (!curveness || k & 2) continue;
    const a = points[k], b = points[k + 1], c = points[k + 2], d = points[k + 3];
    include(bendX(a, b, c, d, curveness), bendY(a, b, c, d, curveness));
  }
  return [x0, y0, x1, y1];
}

/** Whether a piece of a line passes a point at this distance or less. */
export function passes(x0: number, y0: number, x1: number, y1: number, x: number, y: number, reach: number): boolean {
  if ((x < x0 - reach && x < x1 - reach) || (x > x0 + reach && x > x1 + reach) || (y < y0 - reach && y < y1 - reach) || (y > y0 + reach && y > y1 + reach)) return false;
  const dx = x1 - x0, dy = y1 - y0, t = Math.max(0, Math.min(1, ((x - x0) * dx + (y - y0) * dy) / (dx * dx + dy * dy || 1)));
  return Math.hypot(x - x0 - t * dx, y - y0 - t * dy) <= reach;
}

/** Some of the lines as one path. */
class Bundle extends Path {
  declare shape: { from: number; to: number };
  constructor(private owner: RoutesPicture) { super(); }
  buildPath(ctx: any, { from, to }: any) { this.owner.trace(ctx, from, to); }
}

export class RoutesPicture extends Picture {
  private points: Float32Array;
  private starts: Uint32Array;
  private boxes: Float32Array;
  private curveness: number;
  private reach: number;
  private portion: number;
  private bundle: Bundle;

  constructor(private routes: Routes, series: any) {
    super();
    const { points, starts, boxes, curveness } = routes, style = series.getModel('lineStyle').getLineStyle(), stroke = series.getData().getVisual('style')?.stroke;
    Object.assign(this, { points, starts, boxes, curveness });
    this.useStyle({ ...style, fill: null, strokeNoScale: true, ...stroke && { stroke }, blend: series.get('blendMode') || null });
    // As in ECharts, lines add up only where they belong to different portions.
    const step = Math.round(+series.getProgressive() || 0);
    this.portion = step && this.count() >= series.getProgressiveThreshold() ? step : Infinity;
    const { lineWidth = 1, shadowBlur = 0, shadowOffsetX = 0, shadowOffsetY = 0 } = this.style;
    // Sharp corners stick out.
    this.reach = lineWidth * (series.get('polyline') ? 5 : 1) + shadowBlur * 2 + Math.max(Math.abs(shadowOffsetX), Math.abs(shadowOffsetY)) + 1;
    const [x0, y0, x1, y1] = this.whole();
    this.bounds = new BoundingRect(x0, y0, x1 - x0, y1 - y0);
    this.key = 'large';
    this.leave = null;
    this.cursor = 'default';
    this.takeOver = (old: RoutesPicture) => { this.follow(old); };
    ecData(this).seriesIndex = series.seriesIndex;
  }
  private whole(): number[] {
    const { boxes } = this, out = [Infinity, Infinity, -Infinity, -Infinity];
    for (let i = 0; i < boxes.length; i += 4) for (let k = 0; k < 4; k++) if (k < 2 ? boxes[i + k] < out[k] : boxes[i + k] > out[k]) out[k] = boxes[i + k];
    return out;
  }
  private follow(old: RoutesPicture) {
    const { points, starts, curveness } = this, longer = old.routes === this.routes, from = old.count();
    if (longer && from < this.count()) {
      const [x0, y0, x1, y1] = around(points, starts, curveness, from, this.count());
      if (x0 <= x1) this.news = new BoundingRect(x0, y0, x1 - x0, y1 - y0);
    }
    this.succeed(old, longer && old.portion === this.portion);
  }

  count() { return this.starts.length - 1; }
  protected spread(): [number, number] { return [this.reach, this.reach]; }
  protected near(): Uint32Array { return new Uint32Array(0); }
  protected blends(mode: string) { return mode === 'lighter'; }

  // ---- drawing
  trace(ctx: any, from: number, to: number) {
    const { points, starts, curveness } = this;
    for (let i = from; i < to; i++) {
      let k = starts[i] * 2;
      const end = starts[i + 1] * 2;
      if (k >= end) continue;
      const x0 = points[k++], y0 = points[k++];
      ctx.moveTo(x0, y0);
      if (curveness > 0) {
        const x1 = points[k], y1 = points[k + 1];
        ctx.quadraticCurveTo(bendX(x0, y0, x1, y1, curveness), bendY(x0, y0, x1, y1, curveness), x1, y1);
      } else for (; k < end; k += 2) ctx.lineTo(points[k], points[k + 1]);
    }
  }
  /** One path with all lines, for renderers without pixels. */
  buildPath(ctx: any) { this.trace(ctx, 0, this.count()); }
  private *bundles(from: number, x: number, y: number): Iterable<any> {
    const { portion } = this, bundle = this.bundle ||= new Bundle(this), count = this.count();
    bundle.useStyle(this.style);
    bundle.attr({ x: -x, y: -y });
    bundle.updateTransform();
    for (; from < count; from += portion) {
      bundle.setShape({ from, to: Math.min(from + portion, count) });
      yield bundle;
    }
  }
  protected draw(rows: Uint32Array) {
    const { frame, dpr } = this, ctx = this.layer();
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.clearRect(0, 0, frame.width, frame.height);
    paintList(ctx, this.bundles(rows ? rows[0] : 0, frame.x / dpr, frame.y / dpr), dpr, 0, 0);
  }
  protected direct(ctx: any, dpr: number, width: number, height: number) { paintList(ctx, this.bundles(0, 0, 0), dpr, width, height); }

  // ---- the pointer
  rowAt(x: number, y: number): number {
    const { boxes } = this, reach = Math.max(this.style.lineWidth || 1, 1) / 2;
    for (let g = 0; g * 4 < boxes.length; g++) {
      if (x < boxes[g * 4] - reach || y < boxes[g * 4 + 1] - reach || x > boxes[g * 4 + 2] + reach || y > boxes[g * 4 + 3] + reach) continue;
      for (let i = g * GROUP, end = Math.min(i + GROUP, this.count()); i < end; i++) if (this.passes(i, x, y, reach)) return i;
    }
    return -1;
  }
  private passes(i: number, x: number, y: number, reach: number): boolean {
    const { points, starts, curveness } = this, from = starts[i] * 2, end = starts[i + 1] * 2;
    if (!(curveness > 0)) {
      for (let k = from; k + 3 < end; k += 2) if (passes(points[k], points[k + 1], points[k + 2], points[k + 3], x, y, reach)) return true;
      return false;
    }
    const x0 = points[from], y0 = points[from + 1], x1 = points[from + 2], y1 = points[from + 3], cx = bendX(x0, y0, x1, y1, curveness), cy = bendY(x0, y0, x1, y1, curveness);
    if (from >= end || x < Math.min(x0, x1, cx) - reach || x > Math.max(x0, x1, cx) + reach || y < Math.min(y0, y1, cy) - reach || y > Math.max(y0, y1, cy) + reach) return false;
    for (let k = 1, px = x0, py = y0; k <= CHORDS; k++) {
      const qx = curve.quadraticAt(x0, cx, x1, k / CHORDS), qy = curve.quadraticAt(y0, cy, y1, k / CHORDS);
      if (passes(px, py, qx, qy, x, y, reach)) return true;
      px = qx;
      py = qy;
    }
    return false;
  }
  contain(x: number, y: number) {
    const i = this.rowAt(x, y);
    ecData(this).dataIndex = i < 0 ? null : i;
    return i >= 0;
  }
}
Object.assign(RoutesPicture.prototype, { type: 'routes' });
