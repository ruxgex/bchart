import { isString, mergeAll } from '../../util/util.ts';
import { modifyAlpha } from '../../util/color.ts';
import { parsePercent } from '../../util/number.ts';
import { registerModel } from '../../model/component.ts';
import { registerComponentView } from '../../core/registry.ts';
import { enableHover, stateStyles } from '../../core/states.ts';
import { SeriesData } from '../../data/series-data.ts';
import { labelModels, setLabel } from '../../label/style.ts';
import { Polygon } from '../../render/shapes.ts';
import { isEndless, itemInside, MarkerModel, MarkerView, markerDimensions, registerMarker, resolveItem, seriesColor, zoneInside } from './marker.ts';

class MarkAreaModel extends MarkerModel {
  static type = 'markArea';
}

/** Merges the two corners of an area; sides that are not given are endless. */
function expand(series: any, item: any): any {
  if (!item?.[0] || !item[1]) return;
  const a = resolveItem(series, item[0]), b = resolveItem(series, item[1]);
  for (const k of [0, 1]) {
    a.coord[k] ??= -Infinity;
    b.coord[k] ??= Infinity;
  }
  return { ...mergeAll([{}, a, b]), coord: [a.coord, b.coord], x0: a.x, y0: a.y, x1: b.x, y1: b.y };
}
function inside(system: any, item: any): boolean {
  if (!item) return false;
  const [from, to] = item.coord, a = { coord: from, x: item.x0, y: item.y0 }, b = { coord: to, x: item.x1, y: item.y1 };
  if (system.type !== 'cartesian2d') return itemInside(system, a) || itemInside(system, b);
  return (isEndless(from[0]) && isEndless(to[0])) || (isEndless(from[1]) && isEndless(to[1])) || zoneInside(system, a, b);
}

const CORNERS = [['x0', 'y0'], ['x1', 'y0'], ['x1', 'y1'], ['x0', 'y1']];
function corner(data: any, i: number, dims: string[], series: any, api: any): number[] {
  const model = data.getItemModel(i), system = series.coordinateSystem;
  const x = parsePercent(model.get(dims[0]), api.getWidth()), y = parsePercent(model.get(dims[1]), api.getHeight());
  if (!isNaN(x) && !isNaN(y)) return [x, y];
  const value = dims.map(dim => data.get(dim, i));
  let point: number[];
  if (series.getMarkerPosition) {
    // Corners may be given in any order; ends of a category belong to the larger one.
    const a = data.getValues(['x0', 'y0'], i), b = data.getValues(['x1', 'y1'], i), from = system.clampData(a), to = system.clampData(b);
    const pick = [0, 1].map(k => (dims[k].endsWith('0')) === (from[k] > to[k]) ? b[k] : a[k]);
    point = series.getMarkerPosition(pick, dims, true);
  } else point = system.dataToPoint(system.clampData ? system.clampData(value) : value, true);
  if (system.type === 'cartesian2d') {
    const k = isEndless(value[0]) ? 0 : isEndless(value[1]) ? 1 : -1;
    if (k >= 0) {
      const axis = system.getAxis(k ? 'y' : 'x');
      point[k] = axis.toGlobalCoord(axis.getExtent()[dims[k].endsWith('0') ? 0 : 1]);
    }
  }
  if (!isNaN(x)) point[0] = x;
  if (!isNaN(y)) point[1] = y;
  return point;
}
/** Whether any of the area is within the range of both axes. */
const overlaps = (data: any, i: number, system: any) => ['x', 'y'].every(dim => {
  const { scale } = system.getAxis(dim), [min, max] = scale.getExtent(), a = scale.parse(data.get(dim + 0, i)), b = scale.parse(data.get(dim + 1, i));
  return !(min > Math.max(a, b) || max < Math.min(a, b));
});

class MarkAreaView extends MarkerView {
  static type = 'markArea';
  build(series: any, model: any, api: any) {
    const system = series.coordinateSystem;
    let items = model.get('data').map((item: any) => expand(series, item));
    if (system) items = items.filter((item: any) => inside(system, item));
    const types = markerDimensions(series);
    const dims = system ? ['x0', 'y0', 'x1', 'y1'].map((name, k) => ({ name, type: types[k % 2].type })) : types;
    const data = new SeriesData(dims, model);
    data.initData(items, null, system ? (item, _name, _i, k) => item.coord[k >> 1][k % 2] : item => item.value);
    data.hasItemOption = true;
    model.setData(data);

    const color = seriesColor(series), keys = data.keys(), out: any[] = [];
    for (let i = 0; i < data.count(); i++) {
      const points = CORNERS.map(dims => corner(data, i, dims, series, api)), item = data.getItemModel(i);
      const style = item.getModel('itemStyle').getItemStyle();
      if (!style.fill) style.fill = isString(color) ? modifyAlpha(color, 0.4) : color;
      if (!style.stroke) style.stroke = color;
      data.setItemLayout(i, { points, allClipped: !overlaps(data, i, system) });
      data.setItemVisual(i, { style, z2: item.get('z2') ?? 0 });
      if (data.getItemLayout(i).allClipped) continue;
      const el: any = new Polygon({ shape: { points }, z2: item.get('z2') ?? 0 });
      el.useStyle(style);
      el.buildStates = () => stateStyles(el, item);
      setLabel(el, labelModels(item), {
        labelFetcher: model, labelDataIndex: i, defaultText: data.getName(i) || '', inheritColor: isString(style.fill) ? modifyAlpha(style.fill, 1) : '#000',
      });
      enableHover(el, null, null, item.get(['emphasis', 'disabled']));
      el.key = keys[i];
      el.leave = null;
      data.setItemGraphicEl(i, el);
      out.push(el);
    }
    return out;
  }
}
registerModel(MarkAreaModel);
registerComponentView(MarkAreaView);
registerMarker('markArea');
