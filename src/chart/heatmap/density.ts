// The density field of heatmaps on maps: every point is a blurred disc, and where discs overlap
// the field gets denser. The core adds the discs up and colours the result.
import { putPixels } from '../../render/pixels.ts';
import { platform } from '../../render/text.ts';
import { core, scratch } from '../../wasm/core.ts';

interface Brush { size: number; alpha: Float32Array }
const brushes = new Map<string, Brush>();

/** A disc with a Gaussian blur, like the shadow of a circle on a canvas. */
function brushOf(radius: number, blur: number): Brush {
  const key = `${radius}|${blur}`, known = brushes.get(key);
  if (known) return known;
  const size = Math.max(2, Math.ceil((radius + blur) * 2)), middle = size / 2, sigma = Math.max(blur / 2, 1e-3), reach = Math.ceil(sigma * 3);
  let field = new Float32Array(size * size);
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) field[y * size + x] = Math.min(1, Math.max(0, radius + 0.5 - Math.hypot(x + 0.5 - middle, y + 0.5 - middle)));
  }
  const kernel = Array.from({ length: reach * 2 + 1 }, (_, i) => Math.exp(-((i - reach) ** 2) / (2 * sigma * sigma))), total = kernel.reduce((sum, value) => sum + value, 0);
  for (const [along, across] of [[1, size], [size, 1]]) {
    const next = new Float32Array(field.length);
    for (let row = 0; row < size; row++) {
      for (let i = 0; i < size; i++) {
        let sum = 0;
        for (let k = Math.max(-reach, -i); k <= Math.min(reach, size - 1 - i); k++) sum += field[row * across + (i + k) * along] * kernel[k + reach];
        next[row * across + i * along] = sum / total;
      }
    }
    field = next;
  }
  const brush = { size, alpha: field };
  if (brushes.size > 8) brushes.clear();
  brushes.set(key, brush);
  return brush;
}

export interface DensityOptions {
  width: number; height: number; pointSize: number; blurSize: number; minOpacity: number; maxOpacity: number;
  /** 256 colours from sparse to dense, as `0xAABBGGRR`. */
  ramp: Uint32Array;
}
/** `points` holds positions, `weights` how much each counts, from 0 to 1. */
export function densityImage(points: Float32Array, weights: Float32Array, { width, height, pointSize, blurSize, minOpacity, maxOpacity, ramp }: DensityOptions): any {
  const canvas = platform.createCanvas() as any, w = canvas.width = Math.max(0, Math.floor(width)), h = canvas.height = Math.max(0, Math.floor(height));
  const ctx = canvas.getContext?.('2d');
  if (!ctx || !w || !h) return canvas;
  const { size, alpha } = brushOf(pointSize, blurSize);
  scratch(alloc => {
    const field = alloc('f32', w * h), xy = alloc('f32', points), weight = alloc('f32', weights), brush = alloc('f32', alpha), colors = alloc('u32', ramp), pixels = alloc('u32', w * h);
    field.view.fill(0);
    core().bc_density(field.ptr, field.len, w, h, xy.ptr, xy.len, weight.ptr, weight.len, brush.ptr, brush.len, size);
    core().bc_colorize(field.ptr, field.len, colors.ptr, colors.len, minOpacity, maxOpacity, pixels.ptr, pixels.len);
    putPixels(ctx, pixels, 0, 0, w, h);
  });
  return canvas;
}
