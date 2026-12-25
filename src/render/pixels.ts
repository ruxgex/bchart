// Bitmaps made by the core: what it draws many alike marks with, and how the result reaches a canvas.
import { core, type Buf } from '../wasm/core.ts';
import { brushSingle } from './canvas.ts';
import { platform } from './text.ts';

/** Marks are drawn to the nearest quarter of a pixel. */
export const PHASES = 4;
const TILES = PHASES * PHASES;

/** Copies pixels (`0xAABBGGRR`, straight alpha) from wasm memory to a canvas. */
export function putPixels(ctx: any, pixels: Buf<'u32'>, x: number, y: number, width: number, height: number) {
  let image: any;
  if (typeof ImageData === 'function') image = new ImageData(new Uint8ClampedArray(core().memory.buffer as ArrayBuffer, pixels.ptr, width * height * 4), width, height);
  else {
    image = ctx.createImageData(width, height);
    new Uint32Array(image.data.buffer).set(pixels.view);
  }
  ctx.putImageData(image, x, y);
}

/** A canvas of at least this size, wiped; the same one every time. */
let desk: any;
function clean(width: number, height: number): any {
  if (!desk) {
    const canvas = platform.createCanvas() as any;
    desk = canvas?.getContext?.('2d', { willReadFrequently: true });
    if (!desk) return null;
  }
  const { canvas } = desk;
  // Setting the size wipes it.
  canvas.width = Math.max(width, 1);
  canvas.height = Math.max(height, 1);
  return desk;
}

export interface Sprites {
  size: number;
  /** `size * size` straight-alpha pixels for every position within a pixel, one picture after the other. */
  pixels: Uint32Array;
}
/** Pictures of an element that is drawn around its own origin, or null if they would be larger than `limit`. */
export function spritesOf(el: any, dpr: number, limit: number): Sprites {
  el.x = el.y = 0;
  el.updateTransform();
  const { x, y, width, height } = el.getPaintRect(), reach = Math.max(-x, -y, x + width, y + height) * dpr;
  const size = Math.max(1, Math.ceil((reach + 1) / 4)) * 8;
  if (!(size <= limit)) return null;
  const ctx = clean(size, size * TILES);
  if (!ctx) return null;
  for (let tile = 0; tile < TILES; tile++) {
    // The core rounds a position down to a phase, so each picture shows the middle of what it stands for.
    el.x = (size / 2 - 0.5 + (tile % PHASES + 0.5) / PHASES) / dpr;
    el.y = (tile * size + size / 2 - 0.5 + (Math.floor(tile / PHASES) + 0.5) / PHASES) / dpr;
    el.updateTransform();
    brushSingle(ctx, el, dpr);
  }
  return { size, pixels: new Uint32Array(ctx.getImageData(0, 0, size, size * TILES).data.buffer) };
}
