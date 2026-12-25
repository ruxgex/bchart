// What `markPoint`, `markLine` and `markArea` share. The component itself draws nothing; every
// series with such an option gets a model of its own, and the view draws one group for each.
import { clone, isArray } from '../../util/util.ts';
import { getPrecision } from '../../util/number.ts';
import { ComponentModel } from '../../model/component.ts';
import { defaultEmphasis } from '../../model/compat.ts';
import { isDimensionStacked, SeriesModel } from '../../model/series.ts';
import { registerPreprocessor } from '../../core/registry.ts';
import { ecData, enterBlur, leaveBlur } from '../../core/states.ts';
import { lift } from '../../core/settle.ts';
import { motionOf } from '../../core/motion.ts';
import { ComponentView } from '../../core/view.ts';
import { Group } from '../../render/element.ts';
import { reconcile } from '../../render/reconcile.ts';
import { SeriesData } from '../../data/series-data.ts';
import { nameValue, section } from '../tooltip-markup.ts';

export class MarkerModel extends ComponentModel {
  static dependencies = ['series', 'grid', 'polar', 'geo'];
  seriesIndex: number;
  host: any;
  private data: SeriesData;
  isAnimationEnabled() { return !!this.getShallow('animation') && !!this.host?.isAnimationEnabled(); }
  getData() { return this.data; }
  setData(data: SeriesData) { this.data = data; }
  getDataParams(i: number, dataType?: string) {
    const params = SeriesModel.prototype.getDataParams.call(this, i, dataType), { host } = this;
    return host ? { ...params, seriesId: host.id, seriesName: host.name, seriesType: host.subType } : params;
  }
  formatTooltip(i: number) {
    const value = this.getRawValue(i), name = this.getData().getName(i);
    return section({ header: this.name, blocks: [nameValue({ name, value, noName: !name, noValue: value == null })] });
  }
  declare getRawValue: (i: number, dataType?: string) => any;
  declare getFormattedLabel: (i: number, status?: string, dataType?: string) => string;
}
for (const name of ['getRawValue', 'getFormattedLabel'] as const) MarkerModel.prototype[name] = SeriesModel.prototype[name] as any;
MarkerModel.prototype.preventAutoZ = true;

/** The markers of one series, or null when it has none. */
function markersOf(series: any, type: string, common: MarkerModel): MarkerModel {
  const option = series.get(type, true), models = series.markers || (series.markers = {});
  if (!option?.data) return models[type] = null;
  for (const item of option.data) for (const one of isArray(item) ? item : [item]) defaultEmphasis(one, 'label', ['show']);
  let model = models[type];
  if (!model || model.option !== option || model.parentModel !== common) {
    defaultEmphasis(option, 'label', ['show']);
    model = models[type] = new (common.constructor as any)(option, common, series.ecModel);
    model.host = series;
  }
  model.seriesIndex = series.seriesIndex;
  model.name = series.name;
  return model;
}

export abstract class MarkerView extends ComponentView {
  private groups = new Map<string, Group>();
  /** The elements for one series; each belongs to an item of `model.getData()`. */
  abstract build(series: any, model: MarkerModel, api: any): any[];

  render(common: any, ecModel: any, api: any) { this.draw(common, ecModel, api, true); }
  updateTransform(common: any, ecModel: any, api: any) { this.draw(common, ecModel, api, false); }
  private draw(common: any, ecModel: any, api: any, animate: boolean) {
    this.rebuilt = true;
    const shown = new Set<string>();
    ecModel.eachSeries((series: any) => {
      const model = markersOf(series, this.type, common);
      if (!model) return;
      shown.add(series.id);
      let group = this.groups.get(series.id);
      if (!group) this.groups.set(series.id, group = new Group());
      const children = this.build(series, model, api);
      for (const el of children) {
        ecData(el).dataModel = model;
        el.traverse((child: any) => { ecData(child).dataModel = model; });
      }
      reconcile(group, children, animate ? motionOf(model) : undefined);
      group.silent = model.get('silent') || series.get('silent');
      this.group.add(group);
      lift(group, model.get('z') || 0, model.get('zlevel') || 0, -Infinity);
    });
    this.groups.forEach((group, id) => {
      if (shown.has(id)) return;
      this.group.remove(group);
      this.groups.delete(id);
    });
  }
  toggleBlurSeries(list: any[], blur: boolean) {
    for (const series of list) series.markers?.[this.type]?.getData()?.eachItemGraphicEl(blur ? enterBlur : leaveBlur);
  }
}

export const registerMarker = (type: string) => registerPreprocessor((option: any) => {
  const list = isArray(option.series) ? option.series : [option.series];
  if (list.some((series: any) => series?.[type])) option[type] = option[type] || {};
});

// ---- where markers are

const isPixel = (value: any) => !isNaN(parseFloat(value));
const hasXOrY = (item: any) => isPixel(item.x) || isPixel(item.y);
const hasXAndY = (item: any) => isPixel(item.x) && isPixel(item.y);
export const isEndless = (value: any) => !isNaN(value) && !isFinite(value);

const STATISTICS: Record<string, (data: any, dim: string) => number> = {
  min: (data, dim) => data.getDataExtent(dim)[0],
  max: (data, dim) => data.getDataExtent(dim)[1],
  average(data, dim) {
    let sum = 0, count = 0;
    data.each(dim, (value: number) => { if (!isNaN(value)) { sum += value; count++; } });
    return sum / count;
  },
  median: (data, dim) => data.getMedian(dim),
};
export const isStatistic = (type: any) => Object.prototype.hasOwnProperty.call(STATISTICS, type);
export const statistic = (data: any, dim: string, type: string): number => STATISTICS[type](data, dim);

/** Which axis carries the values a marker is about. */
export function markedAxes(item: any, series: any) {
  const data = series.getData(), system = series.coordinateSystem;
  if (item.valueIndex != null || item.valueDim != null) {
    const valueDim = item.valueIndex != null ? data.getDimension(item.valueIndex) : item.valueDim;
    const valueAxis = system.getAxis(data.getDimensionInfo(valueDim)?.coordDim), baseAxis = system.getOtherAxis(valueAxis);
    return { valueDim, valueAxis, baseAxis, baseDim: data.mapDimension(baseAxis.dim) };
  }
  const baseAxis = series.getBaseAxis(), valueAxis = system.getOtherAxis(baseAxis);
  return { valueDim: data.mapDimension(valueAxis.dim), valueAxis, baseAxis, baseDim: data.mapDimension(baseAxis.dim) };
}

/** Finds the item holding a statistic: the coordinates of `{ type: 'max' }`, for instance. */
function locate(series: any, item: any, dims: string[]) {
  const data = series.getData(), { valueDim, valueAxis, baseAxis, baseDim } = markedAxes(item, series);
  const dim = isDimensionStacked(data, valueDim) ? data.getCalculationInfo('stackResultDimension') : valueDim;
  const i = series.indicesOfNearest(valueAxis.dim, dim, statistic(data, dim, item.type))[0], value = data.get(valueDim, i);
  const coord: any[] = [], at = dims.indexOf(valueAxis.dim);
  coord[dims.indexOf(baseAxis.dim)] = data.get(baseDim, i);
  coord[at] = +data.get(dim, i).toFixed(Math.min(getPrecision(value), 20));
  return { coord, value };
}

/** Works out `coord` for every way an item can say where it is. */
export function resolveItem(series: any, item: any): any {
  if (!item) return;
  const data = series.getData(), system = series.coordinateSystem, dims: string[] = system?.dimensions;
  if (!hasXAndY(item) && !isArray(item.coord) && isArray(dims)) {
    const marked = isStatistic(item.type) && system.getOtherAxis;
    item = clone(item);
    if (marked) Object.assign(item, locate(series, item, dims));
    else item.coord = [item.xAxis ?? item.radiusAxis, item.yAxis ?? item.angleAxis];
  }
  if (item.coord == null || !isArray(dims)) {
    item.coord = [];
    const base = series.getBaseAxis(), other = base && isStatistic(item.type) && system.getOtherAxis(base);
    if (other) item.value = statistic(data, data.mapDimension(other.dim), item.type);
  } else {
    const { coord } = item;
    for (let k = 0; k < 2; k++) if (isStatistic(coord[k])) coord[k] = statistic(data, data.mapDimension(dims[k]), coord[k]);
  }
  return item;
}
export const itemInside = (system: any, item: any): boolean => system?.containData && item.coord && !hasXOrY(item) ? system.containData(item.coord) : true;
export const zoneInside = (system: any, a: any, b: any): boolean =>
  system?.containZone && a.coord && b.coord && !hasXOrY(a) && !hasXOrY(b) ? system.containZone(a.coord, b.coord) : true;

/** Dimensions for marker data: those of the coordinate system, typed like the series' own. */
export function markerDimensions(series: any): any[] {
  const system = series.coordinateSystem, data = series.getData();
  return system ? system.dimensions.map((name: string) => ({ ...data.getDimensionInfo(data.mapDimension(name)), name, index: undefined, ordinalMeta: null }))
    : [{ name: 'value', type: 'float' }];
}
export function markerData(items: any[], dims: any[], model: MarkerModel, inSystem: boolean): SeriesData {
  const data = new SeriesData(dims.map((dim, index) => ({ ...dim, index })), model);
  data.initData(items, null, inSystem ? (item, _name, _i, k) => k < 2 ? item.coord?.[k] : item.value : item => item.value);
  return data;
}
export const seriesColor = (series: any) => series.getData().getVisual('style')[series.getData().getVisual('drawType')];
