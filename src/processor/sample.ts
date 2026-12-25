// `sampling`: thins out series that have far more items than pixels.
import { isFunction } from '../util/util.ts';
import { PRIORITY, registerProcessor } from '../core/registry.ts';
import { Column, type SeriesData } from '../data/series-data.ts';
import { core, scratch } from '../wasm/core.ts';

const FOLDS: Record<string, number> = { average: 0, sum: 1, min: 2, max: 3 };

/** The values of the visible rows, one after another. */
function visible(data: SeriesData, dim: string): Float64Array {
  const { view } = data.column(dim), rows = data.rows, from = data.contiguous, n = data.count();
  if (!rows) return view.slice(from, from + n);
  const out = new Float64Array(n);
  for (let i = 0; i < n; i++) out[i] = view[rows[i]];
  return out;
}
/** Keeps the given items (positions among the visible ones). */
const pick = (data: SeriesData, items: ArrayLike<number>) => data.pickRows(Uint32Array.from(items, i => data.getRawIndex(i)));

export function lttbSample(data: SeriesData, dim: string, rate: number): SeriesData {
  const frame = Math.floor(1 / rate), out = data.cloneShallow();
  return scratch(alloc => {
    const ys = alloc('f64', visible(data, dim)), at = alloc('u32', Math.ceil(ys.len / frame) + 3);
    const n = core().bc_lttb(ys.ptr, ys.len, frame, at.ptr, at.len) >>> 0;
    return pick(out, at.view.slice(0, n));
  });
}
export function minmaxSample(data: SeriesData, dim: string, rate: number): SeriesData {
  const frame = Math.floor(1 / rate), ys = visible(data, dim), kept: number[] = [];
  for (let i = 0; i < ys.length; i += frame) {
    let lo = i, hi = i;
    for (let k = i; k < Math.min(i + frame, ys.length); k++) {
      if (ys[k] < ys[lo]) lo = k;
      if (ys[k] > ys[hi]) hi = k;
    }
    if (lo < hi) kept.push(lo, hi); else kept.push(hi, lo);
  }
  return pick(data.cloneShallow(), kept);
}
/** One item per frame, whose value `sampler` makes from those of the frame. */
export function foldSample(data: SeriesData, dim: string, rate: number, sampler: string | ((frame: ArrayLike<number>) => number), at?: (frame: ArrayLike<number>, value: number) => number): SeriesData {
  let frame = Math.floor(1 / rate);
  const ys = visible(data, dim), values: number[] = [], items: number[] = [];
  if (!isFunction(sampler) && FOLDS[sampler as string] !== undefined) {
    scratch(alloc => {
      const input = alloc('f64', ys), count = Math.ceil(ys.length / frame), y = alloc('f64', count), index = alloc('u32', count);
      const n = core().bc_fold(input.ptr, input.len, frame, FOLDS[sampler as string], y.ptr, y.len, index.ptr, index.len) >>> 0;
      values.push(...y.view.subarray(0, n));
      items.push(...index.view.subarray(0, n));
    });
  } else {
    for (let i = 0; i < ys.length; i += frame) {
      frame = Math.min(frame, ys.length - i);
      const slice = ys.subarray(i, i + frame), value = isFunction(sampler) ? sampler(slice) : slice[0];
      values.push(value);
      items.push(Math.min(i + (at ? at(slice, value) || 0 : Math.round(frame / 2)), ys.length - 1));
    }
  }
  const out = data.cloneShallow(), rows = items.map(i => data.getRawIndex(i));
  const column = new Column(data.rawTotal);
  column.view.set(data.column(dim).view);
  rows.forEach((row, k) => { column.view[row] = values[k]; });
  out.setColumn(dim, column);
  return out.pickRows(rows);
}

export function registerSampling(seriesType: string) {
  registerProcessor(PRIORITY.PROCESSOR.STATISTIC, {
    seriesType,
    reset(series: any, _ecModel: any, api: any) {
      const data: SeriesData = series.getData(), sampling = series.get('sampling'), system = series.coordinateSystem, count = data.count();
      if (!(count > 10) || system?.type !== 'cartesian2d' || !sampling) return;
      const base = system.getBaseAxis(), [a, b] = base.getExtent(), dim = data.mapDimension(system.getOtherAxis(base).dim);
      const rate = Math.round(count / (Math.abs(b - a) * (api.getDevicePixelRatio() || 1)));
      if (!isFinite(rate) || rate <= 1) return;
      if (sampling === 'lttb') series.setData(lttbSample(data, dim, 1 / rate));
      else if (sampling === 'minmax') series.setData(minmaxSample(data, dim, 1 / rate));
      else if (isFunction(sampling) || sampling === 'nearest' || FOLDS[sampling] !== undefined) series.setData(foldSample(data, dim, 1 / rate, sampling));
    },
  });
}
