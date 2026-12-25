// Elements that stand for a great many items and keep a picture of them, so that only what is new or
// has changed since the last frame has to be drawn.
import { putPixels } from '../../render/pixels.ts';
import { Path } from '../../render/element.ts';
import { BoundingRect } from '../../render/geom.ts';
import { platform } from '../../render/text.ts';
import type { Buf } from '../../wasm/core.ts';

/** With more changes than this between two frames everything is drawn again. */
const PATCHES = 64;

/** In pixels of the canvas. */
export interface Frame { x: number; y: number; width: number; height: number }
/** Something that is painted over all items at once, like the inside of all markers of a large series. */
interface Layer { canvas: any; alpha: number }

const alike = (a: any, b: any): boolean => {
  for (const key in a) if (a[key] !== b[key]) return false;
  for (const key in b) if (!(key in a)) return false;
  return true;
};
const covers = (outer: Frame, inner: Frame) =>
  inner.x >= outer.x && inner.y >= outer.y && inner.x + inner.width <= outer.x + outer.width && inner.y + inner.height <= outer.y + outer.height;
/** What is left of `outer` without `inner`: up to four rectangles around it. */
function minus(outer: Frame, inner: Frame): Frame[] {
  const { x, y, width, height } = outer, right = x + width, bottom = y + height;
  const x0 = Math.max(x, inner.x), y0 = Math.max(y, inner.y), x1 = Math.min(right, inner.x + inner.width), y1 = Math.min(bottom, inner.y + inner.height);
  if (x0 >= x1 || y0 >= y1) return [outer];
  return [
    { x, y, width, height: y0 - y }, { x, y: y1, width, height: bottom - y1 },
    { x, y: y0, width: x0 - x, height: y1 - y0 }, { x: x1, y: y0, width: right - x1, height: y1 - y0 },
  ].filter(part => part.width > 0 && part.height > 0);
}
const STILL = [1, 0, 0, 1, 0, 0];
const newCanvas = ({ width, height }: Frame) => Object.assign(platform.createCanvas() as any, { width, height });

export abstract class Picture extends Path {
  /** Around the middles of all items, or around the items if they do not stick out. */
  protected bounds: BoundingRect;
  protected dpr: number;
  protected frame: Frame;
  protected layers: Layer[] = [];
  /** Whether this one only adds items to those of an earlier update whose picture it has taken over. */
  protected continuing = false;
  /** Where the items are that have been added since the picture was made. */
  protected news: BoundingRect = null;
  /** Where new items are drawn before they are laid over the others. */
  private overlay: Layer[] = [];
  /** So many items are in the picture. */
  private shown = 0;
  private stale: boolean;
  private patches: BoundingRect[] = [];
  /** How the items were transformed when the picture was made. */
  private placed: number[];
  /** The size of the canvas the picture was made for. */
  private room = '';

  abstract count(): number;
  /** Draws the given items, or all, into a region of the picture. */
  protected abstract draw(rows: Uint32Array, region: Frame): void;
  /** The items in a rectangle of the canvas, the topmost last. */
  protected abstract near(x0: number, y0: number, x1: number, y1: number): Uint32Array;
  /** Without a picture in between, for ways of blending that would not come out the same. */
  protected abstract direct(ctx: any, dpr: number, width: number, height: number): void;
  /** How far items stick out of `bounds`, sideways and upwards or downwards. */
  protected abstract spread(): [number, number];

  getBoundingRect() { return this.bounds; }
  /** From the group around the picture to the canvas. */
  protected get placing(): number[] { return this.transform || STILL; }
  private onCanvas(rect: BoundingRect): BoundingRect {
    if (!this.transform) return rect;
    const out = rect.clone();
    out.applyTransform(this.transform);
    return out;
  }
  dirtyStyle() { this.stale = true; return super.dirtyStyle(); }
  dirtyShape() { this.stale = true; return super.dirtyShape(); }

  paint(ctx: any, dpr: number, width: number, height: number) {
    const { style: { blend }, frame: last, placing, placed } = this, frame = this.around(this.onCanvas(this.bounds), dpr, width, height), count = this.count(), room = `${width}|${height}`;
    if (blend && blend !== 'source-over' && !this.blends(blend)) {
      this.direct(ctx, dpr, width, height);
      return;
    }
    if (!(frame.width > 0 && frame.height > 0)) return;
    const moved = placed?.some((value, i) => value !== placing[i]);
    if (this.stale || !last || dpr !== this.dpr || room !== this.room || this.patches.length > PATCHES || (moved ? !this.shift(frame) : !covers(frame, last))) {
      Object.assign(this, { frame, dpr, room, stale: false });
      this.restart();
      this.draw(null, frame);
    } else {
      if (!moved && !covers(last, frame)) this.widen(frame);
      if (this.shown < count) this.add(count);
      const [rx, ry] = this.spread();
      for (const { x, y, width: w, height: h } of this.patches) {
        const x0 = Math.max(frame.x, Math.floor(x * dpr) - 1), y0 = Math.max(frame.y, Math.floor(y * dpr) - 1);
        const region = { x: x0, y: y0, width: Math.min(frame.x + frame.width, Math.ceil((x + w) * dpr) + 1) - x0, height: Math.min(frame.y + frame.height, Math.ceil((y + h) * dpr) + 1) - y0 };
        if (region.width > 0 && region.height > 0) this.draw(this.near(x - rx, y - ry, x + w + rx, y + h + ry), region);
      }
    }
    this.shown = count;
    this.placed = placing.slice();
    this.patches = [];
    this.news = null;
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    const { globalAlpha } = ctx, union = this.isUnion();
    // Otherwise opacity and shadow are part of the picture.
    if (!union) ctx.shadowColor = 'transparent';
    for (const { canvas, alpha } of this.layers) {
      ctx.globalAlpha = union ? globalAlpha * alpha : 1;
      ctx.drawImage(canvas, frame.x, frame.y);
    }
  }
  /** The pixels items with these bounds may reach. */
  private around({ x, y, width: w, height: h }: BoundingRect, dpr: number, width: number, height: number): Frame {
    const [rx, ry] = this.spread(), low = (v: number, reach: number) => Math.max(0, Math.floor((v - reach) * dpr));
    const high = (v: number, reach: number, size: number) => Math.min(size ? Math.round(size * dpr) : Infinity, Math.ceil((v + reach) * dpr)), left = low(x, rx), top = low(y, ry);
    return { x: left, y: top, width: high(x + w, rx, width) - left, height: high(y + h, ry, height) - top };
  }
  /** Makes room around what is there. */
  private widen(frame: Frame, { x, y } = this.frame) {
    for (const layer of this.layers) {
      const canvas = newCanvas(frame);
      canvas.getContext('2d').drawImage(layer.canvas, x - frame.x, y - frame.y);
      layer.canvas = canvas;
    }
    this.frame = frame;
  }
  /** Moves what is there and draws only what comes into sight; false if it takes more than that. */
  private shift(frame: Frame): boolean {
    const { placing, placed, dpr, frame: { x, y, width, height }, patches } = this, by = [4, 5].map(i => (placing[i] - placed[i]) * dpr), [dx, dy] = by.map(Math.round);
    if (patches.length || this.shown < this.count() || placed.some((value, i) => i < 4 && value !== placing[i]) || by.some((value, i) => Math.abs(value - [dx, dy][i]) > 1e-3)) return false;
    const there = { x: x + dx, y: y + dy, width, height };
    if (covers(frame, there) && covers(there, frame)) this.frame = frame; else this.widen(frame, there);
    for (const { x: left, y: top, width: w, height: h } of minus(frame, there)) patches.push(new BoundingRect(left / dpr, top / dpr, w / dpr, h / dpr));
    return true;
  }
  /** Lays items that have come after the others over them. */
  private add(count: number) {
    const { layers, frame, shown, news, dpr, room } = this, rows = new Uint32Array(count - shown), [width, height] = room.split('|').map(Number);
    if (!news) return;
    const region = this.around(this.onCanvas(news), dpr, width, height), { x, y, width: w, height: h } = region;
    if (!(w > 0 && h > 0)) return;
    for (let i = 0; i < rows.length; i++) rows[i] = shown + i;
    this.layers = this.overlay;
    this.draw(rows, region);
    this.layers.forEach(({ canvas }, k) => {
      const ctx = layers[k].canvas.getContext('2d');
      ctx.globalCompositeOperation = this.style.blend === 'lighter' ? 'lighter' : 'source-over';
      ctx.drawImage(canvas, x - frame.x, y - frame.y, w, h, x - frame.x, y - frame.y, w, h);
      ctx.globalCompositeOperation = 'source-over';
    });
    this.overlay = this.layers;
    this.layers = layers;
  }
  /** Called before everything is drawn again. */
  protected restart() {}
  /** Whether items can be drawn into a bitmap although they are to be blended like this. */
  protected blends(_mode: string): boolean { return false; }
  /** All items together are one shape. */
  protected isUnion(): boolean { return false; }

  /** What to draw a layer with, which has the size of the frame. */
  protected layer(k = 0, alpha = 1): any {
    const { frame, layers } = this, layer = layers[k] ||= { canvas: newCanvas(frame), alpha }, { canvas } = layer;
    layer.alpha = alpha;
    if (canvas.width !== frame.width || canvas.height !== frame.height) Object.assign(canvas, { width: frame.width, height: frame.height });
    return canvas.getContext('2d');
  }
  protected put(ctx: any, region: Frame, pixels: Buf<'u32'>) { putPixels(ctx, pixels, region.x - this.frame.x, region.y - this.frame.y, region.width, region.height); }
  /** Has a part of the picture drawn again. */
  protected patch(rect: BoundingRect) {
    this.patches.push(rect);
    this.markRedraw();
  }

  /** Takes the place of the picture of an earlier update, and goes on with it if this one only adds items at the end. */
  protected succeed(old: Picture, longer: boolean) {
    const { layers, overlay, frame, dpr, room, shown, placed, patches, news } = old;
    Object.assign(this, { layers, overlay, stale: true });
    old.layers = [];
    old.overlay = [];
    this.continuing = longer && !old.stale && !!frame && alike(this.style, old.style);
    if (!this.continuing) return;
    if (news) this.news = this.news ? this.news.clone() : news.clone();
    if (news) this.news.union(news);
    Object.assign(this, { frame, dpr, room, shown, placed, patches, stale: false });
  }
}
