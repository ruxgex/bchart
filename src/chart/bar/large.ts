// Bars of long series, drawn as one shape.
import { ecData } from '../../core/states.ts';
import { Path } from '../../render/element.ts';
import { stackedDimension } from '../../model/series.ts';
import { core, scratch } from '../../wasm/core.ts';
import { gridClip } from '../helper/clip.ts';
import { barStart } from './layout.ts';

/** `boxes` holds position, start, thickness and length of every bar, along the base axis first. */
export class LargeBars extends Path {
  /** Finds the item under a point. */
  rowAt: (x: number, y: number) => number;
  buildPath(ctx: any, { boxes, upright }: any) {
    for (let i = 0; i < boxes.length; i += 4) {
      if (upright) ctx.rect(boxes[i], boxes[i + 1], boxes[i + 2], boxes[i + 3]);
      else ctx.rect(boxes[i + 1], boxes[i], boxes[i + 3], boxes[i + 2]);
    }
  }
  contain(x: number, y: number) {
    const i = this.rowAt ? this.rowAt(x, y) : -1;
    ecData(this).dataIndex = i < 0 ? null : i;
    return i >= 0;
  }
}
Object.assign(LargeBars.prototype, { type: 'largeBar' });

/**
 * Bars at least a pixel wide are drawn one by one. Of narrower ones the core works out what every
 * column of pixels shows, so that the work left for the canvas depends on the width of the chart only.
 */
export function largeBars(series: any, api: any): any[] {
  const data = series.getData(), system = series.coordinateSystem, base = system.getBaseAxis(), value = system.getOtherAxis(base), upright = base.isHorizontal();
  const at = data.mapDimension(base.dim), own = data.mapDimension(value.dim), n = data.count(), area = system.getArea(), ratio = api.getDevicePixelRatio();
  const xs = data.column(at), values = data.column(own), stacked = !!data.getCalculationInfo('stackedOnSeries') && stackedDimension(data, own) !== own;
  if (!xs || !values) return [];
  const tops = stacked ? data.column(stackedDimension(data, own)) : values;
  const offset = data.getLayout('offset'), size = data.getLayout('size'), start = value.toGlobalCoord(barStart(value));
  const place = base.globalCoefficients(), scale = value.globalCoefficients(), [from, extent] = upright ? [area.x, area.width] : [area.y, area.height];
  const length = (v: number) => scale ? (scale.log ? Math.log(v) : v) * scale.slope + scale.offset : value.toGlobalCoord(value.dataToCoord(v));
  const along = (v: number) => place && !place.log ? v * place.slope + place.offset : base.toGlobalCoord(base.dataToCoord(v));
  const boxes: number[] = [], rows = data.contiguous;

  if (size * ratio < 1 && place && !place.log && rows >= 0 && core()) {
    const columns = Math.ceil(extent * ratio);
    scratch(alloc => {
      const x = xs.wasm(), top = tops.wasm(), under = alloc('f64', stacked ? n : 0), lo = alloc('f64', columns), hi = alloc('f64', columns);
      if (stacked) for (let i = 0; i < n; i++) under.view[i] = tops.view[rows + i] - values.view[rows + i];
      core().bc_bar_columns(x.ptr + rows * 8, n, under.ptr, under.len, top.ptr + rows * 8, n, place.slope * ratio, (place.offset + offset + size / 2 - from) * ratio, lo.ptr, columns, hi.ptr, columns);
      const low = lo.view, high = hi.view;
      for (let i = 0; i < columns; i++) {
        if (isNaN(low[i])) continue;
        // Without stacks the kernel measures from zero, which may not be where bars start.
        const a = stacked ? length(low[i]) : start, b = stacked ? length(high[i]) : low[i] < 0 && high[i] > 0 ? NaN : length(low[i] < 0 ? low[i] : high[i]);
        if (isNaN(b)) boxes.push(from + i / ratio, length(low[i]), 1 / ratio, length(high[i]) - length(low[i]));
        else boxes.push(from + i / ratio, a, 1 / ratio, b - a);
      }
    });
  } else {
    for (let i = 0; i < n; i++) {
      const raw = data.getRawIndex(i), v = values.view[raw], t = tops.view[raw], side = along(xs.view[raw]) + offset;
      if (isNaN(v) || isNaN(side) || side + size < from || side > from + extent) continue;
      const under = stacked ? length(t - v) : start, a = isFinite(under) ? under : start;
      boxes.push(side, a, size, length(t) - a);
    }
  }

  const bars: any = new LargeBars({ shape: { boxes, upright }, z2: 1 });
  bars.useStyle({ ...data.getVisual('style'), stroke: null });
  ecData(bars).seriesIndex = series.seriesIndex;
  bars.rowAt = (x: number, y: number) => {
    const [p, q] = upright ? [x, y] : [y, x], reach = Math.max(size / 2, 0.5), shift = offset + size / 2, seen = xs.view, upper = tops.view, mine = values.view;
    if (!area.contain(x, y)) return -1;
    let best = -1, nearest = Infinity;
    for (let i = 0; i < n; i++) {
      const raw = data.getRawIndex(i), distance = Math.abs(along(seen[raw]) + shift - p);
      if (distance > reach || distance >= nearest) continue;
      const a = stacked ? length(upper[raw] - mine[raw]) : start, b = length(upper[raw]);
      if (q < Math.min(a, b) || q > Math.max(a, b)) continue;
      best = i;
      nearest = distance;
    }
    return best;
  };
  const out: any[] = [bars];
  if (series.get('showBackground', true)) {
    const [low, height] = upright ? [area.y, area.height] : [area.x, area.width], full = boxes.slice();
    for (let i = 0; i < full.length; i += 4) {
      full[i + 1] = low;
      full[i + 3] = height;
    }
    const back = new LargeBars({ shape: { boxes: full, upright }, z2: 0, silent: true });
    back.useStyle(series.getModel('backgroundStyle').getItemStyle());
    out.unshift(back);
  }
  if (series.get('clip', true)) {
    for (const el of out) {
      const clip = gridClip(system, series);
      clip.enter = null;
      el.setClipPath(clip);
    }
  }
  return out;
}
