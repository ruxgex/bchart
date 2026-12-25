// The lines of long parallel series, drawn by the core as one: see crowd.ts.
import { isString } from '../../util/util.ts';
import { pack } from '../../util/color.ts';
import { enableHover } from '../../core/states.ts';
import { BoundingRect } from '../../render/geom.ts';
import { Polyline } from '../../render/shapes.ts';
import { core, scratch } from '../../wasm/core.ts';
import { Crowd, drawn, looksOf, type Frame } from './crowd.ts';
import { LinkPath, linkShape } from './link.ts';
import { passes } from './routes.ts';

/** Wider lines, in pixels, are left to the canvas. */
const WIDEST = 4.2;
/** Below this width, in pixels, nobody can tell round corners and ends from others. */
const NARROW = 1.5;
/** Corners stick out up to this many times the width of a line, or else are cut off. */
const MITER = 10;
/** What curves are replaced by is nowhere further from them than this, in pixels. Browsers draw them no better. */
const WITHIN = 0.25;
/** With more opacities than this among lines of one colour, each line is painted by itself. */
const DEGREES = 4;

/** One line after the other; `starts` tells where each of them begins, and where the last one ends. Lines of two points can be `bends`: they have a control point each, NaN if they are straight. */
export interface Lines { points: Float32Array; starts: Uint32Array; bends?: Float32Array }
export interface StrandOptions {
  /** Makes the element of a single item. */
  make(i: number): any;
  /** What the items have in common; without a style for it, a state does not show. */
  states: () => Partial<Record<'emphasis' | 'blur' | 'select', any>>;
  focus: any; blurScope: string; disabled: boolean;
  /** As in polylines. */
  smooth?: number;
}

/** Reads the lines from the layouts of the items: lists of points, or else both ends and possibly a control point. */
export function linesFrom(data: any, polyline = false): Lines {
  const n = data.count(), starts = new Uint32Array(n + 1), places: number[][][] = [];
  let bends: Float32Array = null;
  for (let i = 0; i < n; i++) {
    const place = places[i] = data.getItemLayout(i) || [];
    starts[i + 1] = starts[i] + (polyline ? place.length : Math.min(place.length, 2));
    if (!polyline && place[2]) (bends ||= new Float32Array(n * 2).fill(NaN)).set(place[2], i * 2);
  }
  const points = new Float32Array(starts[n] * 2);
  places.forEach((place, i) => {
    for (let k = starts[i]; k < starts[i + 1]; k++) {
      const point = place[k - starts[i]];
      points[k * 2] = point[0];
      points[k * 2 + 1] = point[1];
    }
  });
  return { points, starts, bends };
}

/** A packed colour with an opacity on top; lines take turns in rounding it up and down, so that it is right for all of them together. */
const faded = (color: number, opacity: number, k: number) => ((Math.floor(Math.min((color >>> 24) * opacity, 255) + k * 0.5497004779 % 1) << 24) | (color & 0xffffff)) >>> 0;

/** Curves as lines with many points, none of them further away than `within`. */
function straighten({ points, starts, bends }: Lines, smooth: number, within: number): Lines {
  return scratch(alloc => {
    const xy = alloc('f32', points), from = bends ? alloc('f32', bends) : alloc('u32', starts), to = alloc('u32', starts.length);
    const cut = (room: number) => {
      const out = alloc('f32', room);
      const n = bends
        ? core().bc_bend(xy.ptr, xy.len, from.ptr, from.len, within, out.ptr, out.len, to.ptr, to.len)
        : core().bc_flatten(xy.ptr, xy.len, from.ptr, from.len, smooth, within, out.ptr, out.len, to.ptr, to.len);
      return { out, n: n >>> 0 };
    };
    const { out } = cut(cut(0).n * 2);
    return { points: out.view.slice(), starts: to.view.slice() };
  });
}

export class Strands extends Crowd {
  private lines: Lines;
  /** The same without curves, exact enough for this size. */
  private straight: Lines;
  private exact = 0;
  /** The coordinate that never turns back along any line, to find pieces faster: 0 is x, 1 is y. */
  private along: number;
  private options: StrandOptions;
  private strand: any;

  /** Takes the lines of all items; false if there is none. */
  load(data: any, lines: Lines, options: StrandOptions): boolean {
    const style = data.getVisual('style') || {}, { lineWidth = 1, shadowBlur = 0, shadowOffsetX = 0, shadowOffsetY = 0 } = style, { smooth = 0 } = options;
    this.ink = 'stroke';
    this.options = options;
    if (!this.lay(data, lines)) return false;
    this.looks = looksOf(data, null, 'stroke');
    this.strand = lines.bends ? new LinkPath() : new Polyline({ shape: { points: [], smooth } });
    // Sharp corners stick out.
    const reach = lineWidth * 5 + shadowBlur * 2 + Math.max(Math.abs(shadowOffsetX), Math.abs(shadowOffsetY)) + 1;
    this.reach = [reach, reach];
    this.wear({ ...style, fill: null, strokeNoScale: true });
    this.buildStates = () => {
      for (const [state, given] of Object.entries(options.states())) this.states[state as 'blur'] = { style: { ...given }, ...(state === 'emphasis' && { shape: { lift: 1 } }) } as any;
    };
    enableHover(this, options.focus, options.blurScope, options.disabled);
    return true;
  }
  private lay(data: any, lines: Lines): boolean {
    const { points, starts, bends } = lines, places = new Float32Array(data.count() * 2);
    let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
    const include = (x: number, y: number) => {
      if (x < x0) x0 = x;
      if (x > x1) x1 = x;
      if (y < y0) y0 = y;
      if (y > y1) y1 = y;
    };
    this.lines = lines;
    this.exact = 0;
    // Lines have no middle, they are just there.
    for (let i = 0; i < places.length / 2; i++) if (starts[i + 1] - starts[i] < 2) places[i * 2] = NaN;
    if (!this.settle(data, places)) return false;
    for (let k = 0; k < points.length; k += 2) include(points[k], points[k + 1]);
    // A curve runs inside of what is halfway to its control point.
    if (bends) for (let k = 0; k < points.length; k += 2) include((points[k] + bends[k >> 2 << 1]) / 2, (points[k + 1] + bends[(k >> 2 << 1) + 1]) / 2);
    if (this.options.smooth) {
      const { points: all } = this.cut();
      for (let k = 0; k < all.length; k += 2) include(all[k], all[k + 1]);
    }
    this.bounds = new BoundingRect(x0, y0, x1 - x0, y1 - y0);
    return x0 <= x1;
  }
  /** Moves the lines, which are otherwise the same as before. */
  place(lines: Lines) {
    this.lay(this.data, lines);
    this.moved();
  }
  /** Straight pieces that look like the lines at the size they have now. */
  private cut(): Lines {
    const { lines, stretch, options: { smooth } } = this;
    if (this.exact && (stretch <= this.exact * 1.2 || this.straight === lines)) return this.straight;
    this.straight = (smooth || lines.bends) && core() ? straighten(lines, smooth, WITHIN / stretch) : lines;
    this.exact = stretch;
    this.along = [0, 1].find(axis => this.isSteady(axis)) ?? -1;
    return this.straight;
  }
  private isSteady(axis: number): boolean {
    const { points, starts } = this.straight;
    for (let i = 0; i + 1 < starts.length; i++) for (let k = starts[i] + 1; k < starts[i + 1]; k++) if (points[k * 2 + axis] < points[k * 2 - 2 + axis]) return false;
    return true;
  }

  represent(series: any): this {
    super.represent(series);
    this.layered = this.busy;
    return this;
  }

  // ---- drawing
  /** Any of them may run through any part of the picture. */
  protected near(): Uint32Array { return null; }
  protected blends(mode: string) { return mode === 'lighter' && !this.looks.colors && this.isPlain(); }
  /** The core can draw them. */
  private isPlain(): boolean {
    const { stroke, lineWidth = 1, lineDash, lineCap, lineJoin, miterLimit, strokeOpacity, shadowBlur, shadowOffsetX, shadowOffsetY } = this.style, wide = lineWidth * this.dpr;
    return !!core() && !this.looks.odd && isString(stroke) && drawn(stroke) && wide > 0 && wide <= WIDEST && (!lineDash || lineDash === 'solid') && (strokeOpacity ?? 1) === 1 && !shadowBlur && !shadowOffsetX && !shadowOffsetY
      && (wide <= NARROW || ((lineCap || 'butt') === 'butt' && lineJoin !== 'round')) && (miterLimit ?? MITER) <= MITER;
  }
  protected draw(rows: Uint32Array, region: Frame) {
    if (!this.isPlain()) {
      this.sketch(rows, region);
      return;
    }
    const { style, dpr, looks: { colors, alphas } } = this, { points, starts } = this.cut(), { width, height } = region, ctx = this.layer(), thick = (style.lineWidth ?? 1) * dpr, miter = (style.lineJoin || 'miter') === 'miter' ? style.miterLimit ?? MITER : 0, [a, b, c, d, e, f] = this.toPixels(region);
    const list: number[] = [];
    for (let k = 0, n = rows ? rows.length : this.count(); k < n; k++) {
      const i = rows ? rows[k] : k;
      if (!this.isOut(i)) list.push(i);
    }
    // Lines of one colour can be drawn in any order, so those that are as strong as each other go together.
    const groups = new Map<number, number[]>(), wanted = Uint32Array.from(list);
    if (!colors) {
      if (!alphas) groups.set(style.opacity ?? 1, list);
      else for (const i of list) {
        const group = groups.get(alphas[i] * this.dimming);
        if (group) group.push(i);
        else if (groups.set(alphas[i] * this.dimming, [i]).size > DEGREES) break;
      }
    }
    scratch(alloc => {
      const pixels = alloc('u32', width * height), xy = alloc('f32', points.length), start = alloc('u32', starts), to = xy.view;
      for (let k = 0; k < points.length; k += 2) {
        const x = points[k], y = points[k + 1];
        to[k] = a * x + c * y + e;
        to[k + 1] = b * x + d * y + f;
      }
      if (groups.size && groups.size <= DEGREES) {
        const field = alloc('i16', width * height), color = pack(style.stroke), lighter = style.blend === 'lighter' ? 1 : 0;
        field.view.fill(0);
        for (const [opacity, group] of groups) {
          const some = alloc('u32', group);
          core().bc_splat_strands(field.ptr, field.len, width, height, xy.ptr, xy.len, start.ptr, start.len, some.ptr, some.len, thick, miter, (color >>> 24) / 255 * opacity, lighter);
        }
        core().bc_splat_resolve(field.ptr, field.len, width, 0, color & 0xffffff, lighter, width, height, pixels.ptr, pixels.len);
      } else {
        const some = alloc('u32', wanted), paints = this.paints(alloc, wanted, faded);
        core().bc_strands(pixels.ptr, pixels.len, width, height, xy.ptr, xy.len, start.ptr, start.len, some.ptr, some.len, paints.ptr, paints.len, thick, miter);
        core().bc_unpremultiply(pixels.ptr, pixels.len);
      }
      this.put(ctx, region, pixels);
    });
  }
  /** The points an item runs through. */
  private route(i: number): number[][] {
    const { points, starts, bends } = this.lines, out: number[][] = [];
    for (let k = starts[i]; k < starts[i + 1]; k++) out.push([points[k * 2], points[k * 2 + 1]]);
    if (bends) out.push([bends[i * 2], bends[i * 2 + 1]]);
    return out;
  }
  protected dressed(i: number, x: number, y: number): any {
    const { strand, placing: [scaleX, , , scaleY] } = this, route = this.route(i);
    strand.useStyle({ ...this.data.getItemVisual(i, 'style'), fill: null, strokeNoScale: true });
    strand.setShape(this.lines.bends ? linkShape(route) : { points: route });
    strand.attr({ x, y, scaleX, scaleY });
    strand.updateTransform();
    return strand;
  }

  // ---- the pointer
  /** The topmost line that is near enough. What is anywhere near is tested once more in the way single lines are. */
  protected find(x: number, y: number): number {
    const { points, starts } = this.cut(), { along, data, looks: { odd }, stretch } = this, [lx, ly] = this.transformCoordToLocal(x, y), at = along ? ly : lx;
    const reachOf = (width = 1) => Math.max(width, this.strokeContainThreshold) * 1.5 / stretch;
    let reach = reachOf(this.style.lineWidth);
    for (let i = this.count() - 1; i >= 0; i--) {
      if (odd) reach = reachOf(data.getItemVisual(i, 'style').lineWidth);
      let k = starts[i] + 1, end = starts[i + 1];
      if (along >= 0) {
        // The first piece that ends behind the place where the pointer reaches to.
        for (let last = end; k < last;) {
          const middle = (k + last) >> 1;
          if (points[middle * 2 + along] < at - reach) k = middle + 1; else last = middle;
        }
        while (end > k + 1 && points[end * 2 - 4 + along] > at + reach) end--;
      }
      while (k < end && !passes(points[k * 2 - 2], points[k * 2 - 1], points[k * 2], points[k * 2 + 1], lx, ly, reach)) k++;
      if (k < end && !this.isFound(i) && this.alone(i).contain(x, y)) return i;
    }
    return -1;
  }
  protected build(i: number): any { return this.options.make(i); }
}
Object.assign(Strands.prototype, { type: 'strands' });

/** All lines of a series as one element, or none if there is nothing to be seen. */
export function buildStrands(series: any, lines: Lines, options: StrandOptions, z2: number, data = series.getData()): Strands[] {
  const strands = new Strands({ z2 });
  return strands.load(data, lines, options) ? [strands.represent(series)] : [];
}
