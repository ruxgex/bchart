// Box plots, and the data transform that works out quartiles and outliers.
import { isArray, isFunction, isString } from '../util/util.ts';
import { parsePercent, quantile } from '../util/number.ts';
import { registerModel } from '../model/component.ts';
import { registerTransform } from '../data/transform.ts';
import { bandWidth } from '../coord/axis.ts';
import { PRIORITY, registerChartView, registerLayout } from '../core/registry.ts';
import { stateStyles } from '../core/states.ts';
import { Path } from '../render/element.ts';
import { BoxSeriesModel, BoxView, type BoxLayout } from './helper/box.ts';
import { byBaseAxis } from './bar/layout.ts';

export class BoxplotSeriesModel extends BoxSeriesModel { static type = 'series.boxplot'; }
Object.assign(BoxplotSeriesModel.prototype, { valueNames: ['min', 'Q1', 'median', 'Q3', 'max'], visualDrawType: 'stroke' });

registerLayout(PRIORITY.VISUAL.LAYOUT, (ecModel: any) => {
  byBaseAxis(ecModel, 'boxplot', 'cartesian2d').forEach((list, axis) => {
    const band = bandWidth(axis, 'boxplot', 1).w, room = band * 0.8 - 2, count = list.length, gap = room / count * 0.3, width = (room - gap * (count - 1)) / count;
    list.forEach((series, i) => {
      const bounds = series.get('boxWidth'), [least, most] = (isArray(bounds) ? bounds : [bounds, bounds]).map((bound: any) => parsePercent(bound, band) || 0);
      layoutBoxes(series, (width - room) / 2 + i * (gap + width), Math.min(Math.max(width, least), most));
    });
  });
});

function layoutBoxes(series: BoxplotSeriesModel, offset: number, width: number) {
  const data = series.getData(), system = series.coordinateSystem, upright = series.getWhiskerBoxesLayout() === 'horizontal', [c, v] = upright ? [0, 1] : [1, 0];
  const at = data.mapDimension(upright ? 'x' : 'y'), dims = data.mapDimensionsAll(upright ? 'y' : 'x');
  if (at == null || dims.length < 5) return;
  const side = (point: number[], sign: number) => { const out = point.slice(); out[c] += sign * width / 2; return out; };
  for (let i = 0; i < data.count(); i++) {
    const base = data.get(at, i);
    const [least, first, median, third, most] = dims.map((dim: string) => {
      const value = data.get(dim, i);
      if (isNaN(value) || isNaN(base)) return [NaN, NaN];
      const point = system.dataToPoint(upright ? [base, value] : [value, base]);
      point[c] += offset;
      return point;
    });
    const layout: BoxLayout = {
      baseline: median[v],
      ends: [side(first, -1), side(first, 1), side(third, 1), side(third, -1), least, first, most, third, ...[least, most, median].flatMap(point => [side(point, -1), side(point, 1)])],
    };
    data.setItemLayout(i, layout);
  }
}

class Box extends Path {
  buildPath(ctx: any, { points }: any) {
    for (let i = 0; i < 4; i++) ctx[i ? 'lineTo' : 'moveTo'](points[i][0], points[i][1]);
    ctx.closePath();
    for (let i = 4; i < points.length; i++) ctx[i % 2 ? 'lineTo' : 'moveTo'](points[i][0], points[i][1]);
  }
}
Object.assign(Box.prototype, { type: 'boxplotBoxPath' });

class BoxplotView extends BoxView {
  static type = 'boxplot';
  render(series: BoxplotSeriesModel) { this.paint(this.boxes(series)); }
  box(data: any, i: number, { ends }: BoxLayout) {
    const el = new Box({ shape: { points: ends } }), item = data.getItemModel(i);
    el.useStyle(data.getItemVisual(i, 'style'));
    el.buildStates = () => stateStyles(el, item);
    return el;
  }
}

export interface BoxplotOptions { boundIQR?: number | 'none'; itemNameFormatter?: string | ((params: { value: number }) => string) }

/** Quartiles, whiskers and outliers of every row. */
export function prepareBoxplotData(rows: number[][], { boundIQR, itemNameFormatter }: BoxplotOptions = {}) {
  const boxData: any[][] = [], outliers: any[][] = [], extreme = boundIQR === 'none' || boundIQR === 0;
  rows.forEach((row, value) => {
    const sorted = row.slice().sort((a, b) => a - b), [first, median, third] = [0.25, 0.5, 0.75].map(p => quantile(sorted, p));
    const least = sorted[0], most = sorted[sorted.length - 1], bound = ((boundIQR as number) ?? 1.5) * (third - first);
    const low = extreme ? least : Math.max(least, first - bound), high = extreme ? most : Math.min(most, third + bound);
    const name = isFunction(itemNameFormatter) ? itemNameFormatter({ value }) : isString(itemNameFormatter) ? itemNameFormatter.replace('{value}', `${value}`) : `${value}`;
    boxData.push([name, low, first, median, third, high]);
    for (const item of sorted) if (item < low || item > high) outliers.push([name, item]);
  });
  return { boxData, outliers };
}
registerTransform({
  type: 'echarts:boxplot',
  transform({ upstream, config }: any) {
    if (upstream.sourceFormat !== 'arrayRows') throw new Error('source data is not applicable for this boxplot transform. Expect number[][].');
    const { boxData, outliers } = prepareBoxplotData(upstream.getRawData(), config);
    return [{ dimensions: ['ItemName', 'Low', 'Q1', 'Q2', 'Q3', 'High'], data: boxData }, { data: outliers }];
  },
});

registerModel(BoxplotSeriesModel);
registerChartView(BoxplotView);
