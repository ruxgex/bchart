import { isArray, isNumber, merge } from '../../util/util.ts';
import { parsePercent } from '../../util/number.ts';
import { registerModel } from '../../model/component.ts';
import { stackedDimension } from '../../model/series.ts';
import { registerComponentView } from '../../core/registry.ts';
import { SeriesData } from '../../data/series-data.ts';
import { buildLink, linkScopes, linkVisible } from '../../chart/helper/link.ts';
import {
  isEndless, isStatistic, itemInside, markedAxes, MarkerModel, MarkerView, markerData, markerDimensions, registerMarker, resolveItem, seriesColor, statistic,
} from './marker.ts';

class MarkLineModel extends MarkerModel {
  static type = 'markLine';
}

/** Turns an item into `[from, to, both merged]`. */
function expand(series: any, model: any, item: any): any[] {
  let parts: any[] = item;
  if (!isArray(item)) {
    const { type, xAxis, yAxis } = item, system = series.coordinateSystem;
    if (!isStatistic(type) && xAxis == null && yAxis == null) parts = [];
    else {
      let axis: any, value: any;
      if (xAxis != null || yAxis != null) {
        axis = system.getAxis(yAxis != null ? 'y' : 'x');
        value = yAxis ?? xAxis;
      } else {
        const marked = markedAxes(item, series), data = series.getData();
        axis = marked.valueAxis;
        value = statistic(data, stackedDimension(data, marked.valueDim), type);
      }
      const precision = model.get('precision'), at = axis.dim === 'x' ? 0 : 1;
      if (precision >= 0 && isNumber(value)) value = +value.toFixed(Math.min(precision, 20));
      // From one end of the axis to the other.
      const from: any[] = [], to: any[] = [];
      from[1 - at] = -Infinity;
      to[1 - at] = Infinity;
      from[at] = to[at] = value;
      parts = [{ ...item, type: null, coord: from }, { coord: to }, { type, valueIndex: item.valueIndex, value }];
    }
  }
  const from = resolveItem(series, parts[0]), to = resolveItem(series, parts[1]), both = { ...parts[2] };
  both.type = both.type || null;
  merge(both, from);
  merge(both, to);
  return [from, to, both];
}

function inside(system: any, [from, to]: any[]): boolean {
  if (!from || !to) return false;
  if (system.type === 'cartesian2d' && from.coord && to.coord) {
    // Lines across the whole grid only need their one value to be in range.
    for (const k of [0, 1]) {
      if (isEndless(from.coord[1 - k]) && isEndless(to.coord[1 - k]) && from.coord[k] === to.coord[k] && system.getAxis(system.dimensions[k]).containData(from.coord[k])) return true;
    }
  }
  return itemInside(system, from) && itemInside(system, to);
}

function endPoint(data: any, i: number, end: number, series: any, api: any): number[] {
  const model = data.getItemModel(i), system = series.coordinateSystem;
  const x = parsePercent(model.get('x'), api.getWidth()), y = parsePercent(model.get('y'), api.getHeight());
  if (!isNaN(x) && !isNaN(y)) return [x, y];
  const dims = system.dimensions, value = [data.get(dims[0], i), data.get(dims[1], i)];
  const point = series.getMarkerPosition ? series.getMarkerPosition(data.getValues(data.dimensions, i)) : system.dataToPoint(value);
  if (system.type === 'cartesian2d') {
    const k = isEndless(value[0]) ? 0 : isEndless(value[1]) ? 1 : -1;
    if (k >= 0) {
      const axis = system.getAxis(k ? 'y' : 'x');
      point[k] = axis.toGlobalCoord(axis.getExtent()[end]);
    }
  }
  if (!isNaN(x)) point[0] = x;
  if (!isNaN(y)) point[1] = y;
  return point;
}

const SYMBOL_KEYS = ['symbol', 'symbolSize', 'symbolRotate', 'symbolOffset'];
class MarkLineView extends MarkerView {
  static type = 'markLine';
  build(series: any, model: any, api: any) {
    const system = series.coordinateSystem, dims = markerDimensions(series);
    let items = model.get('data').map((item: any) => expand(series, model, item));
    if (system) items = items.filter((item: any) => inside(system, item));
    const ends = [0, 1].map(k => markerData(items.map((item: any) => item[k]), dims, model, !!system));
    const data = new SeriesData([], model);
    data.initData(items.map((item: any) => item[2]));
    data.hasItemOption = true;
    model.setData(data);

    const color = seriesColor(series), pairs: any = {}, out: any[] = [], keys = data.keys(), scopeOf = linkScopes(data);
    for (const key of SYMBOL_KEYS) {
      const value = model.get(key);
      pairs[key] = isArray(value) ? value : [value, value];
    }
    for (let i = 0; i < data.count(); i++) {
      const item = data.getItemModel(i), visual: any = { z2: item.get('z2') ?? 0, style: item.getModel('lineStyle').getLineStyle() };
      ends.forEach((side, k) => {
        const own = side.getItemModel(i), name = k ? 'toSymbol' : 'fromSymbol';
        // An array for the size means width and height here, also when it comes from the shared options.
        for (const key of SYMBOL_KEYS) visual[name + key.slice(6)] = own.get(key, key !== 'symbolSize') ?? pairs[key][k];
        visual[name + 'KeepAspect'] = own.get('symbolKeepAspect');
      });
      if (visual.style.stroke == null) visual.style.stroke = ends[0].getItemModel(i).getModel('itemStyle').getItemStyle().fill ?? color;
      data.setItemVisual(i, visual);
      const points = ends.map((side, k) => endPoint(side, i, k, series, api));
      data.setItemLayout(i, points);
      if (!linkVisible(points)) continue;
      const el = buildLink(data, i, scopeOf(i));
      el.key = keys[i];
      data.setItemGraphicEl(i, el);
      out.push(el);
    }
    return out;
  }
}
registerModel(MarkLineModel);
registerComponentView(MarkLineView);
registerMarker('markLine');
