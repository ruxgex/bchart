// The rectangles of long heatmap and bar series, drawn by the core as one: see crowd.ts.
import { fade, pack } from '../../util/color.ts';
import { enableHover } from '../../core/states.ts';
import { Rect } from '../../render/shapes.ts';
import { core, scratch } from '../../wasm/core.ts';
import { Crowd, drawn, looksOf, type Frame } from './crowd.ts';

export interface TileOptions {
  /** Makes the element of a single item. */
  make(i: number): any;
  /** What the items have in common. */
  states: () => Record<'emphasis' | 'blur' | 'select', any>;
  focus: any; blurScope: string; disabled: boolean;
  radius?: any;
}

class Tiles extends Crowd {
  /** Width and height of every item. */
  private sizes: Float32Array;
  private options: TileOptions;
  private tile: any;

  /** `boxes` holds x, y, width and height of every item, with NaN for x if it is not shown. */
  load(data: any, boxes: Float32Array, options: TileOptions): boolean {
    const n = boxes.length / 4, points = new Float32Array(n * 2), sizes = this.sizes = new Float32Array(n * 2), style = data.getVisual('style') || {};
    let w = 0, h = 0;
    for (let i = 0; i < n; i++) {
      const width = sizes[i * 2] = boxes[i * 4 + 2], height = sizes[i * 2 + 1] = boxes[i * 4 + 3];
      points[i * 2] = boxes[i * 4] + width / 2;
      points[i * 2 + 1] = boxes[i * 4 + 1] + height / 2;
      if (Math.abs(width) > w) w = Math.abs(width);
      if (Math.abs(height) > h) h = Math.abs(height);
    }
    if (!this.settle(data, points)) return false;
    this.options = options;
    this.looks = looksOf(data);
    this.tile = new Rect();
    const more = (drawn(style.stroke) ? style.lineWidth ?? 1 : 0) + (style.shadowBlur || 0) * 2 + Math.max(Math.abs(style.shadowOffsetX || 0), Math.abs(style.shadowOffsetY || 0)) + 1;
    this.reach = [w / 2 + more, h / 2 + more];
    this.wear({ ...style });
    this.buildStates = () => {
      const { emphasis, blur, select } = options.states();
      this.states.emphasis = { style: { ...emphasis }, shape: { lift: 1 } } as any;
      this.states.blur = { style: { ...blur } } as any;
      this.states.select = { style: { ...select } } as any;
    };
    enableHover(this, options.focus, options.blurScope, options.disabled);
    return true;
  }
  protected draw(rows: Uint32Array, region: Frame) {
    if (!core() || this.looks.odd || this.options.radius || !this.isFlat()) {
      this.sketch(rows, region);
      return;
    }
    const { sizes, dpr, style } = this, { width, height } = region, ctx = this.layer();
    scratch(alloc => {
      const pixels = alloc('u32', width * height), xy = this.spots(alloc, rows, region), n = xy.len / 2, boxes = alloc('f32', n * 4);
      const colors = this.isUniform() ? null : this.paints(alloc, rows), field = colors ? null : alloc('u32', width * (height + 1)), from = xy.view, to = boxes.view;
      for (let k = 0; k < n; k++) {
        const i = rows ? rows[k] : k, w = sizes[i * 2] * dpr, h = sizes[i * 2 + 1] * dpr;
        to[k * 4] = from[k * 2] - w / 2;
        to[k * 4 + 1] = from[k * 2 + 1] - h / 2;
        to[k * 4 + 2] = w;
        to[k * 4 + 3] = h;
      }
      if (field) core().bc_rects_alike(field.ptr, field.len, width, height, boxes.ptr, boxes.len, fade(pack(style.fill), style.opacity ?? 1), pixels.ptr, pixels.len);
      else {
        pixels.view.fill(0);
        core().bc_rects(pixels.ptr, pixels.len, width, height, boxes.ptr, boxes.len, colors.ptr, colors.len);
        core().bc_unpremultiply(pixels.ptr, pixels.len);
      }
      this.put(ctx, region, pixels);
    });
  }
  protected dressed(i: number, x: number, y: number): any {
    const { tile, sizes } = this, width = sizes[i * 2], height = sizes[i * 2 + 1];
    tile.useStyle({ ...this.data.getItemVisual(i, 'style') });
    tile.setShape({ x: x - width / 2, y: y - height / 2, width, height, r: this.options.radius });
    return tile;
  }
  protected build(i: number): any { return this.options.make(i); }
}
Object.assign(Tiles.prototype, { type: 'tiles' });

/** All rectangles of a series as one element, or none if nothing is on screen. */
export function buildTiles(series: any, boxes: Float32Array, options: TileOptions, z2: number): Crowd[] {
  const tiles = new Tiles({ z2 });
  return tiles.load(series.getData(), boxes, options) ? [tiles.represent(series)] : [];
}
