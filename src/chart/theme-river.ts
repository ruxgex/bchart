// Theme rivers: streams along a time axis, stacked around a common middle, whose widths show values.
import { parsePercent } from '../util/number.ts';
import { registerModel } from '../model/component.ts';
import { SINGLE } from '../model/refer.ts';
import { dimensionType, SeriesModel } from '../model/series.ts';
import { registerChartView, registerLayout } from '../core/registry.ts';
import { ecData, enableHover, stateStyles } from '../core/states.ts';
import { ChartView } from '../core/view.ts';
import { nameValue } from '../component/tooltip-markup.ts';
import { filterItemsByLegend, LegendItems } from '../processor/basic.ts';
import { createDimensions } from '../data/dimensions.ts';
import { SeriesData } from '../data/series-data.ts';
import { labelModels, setLabel } from '../label/style.ts';
import { openFromLeft } from './helper/clip.ts';
import { AreaPath } from './line/path.ts';

/** One stream, with its items in the order of the axis. */
interface Layer { name: string; indices: number[]; /** Which of the times each item belongs to. */ slots?: number[]; points?: number[]; below?: number[] }

export class ThemeRiverSeriesModel extends SeriesModel {
  static type = 'series.themeRiver';
  static dependencies = ['singleAxis'];
  init(option: any, parent: any, ecModel: any) {
    super.init(option, parent, ecModel);
    this.legendVisualProvider = new LegendItems(() => this.getData(), () => this.getRawData());
  }
  getInitialData(option: any): SeriesData {
    const axisModel = this.getReferringComponents('singleAxis', SINGLE).models[0], kind = axisModel.get('type');
    const rows = (option.data || []).filter((row: any) => row?.[2] !== undefined), times = new Map<string, any>(), names = new Map<any, Set<string>>();
    for (const [time, , name] of rows) {
      if (!times.has(`${time}`)) times.set(`${time}`, time);
      if (!names.has(name)) names.set(name, new Set());
      names.get(name).add(`${time}`);
    }
    // Every stream runs along the whole river, with no width where it has no value.
    for (const [name, own] of names) for (const [key, time] of times) if (!own.has(key)) rows.push([time, 0, name]);
    const dimensions = createDimensions(rows, {
      coordDimensions: [{ name: 'single', ordinalMeta: kind === 'category' ? axisModel.getOrdinalMeta() : null }],
      dimensionsDefine: [{ name: 'time', type: dimensionType(kind) }, { name: 'value', type: 'float' }, { name: 'name', type: 'ordinal' }],
      encodeDefine: { single: 0, value: 1, itemName: 2 },
    });
    const data = new SeriesData(dimensions, this);
    data.initData(rows);
    return data;
  }
  getLayerSeries(): Layer[] {
    const data = this.getData(), known = data.getLayout('layers');
    if (known) return known;
    const time = data.mapDimension('single'), layers = new Map<string, Layer>();
    for (let i = 0; i < data.count(); i++) {
      const name = data.getName(i);
      if (!layers.has(name)) layers.set(name, { name, indices: [] });
      layers.get(name).indices.push(i);
    }
    const out = [...layers.values()];
    for (const { indices } of out) indices.sort((a, b) => data.get(time, a) - data.get(time, b));
    data.setLayout('layers', out);
    return out;
  }
  /** The item of each stream that is nearest to a place on the axis. */
  getAxisTooltipData(dims: string | string[], value: number) {
    const data = this.getData(), dim = [].concat(dims)[0], dataIndices: number[] = [];
    let nestestValue: number;
    for (const { indices } of this.getLayerSeries()) {
      let best = -1, least = Infinity;
      for (const i of indices) {
        const at = data.get(dim, i), distance = Math.abs(at - value);
        if (distance <= least) { least = distance; best = i; nestestValue = at; }
      }
      dataIndices.push(best);
    }
    return { dataIndices, nestestValue };
  }
  /** The middle of the stream at the time of the item. */
  getTooltipPosition(i: number) {
    for (const { indices, slots, points, below } of this.getLayerSeries()) {
      const k = slots?.[indices.indexOf(i)] * 2;
      if (k >= 0) return [(points[k] + below[k]) / 2, (points[k + 1] + below[k + 1]) / 2];
    }
  }
  formatTooltip(i: number) { const data = this.getData(); return nameValue({ name: data.getName(i), value: data.get(data.mapDimension('value'), i) }); }
}
registerModel(ThemeRiverSeriesModel);
filterItemsByLegend('themeRiver');

registerLayout((ecModel: any) => {
  ecModel.eachSeriesByType('themeRiver', (series: ThemeRiverSeriesModel) => {
    const system = series.coordinateSystem as any, data = series.getData(), time = data.mapDimension('single'), width = data.mapDimension('value'), layers = series.getLayerSeries();
    const rect = system.getRect(), flat = system.getAxis().orient === 'horizontal', size = flat ? rect.height : rect.width, [before, after] = series.get('boundaryGap').map((gap: any) => parsePercent(gap, size));
    const places = new Map<number, number>(), order: number[] = [];
    for (const { indices } of layers) for (const i of indices) { const at = data.get(time, i); if (!places.has(at) && !isNaN(at)) { places.set(at, 0); order.push(at); } }
    order.sort((a, b) => a - b).forEach((at, k) => { places.set(at, k); });
    const total = new Float64Array(order.length), widths = layers.map(({ indices }) => {
      const own = new Float64Array(order.length);
      for (const i of indices) { const k = places.get(data.get(time, i)), value = data.get(width, i); if (k != null && value) { own[k] += value; total[k] += value; } }
      return own;
    });
    const widest = total.reduce((a, b) => Math.max(a, b), 0), scale = widest > 0 ? (size - before - after) / widest : 0, start = (flat ? rect.y : rect.x) + before;
    const along = order.map(at => system.dataToPoint(at)[flat ? 0 : 1]), edge = total.map(sum => start + (widest - sum) / 2 * scale);
    const line = () => along.flatMap((at, k) => (flat ? [at, edge[k]] : [edge[k], at]));
    layers.forEach((layer, n) => {
      layer.slots = layer.indices.map(i => places.get(data.get(time, i)));
      layer.points = line();
      widths[n].forEach((value, k) => { edge[k] += value * scale; });
      layer.below = line();
    });
  });
});

class ThemeRiverView extends ChartView {
  static type = 'themeRiver';
  render(series: ThemeRiverSeriesModel) {
    const data = series.getData(), emphasis = series.getModel('emphasis'), margin = series.get(['label', 'margin']), flat = (series.coordinateSystem as any).getAxis().orient === 'horizontal' ? 0 : 1;
    this.paint(series.getLayerSeries().map(({ name, indices, slots, points, below }) => {
      const el: any = new AreaPath({ shape: { points, below, smooth: 0.4, belowSmooth: 0.4 } }), last = indices[indices.length - 1], style = data.getItemVisual(last, 'style');
      el.key = name;
      el.leave = null;
      el.enter = openFromLeft(el, 10, 50);
      el.useStyle(style);
      el.buildStates = () => { stateStyles(el, series); };
      setLabel(el, labelModels(series), { labelDataIndex: last, defaultText: data.getName(last), inheritColor: style.fill, specified: { normal: { verticalAlign: 'middle' } } });
      el.setTextConfig({ position: null, local: true });
      const label = el.getTextContent(), middle = [(points[0] + below[0]) / 2, (points[1] + below[1]) / 2];
      if (label) { label.x = middle[0] - (flat ? 0 : margin); label.y = middle[1] - (flat ? margin : 0); }
      for (const i of indices) data.setItemGraphicEl(i, el);
      enableHover(el, emphasis.get('focus'), emphasis.get('blurScope'), emphasis.get('disabled'));
      // The pointer is on the item whose place on the axis is nearest.
      el.contain = (x: number, y: number) => {
        if (!AreaPath.prototype.contain.call(el, x, y)) return false;
        const at = el.transformCoordToLocal(x, y)[flat], away = (k: number) => Math.abs(points[2 * slots[k] + flat] - at);
        let best = 0;
        for (let k = 1; k < indices.length; k++) if (away(k) < away(best)) best = k;
        ecData(el).dataIndex = indices[best];
        return true;
      };
      return el;
    }));
  }
  /** An axis pointer touches all streams, which is no reason to light them all up. */
  highlight(series: any, ecModel: any, api: any, payload: any) { if (!payload.notBlur) super.highlight(series, ecModel, api, payload); }
}
registerChartView(ThemeRiverView);
