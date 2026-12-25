import { isFunction } from '../../util/util.ts';
import { parsePercent } from '../../util/number.ts';
import { registerModel } from '../../model/component.ts';
import { registerComponentView } from '../../core/registry.ts';
import { buildSymbols } from '../../chart/helper/symbols.ts';
import { itemInside, MarkerModel, MarkerView, markerData, markerDimensions, registerMarker, resolveItem, seriesColor } from './marker.ts';

class MarkPointModel extends MarkerModel {
  static type = 'markPoint';
}

function pointOf(data: any, i: number, series: any, api: any): number[] {
  const model = data.getItemModel(i), system = series.coordinateSystem;
  const area = model.get('relativeTo') !== 'coordinate' ? { x: 0, y: 0, width: api.getWidth(), height: api.getHeight() }
    : system?.getArea?.() || { x: 0, y: 0, width: 0, height: 0 };
  const x = parsePercent(model.get('x'), area.width) + area.x, y = parsePercent(model.get('y'), area.height) + area.y;
  let point = [x, y];
  if (isNaN(x) || isNaN(y)) {
    if (series.getMarkerPosition) point = series.getMarkerPosition(data.getValues(data.dimensions, i));
    else if (system) point = system.dataToPoint([data.get(system.dimensions[0], i), data.get(system.dimensions[1], i)]);
    if (!isNaN(x)) point[0] = x;
    if (!isNaN(y)) point[1] = y;
  }
  return point;
}

class MarkPointView extends MarkerView {
  static type = 'markPoint';
  build(series: any, model: any, api: any) {
    const system = series.coordinateSystem;
    let items = model.get('data').map((item: any) => resolveItem(series, item));
    if (system) items = items.filter((item: any) => itemInside(system, item));
    const data = markerData(items, markerDimensions(series), model, !!system), points: number[] = [];
    model.setData(data);
    for (let i = 0; i < data.count(); i++) {
      const point = pointOf(data, i, series, api), item = data.getItemModel(i);
      data.setItemLayout(i, point);
      points.push(point?.[0], point?.[1]);
      const visual: any = { z2: item.get('z2') ?? 0, style: item.getModel('itemStyle').getItemStyle() };
      if (!visual.style.fill) visual.style.fill = seriesColor(series);
      for (const name of ['symbol', 'symbolSize', 'symbolRotate', 'symbolOffset', 'symbolKeepAspect']) {
        const value = item.getShallow(name);
        visual[name] = isFunction(value) ? value(model.getRawValue(i), model.getDataParams(i)) : value;
      }
      data.setItemVisual(i, visual);
    }
    return buildSymbols(data, points);
  }
}
registerModel(MarkPointModel);
registerComponentView(MarkPointView);
registerMarker('markPoint');
