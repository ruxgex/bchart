// Moves the axis pointers to a position, finds the items there, and tells the tooltip about them.
import { queryDataIndex } from '../../model/refer.ts';
import { pointerInfo, type AxisInfo } from './info.ts';

interface Item { seriesIndex: number; dataIndex: number; dataIndexInside: number }
interface Shown { value: any; items: Item[] }

const missing = (point: number[]) => !(isFinite(point[0]) && isFinite(point[1]) && point[0] != null && point[1] != null);

/** Where an item is on screen, and the element that stands for it. */
export function itemPoint(finder: any, ecModel: any): { point: number[]; el?: any } {
  const series = finder.seriesIndex != null && ecModel.getSeriesByIndex(finder.seriesIndex);
  if (!series) return { point: [] };
  const data = series.getData(), i = queryDataIndex(data, finder);
  if (i == null || Array.isArray(i) || i < 0) return { point: [] };
  const el = data.getItemGraphicEl(i, true), system = series.coordinateSystem;
  if (series.getTooltipPosition) return { point: series.getTooltipPosition(i) || [], el };
  if (system?.dataToPoint) {
    let point: any[];
    if (finder.isStacked) {
      const base = system.getBaseAxis(), value = system.getOtherAxis(base), at = value.dim === 'x' || value.dim === 'radius' ? 1 : 0;
      point = [];
      point[at] = data.get(data.mapDimension(base.dim), i);
      point[1 - at] = data.get(data.getCalculationInfo('stackResultDimension'), i);
    }
    else point = system.dimensions.map((dim: string) => data.get(data.mapDimension(dim), i));
    return { point: system.dataToPoint(point) || [], el };
  }
  if (!el) return { point: [] };
  const rect = el.getBoundingRect().clone();
  if (el.transform) rect.applyTransform(el.transform);
  return { point: [rect.x + rect.width / 2, rect.y + rect.height / 2], el };
}

/** The items closest to a value on the axis. */
function nearestItems(value: number, { axis, series }: AxisInfo): { items: Item[]; snap: number } {
  let snap = value, least = Infinity, side = -1, items: Item[] = [];
  for (const one of series) {
    const data = one.getData(), dims = data.mapDimensionsAll(axis.dim);
    let found: number[], at: number;
    if (one.getAxisTooltipData) ({ dataIndices: found, nestestValue: at } = one.getAxisTooltipData(dims, value, axis));
    else {
      found = one.indicesOfNearest(axis.dim, dims[0], value, axis.type === 'category' ? 0.5 : undefined);
      if (!found.length) continue;
      at = data.get(dims[0], found[0]);
    }
    if (at == null || !isFinite(at)) continue;
    const diff = value - at, distance = Math.abs(diff);
    if (distance > least) continue;
    if (distance < least || (diff >= 0 && side < 0)) {
      least = distance;
      side = diff;
      snap = at;
      items = [];
    }
    for (const i of found) items.push({ seriesIndex: one.seriesIndex, dataIndexInside: i, dataIndex: data.getRawIndex(i) });
  }
  return { items, snap };
}

const highlighted = new WeakMap<any, Map<string, Item>>();

export function moveAxisPointers(payload: any, ecModel: any, api: any) {
  const info = pointerInfo(ecModel);
  if (!info) return undefined;
  const dispatch = payload.dispatchAction || api.dispatchAction;
  let point = [payload.x, payload.y];
  if (missing(point)) ({ point } = itemPoint({ seriesIndex: payload.seriesIndex, dataIndex: payload.dataIndex }, ecModel));
  const nowhere = missing(point), hide = payload.currTrigger === 'leave' || nowhere;

  const result: any = {}, shown = new Map<string, Shown>(), found = new Map<any, any>();
  const move = (axisInfo: AxisInfo, value: any, linked: boolean) => {
    const { axis, key, model } = axisInfo;
    if (axis.scale.isBlank() || !axis.containData(value)) return;
    if (!axisInfo.involveSeries) { shown.set(key, { value, items: [] }); return; }
    const { items, snap } = nearestItems(value, axisInfo);
    if (items[0] && result.seriesIndex == null) Object.assign(result, items[0]);
    if (!linked && axisInfo.snap && snap != null && axis.containData(snap)) value = snap;
    shown.set(key, { value, items });
    if (!axisInfo.triggerTooltip || !items.length) return;
    const system = axisInfo.system.model;
    if (!found.has(system)) {
      found.set(system, { coordSysId: system.id, coordSysIndex: system.componentIndex, coordSysType: system.type, coordSysMainType: system.mainType, dataByAxis: [] });
    }
    found.get(system).dataByAxis.push({
      axisDim: axis.dim, axisIndex: axis.model.componentIndex, axisType: axis.model.type, axisId: axis.model.id, value: snap,
      valueLabelOpt: { precision: model.get(['label', 'precision']), formatter: model.get(['label', 'formatter']) },
      seriesDataIndices: items.slice(),
    });
  };
  const asked: any[] = payload.axesInfo;
  if (!hide) {
    for (const { system, axes } of info.systems) {
      if (!nowhere && !system.containPoint(point)) continue;
      axes.forEach(axisInfo => {
        const { axis } = axisInfo, input = asked?.find(item => item.axisDim === axis.dim && item.axisIndex === axis.model.componentIndex);
        if (asked && !input) return;
        const value = input?.value ?? axis.pointToData(point);
        if (value != null) move(axisInfo, value, false);
      });
    }
  }
  // Linked axes follow, wherever their own chart area is.
  const follow: [AxisInfo, any][] = [];
  info.axes.forEach((target, key) => {
    if (!target.link || shown.has(key)) return;
    let value: any;
    target.link.axes.forEach((source, from) => {
      if (source === target || !shown.has(from)) return;
      value = shown.get(from).value;
      if (target.link.mapper) value = target.axis.scale.parse(target.link.mapper(value, linkParams(source), linkParams(target)));
    });
    if (value !== undefined) follow.push([target, value]);
  });
  for (const [target, value] of follow) move(target, value, true);

  result.axesInfo = [];
  info.axes.forEach((axisInfo, key) => {
    const { option } = axisInfo.model, now = shown.get(key);
    if (!axisInfo.useHandle) option.status = now ? 'show' : 'hide';
    if (now) {
      option.value = now.value;
      option.seriesDataIndices = now.items.slice();
    }
    if (option.status === 'show') result.axesInfo.push({ axisDim: axisInfo.axis.dim, axisIndex: axisInfo.axis.model.componentIndex, value: option.value });
  });

  const dataByCoordSys = Array.from(found.values());
  if (nowhere || !dataByCoordSys.length) dispatch({ type: 'hideTip' });
  else {
    const { dataIndexInside, dataIndex, seriesIndex } = dataByCoordSys[0].dataByAxis[0].seriesDataIndices[0];
    dispatch({
      type: 'showTip', escapeConnect: true, x: point[0], y: point[1], tooltipOption: payload.tooltipOption, position: payload.position,
      dataIndexInside, dataIndex, seriesIndex, dataByCoordSys,
    });
  }

  const zr = api.getZr(), before = highlighted.get(zr) || new Map<string, Item>(), after = new Map<string, Item>();
  highlighted.set(zr, after);
  info.axes.forEach(({ model, triggerEmphasis }) => {
    if (model.option.status !== 'show' || !triggerEmphasis) return;
    for (const item of model.option.seriesDataIndices || []) after.set(`${item.seriesIndex}|${item.dataIndex}`, item);
  });
  const change = (type: string, from: Map<string, Item>, to: Map<string, Item>) => {
    const batch = Array.from(to).filter(([key]) => !from.has(key)).map(([, { seriesIndex, dataIndex }]) => ({ seriesIndex, dataIndex }));
    if (batch.length) api.dispatchAction({ type, escapeConnect: true, notBlur: true, batch });
  };
  change('downplay', after, before);
  change('highlight', before, after);
  return result;
}
function linkParams({ axis }: AxisInfo) {
  const { dim, model } = axis;
  return {
    axisDim: dim, axisIndex: model.componentIndex, axisName: model.name, axisId: model.id,
    [`${dim}AxisIndex`]: model.componentIndex, [`${dim}AxisName`]: model.name, [`${dim}AxisId`]: model.id,
  };
}
