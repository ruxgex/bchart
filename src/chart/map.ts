// Map series: regions of a map, coloured or labelled by their value.
import { isArray } from '../util/util.ts';
import { registerModel } from '../model/component.ts';
import { Model } from '../model/model.ts';
import { createNamedData, SeriesModel } from '../model/series.ts';
import { COLORS } from '../model/theme.ts';
import { PRIORITY, registerChartView, registerLayout, registerProcessor } from '../core/registry.ts';
import { ChartView } from '../core/view.ts';
import { mapGroups, regionOption, type Geo, type MapGroup } from '../coord/geo/geo.ts';
import type { GeoJSONRegion } from '../coord/geo/region.ts';
import { loadMap } from '../coord/geo/source.ts';
import { MapPainter } from '../component/geo.ts';
import { nameValue, section } from '../component/tooltip-markup.ts';
import type { SeriesData } from '../data/series-data.ts';
import { labelModels, setLabel } from '../label/style.ts';
import { Circle } from '../render/shapes.ts';
import { createSymbol } from '../render/symbol.ts';

export class MapSeriesModel extends SeriesModel {
  static type = 'series.map';
  static layoutMode = 'box';
  static dependencies = ['geo'];
  /** The map series drawn together with this one. */
  group: MapGroup;
  /** The values of this series alone; `getData()` has those of the whole group. */
  originalData: SeriesData;
  private rows: { data: any; byName: Map<string, number> };
  private regionModels: Map<string, any>;

  getInitialData() {
    const data = createNamedData(this), names = new Set<string>(data.mapArray((i: number) => data.getName(i)));
    const missing = this.regionsOfMap().filter(region => !names.has(region.name)).map(({ name }) => ({ name }));
    data.appendData(missing);
    this.regionModels = new Map();
    return data;
  }
  private regionsOfMap() { const { option } = this; return loadMap(this.mapType(), option.nameMap, option.nameProperty).regions; }
  hostGeo(): any {
    return this.getShallow('coordinateSystemUsage', true) === 'box' ? undefined
      : this.getReferringComponents('geo', { useDefault: false, enableAll: false, enableNone: false }).models[0];
  }
  mapType(): string { return (this.hostGeo() || this).option.map; }
  /** Set when this series draws the map for its group. */
  get drawsMap() { return this.group?.shown[0] === this && !this.hostGeo(); }
  ownView() { return this.drawsMap ? (this.coordinateSystem as any as Geo).view : null; }

  private indexOf(name: string): number {
    const data = this.getData();
    if (this.rows?.data !== data) {
      const byName = new Map<string, number>();
      for (let i = data.count() - 1; i >= 0; i--) byName.set(data.getName(i), i);
      this.rows = { data, byName };
      this.regionModels = new Map();
    }
    return this.rows.byName.get(name) ?? -1;
  }
  getRegionModel(name: string) {
    const i = this.indexOf(name);
    let model = this.regionModels.get(name);
    if (!model) {
      const region = (this.coordinateSystem as any)?.getRegion(name) as GeoJSONRegion, item: any = i < 0 ? null : this.getData().getRawDataItem(i);
      const option = item && typeof item === 'object' && !isArray(item) ? item : null, whole = regionOption(region, option);
      this.regionModels.set(name, model = whole ? new Model(whole, this, this.ecModel) : i < 0 ? new Model(null, this, this.ecModel) : this.getData().getItemModel(i));
    }
    return model;
  }
  getRawValue(dataIndex: number) { const data = this.getData(); return data.get(data.mapDimension('value'), dataIndex); }
  formatTooltip(dataIndex: number) {
    const name = this.getData().getName(dataIndex), value = this.getRawValue(dataIndex), series: string[] = [];
    for (const { originalData, name: seriesName } of this.group.shown) if (!isNaN(originalData.get(originalData.mapDimension('value'), originalData.indexOfName(name)))) series.push(seriesName);
    return section({ header: series.join(', '), noHeader: !series.length, blocks: [nameValue({ name, value })] });
  }
  getTooltipPosition(dataIndex: number) {
    if (dataIndex == null) return undefined;
    const geo: Geo = this.coordinateSystem as any, region = geo.getRegion(this.getData().getName(dataIndex));
    return region && geo.dataToPoint(region.getCenter());
  }
  getLegendIcon({ icon = 'roundRect', itemWidth, itemHeight, itemStyle }: any) {
    const symbol: any = createSymbol(icon, 0, 0, itemWidth, itemHeight, itemStyle.fill);
    symbol.setStyle(itemStyle);
    symbol.style.stroke = 'none';
    if (icon.includes('empty')) symbol.setStyle({ stroke: symbol.style.fill, fill: COLORS.neutral00, lineWidth: 2 });
    return symbol;
  }
}
registerModel(MapSeriesModel);

const CALCULATE: Record<string, (values: number[]) => number> = {
  sum: values => values.reduce((a, b) => a + b, 0),
  average: values => values.reduce((a, b) => a + b, 0) / values.length,
  min: values => Math.min(...values),
  max: values => Math.max(...values),
};
/** Series on the same map show their values combined. */
registerProcessor(PRIORITY.PROCESSOR.STATISTIC, {
  seriesType: 'map',
  overallReset(ecModel: any) {
    for (const group of mapGroups(ecModel)) {
      const { shown } = group;
      if (!shown.length) continue;
      const values = new Map<string, number[]>(), main = shown[0].getData(), dim = main.mapDimension('value');
      for (const series of shown) {
        const data = series.getData();
        data.each(data.mapDimension('value'), (value: number, i: number) => {
          const name = data.getName(i);
          let list = values.get(name);
          if (!list) values.set(name, list = []);
          if (!isNaN(value)) list.push(value);
        });
      }
      const combine = CALCULATE[shown[0].get('mapValueCalculation')] || CALCULATE.sum;
      const data = main.map(dim, (_value: number, i: number) => { const list = values.get(main.getName(i)); return list.length ? combine(list) : NaN; });
      for (const series of shown) {
        series.group = group;
        series.originalData = series.getData();
        series.setData(data.cloneShallow());
      }
    }
  },
});

/** With a legend, every value of a series is marked by a dot in its region; dots of several series stand side by side. */
registerLayout({
  seriesType: 'map',
  overallReset(ecModel: any) {
    for (const { host, shown } of mapGroups(ecModel)) {
      if (host || !shown.length) continue;
      const marks = new Map<string, number>();
      for (const series of shown) {
        const geo: Geo = series.coordinateSystem, data = series.originalData;
        if (!showsMarks(series, ecModel)) continue;
        data.each(data.mapDimension('value'), (value: number, i: number) => {
          const name = data.getName(i), region = geo.getRegion(name);
          if (!region || isNaN(value)) return;
          const offset = marks.get(name) || 0;
          marks.set(name, offset + 1);
          data.setItemLayout(i, { point: geo.dataToPoint(region.getCenter()), offset });
        });
      }
      const data = shown[0].getData();
      data.each((i: number) => { data.setItemLayout(i, { ...data.getItemLayout(i), showLabel: !marks.get(data.getName(i)) }); });
    }
  },
});
const showsMarks = (series: any, ecModel: any) => series.get('showLegendSymbol') && ecModel.getComponent('legend');

class MapView extends ChartView {
  static type = 'map';
  private painter: MapPainter;
  render(series: any, ecModel: any, api: any, payload: any) {
    const { group } = this, moved = payload?.type === 'geoRoam' && payload.componentType === 'series' && payload.seriesId === series.id;
    group.removeAll();
    if (series.hostGeo()) return;
    if (!series.drawsMap) this.clear();
    else {
      this.painter ||= new MapPainter(api);
      group.add(this.painter.group);
      if (!moved) this.painter.draw(series, ecModel, api, payload);
    }
    if (showsMarks(series, ecModel)) this.drawMarks(series);
  }
  roamed(_payload: any, series: any) { if (series.drawsMap) this.painter?.roamed(series); }
  private drawMarks(series: any) {
    const own: SeriesData = series.originalData, main = series.group.shown[0].getData(), { fill } = series.getData().getVisual('style');
    own.each(own.mapDimension('value'), (value: number, i: number) => {
      const layout = own.getItemLayout(i);
      if (isNaN(value) || !layout?.point) return;
      const { point: [x, y], offset } = layout, dot: any = new Circle({ shape: { cx: x + offset * 9, cy: y, r: 3 }, style: { fill }, silent: true, z2: offset ? 8 : 19 });
      this.group.add(dot);
      if (offset) return;
      const name = own.getName(i), index = main.indexOfName(name), item = own.getItemModel(i), region = main.getItemGraphicEl(index);
      setLabel(dot, labelModels(item), { labelFetcher: { getFormattedLabel: (_i: number, state: any) => series.getFormattedLabel(index, state) }, defaultText: name } as any);
      dot.disableLabelAnimation = true;
      if (!item.get(['label', 'position'])) dot.setTextConfig({ position: 'bottom' });
      if (region) region.onHoverStateChange = (state: number) => { dot.hoverState = state; };
    });
  }
  private clear() { this.painter?.remove(); this.painter = null; }
  remove() { this.clear(); this.group.removeAll(); }
  dispose() { this.clear(); }
}
registerChartView(MapView);
