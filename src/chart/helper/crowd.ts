// Long series as one element. The core draws all items into one bitmap; an item has an element of its own
// only while the pointer, an action or a selection calls for it, and is left out of the bitmap meanwhile.
import { isString } from '../../util/util.ts';
import { pack, premultiply, UNSET } from '../../util/color.ts';
import { ecData, EMPHASIS, lighter } from '../../core/states.ts';
import { settleElement } from '../../core/settle.ts';
import { paintList } from '../../render/canvas.ts';
import { BoundingRect } from '../../render/geom.ts';
import { grow } from '../../util/grow.ts';
import { Buf, core, scratch } from '../../wasm/core.ts';
import { Picture, type Frame } from './picture.ts';

/** Up to this many items are cheap enough as elements. */
export const MANY = 2000;
export type { Frame };
export type Alloc = Parameters<Parameters<typeof scratch>[0]>[0];

/** Whether the items of a series had better not be elements, given that the renderer has pixels; `label` is where it says how they are labelled. */
export function isCrowd(series: any, api: any, data = series.getData(), label = 'label'): boolean {
  const count = data.count();
  return count > MANY && !series.get([label, 'show']) && !series.isAnimationEnabled() && !(count <= 1e4 && series.isUniversalTransitionEnabled()) && hasPixels(api);
}
export const hasPixels = (api: any): boolean => api.getZr().painter.getType() === 'canvas';
/** With this many items in a chart, the pointer is on the last one at its place, also when one below it is highlighted. */
function isBusy(ecModel: any): boolean {
  let count = 0;
  ecModel.eachSeries((series: any) => { for (const { data } of series.getAllData()) count += data.count(); });
  return count > ecModel.get('hoverLayerThreshold');
}

/** How the items look different from what they have in common; null where they do not. */
export interface Looks {
  colors: Uint32Array; alphas: Float32Array;
  /** They differ in other ways, too. */
  odd: boolean;
}
export const filled = <T extends Uint32Array | Float32Array>(list: T, value: number): T => { list.fill(value); return list; };

/** `others` is called for items with visuals of their own, and tells whether these are out of the ordinary; `ink` is the part of the style that has the colour. */
export function looksOf(data: any, others?: (visual: any, i: number) => boolean, ink: 'fill' | 'stroke' = 'fill'): Looks {
  const { bulk } = data, own: any[] = data.ownVisuals(), n = data.count(), base = data.getVisual('style') || {}, plain = isString(base[ink]) ? pack(base[ink]) : UNSET;
  const out: Looks = { colors: bulk?.color || null, alphas: bulk?.opacity || null, odd: false };
  let mixed = false, faded = false;
  if (own.length) {
    for (let i = 0; i < n; i++) {
      const visual = own[i];
      if (!visual) continue;
      const { style } = visual;
      if (style) {
        for (const key in style) {
          const value = style[key];
          if (value === base[key]) continue;
          if (key === 'opacity') {
            if (!faded) {
              faded = true;
              out.alphas = out.alphas ? out.alphas.slice() : filled(new Float32Array(n), base.opacity ?? 1);
            }
            out.alphas[i] = value ?? 1;
          } else if (key === ink && isString(value) && isString(base[ink])) {
            if (!mixed) {
              mixed = true;
              out.colors = out.colors ? out.colors.slice() : filled(new Uint32Array(n), plain);
            }
            out.colors[i] = pack(value);
          } else out.odd = true;
        }
      }
      if (others?.(visual, i)) out.odd = true;
    }
  }
  return out;
}

/** Finds the points in a rectangle, from a row on; long lists are sorted into the cells of a grid by the core. */
class Finder {
  private xy: Buf<'f32'>; private start: Buf<'u32'>; private items: Buf<'u32'>;
  private grid: [number, number, number, number, number];
  private points: Float32Array;
  constructor(all: Float32Array, readonly from: number, { x, y, width, height }: Frame) {
    const points = this.points = all.subarray(from * 2), n = points.length / 2;
    if (n <= MANY * 2 || !core()) return;
    // About four points to a cell.
    const cell = Math.max(Math.sqrt(4 * width * height / n), Math.max(width, height) / 2000) || 1, nx = Math.ceil(width / cell) + 1, ny = Math.ceil(height / cell) + 1;
    this.grid = [x, y, cell, nx, ny];
    const xy = this.xy = Buf.from('f32', points), start = this.start = new Buf('u32', nx * ny + 1), items = this.items = new Buf('u32', n);
    core().bc_index_build(...this.grid, xy.ptr, xy.len, start.ptr, start.len, items.ptr, items.len);
  }
  get to() { return this.from + this.points.length / 2; }
  free() { for (const buf of [this.xy, this.start, this.items]) buf?.free(); }
  /** Row numbers in ascending order. */
  within(x0: number, y0: number, x1: number, y1: number): Uint32Array {
    const { from } = this, rows = this.search(x0, y0, x1, y1);
    return from ? rows.map(row => row + from) : rows;
  }
  private search(x0: number, y0: number, x1: number, y1: number): Uint32Array {
    const { points, grid, xy, start, items } = this;
    if (!grid) {
      const out: number[] = [];
      for (let i = 0; i * 2 < points.length; i++) {
        const x = points[i * 2], y = points[i * 2 + 1];
        if (x >= x0 && x <= x1 && y >= y0 && y <= y1) out.push(i);
      }
      return Uint32Array.from(out);
    }
    for (let room = 1024; ; room = Math.min(room * 16, items.len)) {
      const found = scratch(alloc => {
        const out = alloc('u32', room), n = core().bc_index_rect(...grid, xy.ptr, xy.len, start.ptr, start.len, items.ptr, items.len, x0, y0, x1, y1, out.ptr, out.len);
        return n < room || room >= items.len ? out.view.slice(0, n).sort() : null;
      });
      if (found) return found;
    }
  }
}

/** `kept` ones never go back into the picture. */
interface Own { el: any; over?: boolean; kept: boolean }
const STATES = ['emphasis', 'blur', 'select'];
const parts = (el: any): any[] => { if (!el.isGroup) return [el]; const out: any[] = []; el.traverse((part: any) => { if (!part.isGroup) out.push(part); }); return out; };
export const drawn = (paint: any) => paint != null && paint !== 'none';

export abstract class Crowd extends Picture {
  /** `lift` is above zero while the whole series is highlighted. */
  declare shape: { lift: number; [name: string]: any };
  data: any;
  /** The middle of every item in the group around the crowd; NaN for those that are not shown. */
  points: Float32Array;
  /** Single items do not react to the pointer. */
  mute = false;
  protected looks: Looks;
  /** Drawing order, if it is not that of the data. */
  protected order: Uint32Array = null;
  /** No part of an item is further from its place than this, sideways and upwards or downwards. */
  protected reach: [number, number];
  /** What the items are drawn with. */
  protected ink: 'fill' | 'stroke' = 'fill';
  /** Items that get an element of their own for a while stay in the picture below it, because drawing it again takes too long. */
  protected layered = false;
  /** See [[isBusy]]. */
  protected busy: boolean;
  /** The one before, if this one has the same items at the same places, and more after them. */
  protected before: Crowd = null;
  /** The opacity all items have when the series is in no state. */
  private opacity = 1;
  /** Each knows a stretch of the rows. */
  private finders: Finder[] = [];
  /** Items that have an element, by row. */
  protected own = new Map<number, Own>();
  private hit: number;
  private stage: any;

  /** An element that looks like an item in its normal state, with its middle at a point of the canvas; the same one every time. */
  protected abstract dressed(i: number, x: number, y: number): any;
  /** A new element for an item, to be put beside the crowd. */
  protected abstract build(i: number, x: number, y: number): any;

  getDefaultShape() { return { lift: 0 }; }
  count() { return this.points.length / 2; }

  /** Takes the places of the items; false if none of them is to be seen. */
  protected settle(data: any, points: ArrayLike<number>, hidden?: (i: number, x: number, y: number) => boolean): boolean {
    const { before } = this, from = before ? before.points.length : 0, own = before ? grow(before.points, points.length) : new Float32Array(points.length);
    let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
    for (let i = from; i < points.length; i += 2) {
      const x = points[i], y = points[i + 1];
      if (x !== x || y !== y || hidden?.(i / 2, x, y)) {
        own[i] = NaN;
        continue;
      }
      own[i] = x;
      own[i + 1] = y;
      if (x < x0) x0 = x;
      if (x > x1) x1 = x;
      if (y < y0) y0 = y;
      if (y > y1) y1 = y;
    }
    this.data = data;
    this.points = own;
    this.bounds = new BoundingRect(x0, y0, x1 - x0, y1 - y0);
    if (!before) return x0 <= x1;
    if (x0 <= x1) {
      this.news = this.bounds;
      this.bounds = before.bounds.clone();
      this.bounds.union(this.news);
    } else this.bounds = before.bounds;
    return true;
  }
  /** Takes on the look the items have in common. */
  protected wear(style: any) {
    this.useStyle(style);
    this.opacity = this.style.opacity ?? 1;
  }

  // ---- drawing
  protected direct(ctx: any, dpr: number, width: number, height: number) { paintList(ctx, this.each(null, 0, 0), dpr, width, height); }
  protected spread(): [number, number] { return this.reach; }
  protected isUniform(): boolean { const { colors, alphas, odd } = this.looks; return !colors && !alphas && !odd; }
  /** The items are filled with a plain colour and nothing else. */
  protected isFlat(): boolean {
    const { fill, stroke, lineWidth, shadowBlur, shadowOffsetX, shadowOffsetY, decal, fillOpacity } = this.style;
    return isString(fill) && !(drawn(stroke) && lineWidth !== 0) && !shadowBlur && !shadowOffsetX && !shadowOffsetY && !decal && (fillOpacity ?? 1) === 1;
  }

  /** Has the canvas draw one item after the other. */
  protected sketch(rows: Uint32Array, region: Frame) {
    const { frame, dpr } = this, ctx = this.layer();
    ctx.save();
    ctx.beginPath();
    ctx.rect(region.x - frame.x, region.y - frame.y, region.width, region.height);
    ctx.clip();
    ctx.clearRect(0, 0, frame.width, frame.height);
    paintList(ctx, this.each(rows, frame.x / dpr, frame.y / dpr), dpr, 0, 0);
    ctx.restore();
  }
  /** How long something of length 1 in the group around the crowd is on the canvas. */
  protected get stretch(): number { const [a, b] = this.placing; return Math.hypot(a, b); }
  /** From the group around the crowd to the pixels of a region. */
  protected toPixels(region: Frame): number[] {
    const { dpr } = this, out = this.placing.map(value => value * dpr);
    out[4] -= region.x;
    out[5] -= region.y;
    return out;
  }
  /** Positions within a region, in pixels; items with an element of their own are left out. */
  protected spots(alloc: Alloc, rows: Uint32Array, region: Frame): Buf<'f32'> {
    const { points, own } = this, n = rows ? rows.length : points.length / 2, out = alloc('f32', n * 2), xy = out.view, [a, b, c, d, e, f] = this.toPixels(region);
    for (let k = 0; k < n; k++) {
      const i = rows ? rows[k] : k, x = points[i * 2], y = points[i * 2 + 1];
      xy[k * 2] = a * x + c * y + e;
      xy[k * 2 + 1] = b * x + d * y + f;
    }
    if (own.size) {
      if (rows) for (let k = 0; k < n; k++) { if (own.has(rows[k])) xy[k * 2] = NaN; }
      else for (const i of own.keys()) xy[i * 2] = NaN;
    }
    return out;
  }
  /** Whether an item is left out of the picture. */
  protected isOut(i: number): boolean { const own = this.own.get(i); return !!own && (own.kept || !this.layered); }
  /** Whether the pointer finds an item by its own element. */
  protected isFound(i: number): boolean { const own = this.own.get(i); return !!own && (own.kept || !this.busy); }
  /** How much an opacity is changed by the state the series is in. */
  protected get dimming() { return this.opacity ? (this.style.opacity ?? 1) / this.opacity : 1; }
  /** Colours with their opacity, one for each row. */
  protected paints(alloc: Alloc, rows: Uint32Array, blend: (color: number, opacity: number, k: number) => number = premultiply): Buf<'u32'> {
    const { style, ink, shape: { lift }, looks: { colors, alphas }, dimming } = this, n = rows ? rows.length : this.points.length / 2, out = alloc('u32', n), list = out.view;
    const plain = pack(style[ink]), opacity = style.opacity ?? 1, given = !!this.states.emphasis?.style?.[ink] && lift > 0;
    const brighter = (v: number) => Math.min(255, v * (1 + lift / 10));
    for (let k = 0; k < n; k++) {
      const i = rows ? rows[k] : k;
      let color = colors && !given ? colors[i] : plain;
      if (lift && colors && !given && color !== UNSET) color = ((color & 0xff000000) | (brighter(color >>> 16 & 255) << 16) | (brighter(color >>> 8 & 255) << 8) | brighter(color & 255)) >>> 0;
      list[k] = color === UNSET ? 0 : blend(color, alphas ? alphas[i] * dimming : opacity, k);
    }
    return out;
  }
  /** Items one after the other, in the state the series is in. */
  protected *each(rows: Uint32Array, x: number, y: number): Iterable<any> {
    const { points, dimming } = this, n = rows ? rows.length : points.length / 2, uniform = this.isUniform();
    const emphasis = this.shape.lift && !uniform ? this.states.emphasis?.style : null;
    for (let k = 0; k < n; k++) {
      const i = rows ? rows[k] : k, [px, py] = this.transformCoordToGlobal(points[i * 2], points[i * 2 + 1]);
      if (px !== px || this.isOut(i)) continue;
      const el = this.dressed(i, px - x, py - y);
      if (uniform) el.useStyle(this.style);
      else {
        if (emphasis) Object.assign(el.style, lighter(emphasis, el.style.fill, el.style.stroke));
        if (dimming !== 1) el.style.opacity = (el.style.opacity ?? 1) * dimming;
      }
      yield el;
    }
  }

  // ---- the pointer
  /** The rows of items with their middle in a rectangle of the canvas, the topmost last. */
  protected near(x0: number, y0: number, x1: number, y1: number): Uint32Array {
    const { order } = this, [ax, ay] = this.transformCoordToLocal(x0, y0), [bx, by] = this.transformCoordToLocal(x1, y1);
    const found = this.search().map(finder => finder.within(Math.min(ax, bx), Math.min(ay, by), Math.max(ax, bx), Math.max(ay, by))), rows = found.length === 1 ? found[0] : Uint32Array.from(found.flatMap(list => Array.from(list)));
    if (order && rows.length) {
      const place = new Map<number, number>(), wanted = new Set(rows);
      order.forEach((i, k) => { if (wanted.has(i)) place.set(i, k); });
      rows.sort((a, b) => place.get(a) - place.get(b));
    }
    return rows;
  }
  /** Sees to it that all rows can be found. Those that have come last are only sorted together with older ones when there are about as many. */
  private search(): Finder[] {
    const { finders, points } = this, n = this.count();
    let from = finders.length ? finders[finders.length - 1].to : 0;
    if (from < n || !finders.length) {
      while (finders.length && finders[finders.length - 1].to - finders[finders.length - 1].from <= 2 * (n - from)) {
        const last = finders.pop();
        ({ from } = last);
        last.free();
      }
      finders.push(new Finder(points, from, this.bounds));
    }
    return finders;
  }
  private forget() {
    for (const finder of this.finders) finder.free();
    this.finders = [];
  }
  removeSelfFromZr() {
    super.removeSelfFromZr();
    this.forget();
  }
  /** To be called when the items have gone somewhere else. */
  protected moved() {
    this.forget();
    this.dirtyShape();
  }
  /** The topmost item at a point. */
  protected find(x: number, y: number): number {
    const [rx, ry] = this.spread(), rows = this.near(x - rx, y - ry, x + rx, y + ry);
    for (let k = rows.length - 1; k >= 0; k--) if (!this.isFound(rows[k]) && this.alone(rows[k]).contain(x, y)) return rows[k];
    return -1;
  }
  /** An item as it is on the canvas. */
  protected alone(i: number): any {
    const [x, y] = this.transformCoordToGlobal(this.points[i * 2], this.points[i * 2 + 1]);
    return this.dressed(i, x, y);
  }
  contain(x: number, y: number) {
    const i = this.hit = this.find(x, y);
    ecData(this).dataIndex = i < 0 ? null : i;
    return i >= 0;
  }
  /** What the pointer is over: the item, not all of them. */
  itemAt() { return this.mute ? this : this.data.getItemGraphicEl(this.hit, true); }

  // ---- elements for single items
  /** Gives an item an element; `kept` for good. In the picture it may be `missing` already. */
  make(i: number, kept = false, missing?: boolean): any {
    const { data, points } = this, x = points[i * 2];
    if (x !== x || !this.parent) return undefined;
    const el = this.build(i, x, points[i * 2 + 1]);
    el.key = `\0item${data.getRawIndex(i)}`;
    el.leave = null;
    // Among each other they keep the order of the data, whichever came first.
    const place = i / (data.count() * 1000);
    for (const part of parts(el)) part.z2 += place;
    const own: Own = { el, kept };
    el.onmouseover = () => { own.over = true; };
    el.onmouseout = () => { own.over = false; };
    if (this.busy && !kept) for (const part of parts(el)) part.contain = () => false;
    this.own.set(i, own);
    this.parent.add(el);
    data.setItemGraphicEl(i, el);
    el.hoverState = this.hoverState === EMPHASIS ? 0 : this.hoverState;
    settleElement(data.hostModel, el);
    if (!missing) this.repaint(i);
    this.watch(this.__zr);
    return el;
  }
  /** Has the picture follow when an item leaves it or comes back. */
  private repaint(i: number) { if (!this.layered) this.patch(this.alone(i).getPaintRect()); }
  /** Looks after every frame which elements are no longer needed. */
  private watch(stage: any) {
    if (this.stage === stage) return;
    this.stage?.off('rendered', this.tidy);
    this.stage = stage;
    stage?.on('rendered', this.tidy);
  }
  private tidy = () => {
    if (!this.__zr) { this.watch(null); return; }
    for (const [i, { el, over, kept }] of this.own) {
      if (over || kept || el.hoverState !== this.hoverState || el.heldBy || el.selected || el.dragging || el.animators.length) continue;
      this.own.delete(i);
      this.data.setItemGraphicEl(i, null);
      el.parent?.remove(el);
      this.repaint(i);
    }
    if (!this.own.size) this.watch(null);
  };
  protected succeed(old: Crowd, longer: boolean) {
    super.succeed(old, longer);
    this.before = null;
    if (longer) {
      this.finders = old.finders;
      old.finders = [];
    } else old.forget();
    old.watch(null);
  }
  /** Items the pointer or an action holds on to stay highlighted when the series is drawn again. */
  private adopt(old: Crowd) {
    for (const [i, { el, over }] of old.own) {
      const held = el.hoverState === EMPHASIS || el.heldBy, row = held ? this.data.indexOfRawIndex(old.data.getRawIndex(i)) : -1;
      const next = row >= 0 && this.data.getId(row) === old.data.getId(i) && (this.own.get(row)?.el || this.make(row, false, this.continuing));
      if (!next) {
        if (this.continuing && !this.own.has(i)) this.repaint(i);
        continue;
      }
      Object.assign(next, { hoverState: el.hoverState, heldBy: el.heldBy });
      this.own.get(row).over = over;
      el.__next = next;
    }
  }
  /** Stands for all items of a series from now on. */
  represent(series: any): this {
    const { data } = this;
    this.key = 'crowd';
    this.busy = isBusy(series.ecModel);
    this.leave = null;
    // Known now, so that it does not look like a change later.
    this.style.blend = series.get('blendMode') || null;
    this.takeOver = (old: Crowd) => { this.succeed(old, this.before === old && this.keepsShape(old)); };
    this.cursor = this.mute ? 'default' : series.getShallow('cursor') || 'pointer';
    Object.assign(ecData(this), { seriesIndex: series.seriesIndex, dataType: data.dataType });
    if (!this.mute) {
      data.batch = this;
      data.elementMaker = (i: number) => this.make(i);
    }
    return this;
  }
  /** Whether the state of the series, as far as it shows in the shape, is that of an earlier one. */
  private keepsShape(old: Crowd) { return Object.keys(this.shape).every(key => this.shape[key] === old.shape[key]); }
  /** Makes the elements that are needed from the start; `old` is what was on screen before. */
  join(old: Crowd) {
    const { data } = this;
    if (this.mute) return;
    if (data.hasItemOption) {
      const special: number[] = [], labelled: number[] = [];
      for (let i = 0; i < data.count(); i++) {
        if (data.hasOwn(i, ['label']) && data.getRawDataItem(i).label.show) labelled.push(i); else if (data.hasOwn(i, STATES)) special.push(i);
      }
      // Items with states of their own are to be seen in them also when the whole series changes; a great many are not worth it.
      for (const i of special.length > MANY ? labelled : labelled.concat(special)) this.make(i, true);
    }
    if (old && !old.mute) this.adopt(old);
  }
}
/** To be called when a view has put its crowd, if any, on screen. */
export function joinCrowd(view: { crowd: Crowd }, crowd: Crowd) {
  const old = view.crowd;
  view.crowd = crowd;
  crowd?.join(old);
}
