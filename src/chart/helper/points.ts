// Screen positions of items, for charts made of points and lines.
import { stackedDimension } from '../../model/series.ts';
import { PRIORITY, registerLayout } from '../../core/registry.ts';
import type { Column, Places } from '../../data/series-data.ts';
import { core, scratch } from '../../wasm/core.ts';

/** The dimensions that place an item, with stacked values replaced by their running total. */
export const pointDimensions = (data: any, system: any): string[] =>
  system.dimensions.map((dim: string) => stackedDimension(data, data.mapDimension(dim))).slice(0, 2);

/** Everything the place of an item depends on besides its values, with `dims` for what the caller adds, or null if that is not known. */
export function placing(system: any, dims: string[]): string {
  if (system.type === 'geo') return system.projection ? null : [...dims, ...Object.values(system.view.overall)].join();
  const axes = system.type === 'cartesian2d' ? system.getAxes().map((axis: any) => axis.globalCoefficients()) : [];
  return axes.length && axes.every(Boolean) ? [...dims, ...axes.flatMap(({ slope, offset, log }: any) => [slope, offset, !!log])].join() : null;
}

/** `points`: `[x0, y0, x1, y1, …]`; NaN where there is no value. */
export function computePlaces(series: any): Places {
  const data = series.getData(), system = series.coordinateSystem, n = data.count(), dims = pointDimensions(data, system), [a, b] = dims.map(dim => dim == null ? null : data.column(dim));
  // Sums of stacked series are other ones in every update.
  const known = data.getDimensionInfo(dims[0]) && !dims.some(dim => data.getDimensionInfo(dim)?.isCalculationCoord);
  return data.placesOf(known ? placing(system, dims) : null, (out: Float32Array, from: number) => {
    if (a) fill(out, from, n, data, system, a, b); else out.fill(NaN);
  });
}
function fill(out: Float32Array, from: number, n: number, data: any, system: any, a: Column, b: Column) {
  const x = system.type === 'cartesian2d' && system.getAxis('x').globalCoefficients(), y = x && system.getAxis('y').globalCoefficients();
  if (x && y && a.buf && b?.buf && !x.log && !y.log) {
    // Long columns live in wasm memory, where the core places them all at once.
    const { rows } = data, skip = (data.contiguous + from) * 8, count = n - from;
    scratch(alloc => {
      const to = alloc('f32', count * 2), kernels = core();
      if (rows) {
        const picked = alloc('u32', rows);
        kernels.bc_points_at(a.buf.ptr, a.buf.len, b.buf.ptr, b.buf.len, picked.ptr, picked.len, x.slope, x.offset, y.slope, y.offset, to.ptr, to.len);
      } else kernels.bc_points(a.buf.ptr + skip, count, b.buf.ptr + skip, count, x.slope, x.offset, y.slope, y.offset, to.ptr, to.len);
      out.set(to.view, from * 2);
    });
    return;
  }
  const xs = a.view, ys = b?.view;
  if (x && y && ys && !a.values && !b.values) {
    for (let i = from; i < n; i++) {
      const raw = data.getRawIndex(i), u = x.log ? Math.log(xs[raw]) : xs[raw], v = y.log ? Math.log(ys[raw]) : ys[raw];
      out[i * 2] = u * x.slope + x.offset;
      out[i * 2 + 1] = v * y.slope + y.offset;
    }
    return;
  }
  const point: number[] = [], pair: any[] = [];
  for (let i = from; i < n; i++) {
    const raw = data.getRawIndex(i);
    pair[0] = xs[raw];
    if (ys) pair[1] = ys[raw];
    const at = system.dataToPoint(ys ? pair : pair[0], undefined, point);
    out[i * 2] = at?.[0];
    out[i * 2 + 1] = at?.[1];
  }
}
export function pointsLayout(seriesType: string) {
  registerLayout(PRIORITY.VISUAL.LAYOUT, {
    seriesType,
    reset(series: any) {
      if (!series.coordinateSystem) return;
      const places = computePlaces(series);
      series.getData().setLayout({ places, points: places.points });
    },
  });
}
export const missing = (x: number, y: number) => !isFinite(x) || !isFinite(y);
