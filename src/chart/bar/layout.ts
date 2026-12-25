// How wide bars are and where they go, side by side or stacked.
import { parsePercent } from '../../util/number.ts';
import { stackedDimension } from '../../model/series.ts';
import { bandWidth, isOrdinal } from '../../coord/axis.ts';
import { PRIORITY, registerLayout } from '../../core/registry.ts';

export interface BarColumn { bandWidth: number; offset: number; width: number }
export interface BarSettings { stack: string; width?: any; maxWidth?: any; minWidth?: any; gap?: any; categoryGap?: any; defaultGap?: any }

/** Shares a band among the stacks in it. */
export function shareBand(band: number, bars: BarSettings[]): Map<string, BarColumn> {
  interface Column { width: number; max: number; min: number }
  const columns = new Map<string, Column>(), size = (value: any) => parsePercent(value, band) || 0;
  let left = band, gapOption = bars[0]?.defaultGap || 0, categoryGap: any;
  for (const bar of bars) {
    let column = columns.get(bar.stack);
    if (!column) columns.set(bar.stack, column = { width: 0, max: 0, min: 0 });
    const width = size(bar.width);
    if (width && !column.width) {
      column.width = width;
      left -= Math.min(left, width);
    }
    column.max = size(bar.maxWidth) || column.max;
    column.min = size(bar.minWidth) || column.min;
    gapOption = bar.gap ?? gapOption;
    categoryGap = bar.categoryGap ?? categoryGap;
  }
  const between = size(categoryGap ?? `${Math.max(35 - columns.size * 4, 15)}%`), gap = parsePercent(gapOption, 1);
  let open = columns.size;
  const share = () => Math.max((left - between) / (open + (open - 1) * gap), 0);
  let width = share();
  for (const column of columns.values()) {
    let final = column.width || width;
    if (column.width) {
      if (column.max) final = Math.min(final, column.max);
      if (column.min) final = Math.max(final, column.min);
    } else {
      if (column.max && column.max < final) final = Math.min(column.max, left);
      if (column.min && column.min > final) final = column.min;
      if (final === width) continue;
    }
    column.width = final;
    left -= final + gap * final;
    open--;
  }
  width = share();
  let total = 0, last = 0;
  for (const column of columns.values()) {
    last = column.width ||= width;
    total += last * (1 + gap);
  }
  let offset = -(total - last * gap) / 2;
  const out = new Map<string, BarColumn>();
  columns.forEach((column, stack) => {
    out.set(stack, { bandWidth: band, offset, width: column.width });
    offset += column.width * (1 + gap);
  });
  return out;
}

export const stackOf = (series: any): string => `${series.get('stack') || `__ec_stack_${series.seriesIndex}`}`;
/** All visible series of a type, by the axis their bars stand on. */
export function byBaseAxis(ecModel: any, seriesType: string, system: string): Map<any, any[]> {
  const out = new Map<any, any[]>();
  ecModel.eachSeriesByType(seriesType, (series: any) => {
    if (series.coordinateSystem?.type !== system) return;
    const axis = series.getBaseAxis();
    if (!out.has(axis)) out.set(axis, []);
    out.get(axis).push(series);
  });
  return out;
}
/** Where bars start: the coordinate of zero, or of `startValue`. */
export const barStart = (axis: any): number => axis.dataToCoord(axis.scale.rawExtentInfo?.startValue ?? 0);

function layoutBars(series: any) {
  const system = series.coordinateSystem;
  if (system?.type !== 'cartesian2d' || series.isLarge?.()) return;
  const data = series.getData(), base = system.getBaseAxis(), value = system.getOtherAxis(base), across = value.isHorizontal();
  const own = data.mapDimension(value.dim), stacked = !!data.getCalculationInfo('stackedOnSeries') && stackedDimension(data, own) !== own;
  const values = data.column(own), at = data.column(data.mapDimension(base.dim)), totals = stacked ? data.column(stackedDimension(data, own)) : values;
  if (!values || !at) return;
  const start = value.toGlobalCoord(barStart(value)), least = series.get('barMinHeight') || 0, offset = data.getLayout('offset'), size = data.getLayout('size');
  const along = (v: number) => value.toGlobalCoord(value.dataToCoord(v));
  const [v, b, t] = [values.view, at.view, totals.view];
  for (let i = 0; i < data.count(); i++) {
    const raw = data.getRawIndex(i), end = along(t[raw]);
    let from = start;
    if (stacked) {
      const under = along(t[raw] - v[raw]);
      if (isFinite(under)) from = under;
    }
    let length = end - from;
    // Upright bars grow towards smaller coordinates.
    if (Math.abs(length) < least) length = (across ? length < 0 : length <= 0) ? -least : least;
    const side = base.toGlobalCoord(base.dataToCoord(b[raw])) + offset;
    data.setItemLayout(i, across ? { x: from, y: side, width: length, height: size } : { x: side, y: from, width: size, height: length });
  }
}

export function registerBarLayout(seriesType: string) {
  registerLayout(PRIORITY.VISUAL.LAYOUT, (ecModel: any) => {
    byBaseAxis(ecModel, seriesType, 'cartesian2d').forEach((list, axis) => {
      const band = bandWidth(axis, seriesType, 1).w;
      const columns = shareBand(band, list.map(series => ({
        stack: stackOf(series), width: series.get('barWidth'), maxWidth: series.get('barMaxWidth'), minWidth: series.get('barMinWidth') || (series.isLarge?.() ? 0.5 : 1),
        gap: series.get('barGap'), categoryGap: series.get('barCategoryGap'), defaultGap: series.get('defaultBarGap'),
      })));
      for (const series of list) {
        const { bandWidth: width, offset, width: size } = columns.get(stackOf(series));
        series.getData().setLayout({ bandWidth: width, offset, size });
      }
    });
  });
  registerLayout(PRIORITY.VISUAL.PROGRESSIVE_LAYOUT, { seriesType, reset: layoutBars });
}

/** `api.barLayout` of custom series. */
export function customBarLayout(options: any): any[] {
  const { axis, count = 0 } = options;
  if (!isOrdinal(axis.scale)) return undefined;
  const bars = Array.from({ length: count }, (_, i): BarSettings => ({
    stack: `${i}`, width: options.barWidth, maxWidth: options.barMaxWidth, minWidth: options.barMinWidth, gap: options.barGap, categoryGap: options.barCategoryGap,
  }));
  const columns = shareBand(bandWidth(axis).w, bars);
  return bars.map(({ stack }) => { const column = columns.get(stack); return { ...column, offsetCenter: column.offset + column.width / 2 }; });
}
