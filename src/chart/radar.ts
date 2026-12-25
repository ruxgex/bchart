// Radar series: one outline per item over the axes of a radar.
import { registerModel } from '../model/component.ts';
import { createSimpleData, SeriesModel } from '../model/series.ts';
import { registerChartView, registerLayout, registerVisual } from '../core/registry.ts';
import { enableHover, stateStyles } from '../core/states.ts';
import { ChartView } from '../core/view.ts';
import { filterItemsByLegend, LegendItems } from '../processor/basic.ts';
import { Group } from '../render/element.ts';
import { Polygon, Polyline } from '../render/shapes.ts';
import { createSymbol, symbolSizeOf } from '../render/symbol.ts';
import { labelModels, setLabel } from '../label/style.ts';
import { markerColor, nameValue, section } from '../component/tooltip-markup.ts';

export class RadarSeriesModel extends SeriesModel {
  static type = 'series.radar';
  static dependencies = ['radar'];
  legendVisualProvider = new LegendItems(() => this.getData(), () => this.getRawData());
  getInitialData() { return createSimpleData(this, { generateCoord: 'indicator_', generateCoordCount: Infinity }); }
  formatTooltip(i: number) {
    const data = this.getData(), color = markerColor(this, i);
    return section({
      header: data.getName(i) || this.name, sortBlocks: true,
      blocks: this.coordinateSystem.getIndicatorAxes().map((axis: any) => {
        const value = data.get(data.mapDimension(axis.dim), i);
        return nameValue({ markerType: 'subItem', markerColor: color, name: axis.name, value, sortParam: value });
      }),
    });
  }
  getTooltipPosition(i: number) {
    if (i == null) return undefined;
    const data = this.getData(), system = this.coordinateSystem;
    for (const [k, dim] of system.dimensions.entries()) {
      const value = data.get(data.mapDimension(dim), i);
      if (!isNaN(value)) return system.dataToPoint(value, k);
    }
    return undefined;
  }
}
RadarSeriesModel.prototype.hasSymbolVisual = true;

/** Whether an area is asked for, in the item or in the series. */
const wantsArea = (model: any) => !(model.isEmpty() && model.parentModel?.isEmpty());
const STATES = ['emphasis', 'select', 'blur'];

class RadarView extends ChartView {
  static type = 'radar';
  render(series: any) {
    const data = series.getData(), keys = data.keys(), out: any[] = [];
    for (let i = 0; i < data.count(); i++) {
      const points: number[][] = data.getItemLayout(i);
      if (!points) continue;
      const el = this.item(series, data, i, points);
      el.key = keys[i];
      el.leave = null;
      data.setItemGraphicEl(i, el);
      out.push(el);
    }
    this.paint(out);
  }
  private item(series: any, data: any, i: number, points: number[][]) {
    const { cx, cy } = series.coordinateSystem, model = data.getItemModel(i), style = data.getItemVisual(i, 'style'), color = style.fill;
    const group: any = new Group(), centre = points.map(() => [cx, cy]);
    const line: any = new Polyline({ shape: { points }, style: { fill: 'none', stroke: color, ...model.getModel('lineStyle').getLineStyle() } });
    line.key = 'line';
    line.enter = { shape: { points: centre } };
    line.buildStates = () => stateStyles(line, model, 'lineStyle');
    const areaModel = model.getModel('areaStyle'), area: any = new Polygon({ shape: { points }, style: { fill: color, opacity: 0.7, decal: style.decal, ...areaModel.getAreaStyle() } });
    area.key = 'area';
    area.enter = { shape: { points: centre } };
    area.ignore = !wantsArea(areaModel);
    area.buildStates = () => {
      stateStyles(area, model, 'areaStyle');
      for (const name of STATES) area.states[name].ignore = area.ignore && !wantsArea(model.getModel([name, 'areaStyle']));
    };
    group.add(line);
    group.add(area);

    const labels = labelModels(model), type = data.getItemVisual(i, 'symbol') || 'circle', [w, h] = symbolSizeOf(data.getItemVisual(i, 'symbolSize'));
    if (type !== 'none') {
      points.slice(0, -1).forEach(([x, y], k) => {
        const symbol = createSymbol(type, -1, -1, 2, 2);
        symbol.attr({ x, y, z2: 100, scaleX: w / 2, scaleY: h / 2, rotation: (data.getItemVisual(i, 'symbolRotate') || 0) * Math.PI / 180 || 0 });
        if (symbol.type === 'image') symbol.useStyle({ ...symbol.style, ...style });
        else {
          symbol.useStyle(style);
          symbol.setColor(color);
          symbol.style.strokeNoScale = true;
        }
        symbol.key = `symbol_${k}`;
        symbol.enter = { x: cx, y: cy };
        symbol.leave = null;
        symbol.buildStates = () => { for (const name of STATES) symbol.ensureState(name).style = model.getModel([name, 'itemStyle']).getItemStyle(); };
        const value = data.get(data.getDimension(k), i);
        setLabel(symbol, labels, {
          labelFetcher: series, labelDataIndex: i, labelDimIndex: k, defaultText: value == null || isNaN(value) ? '' : value, inheritColor: color, defaultOpacity: style.opacity,
        });
        group.add(symbol);
      });
    }
    const emphasis = model.getModel('emphasis');
    enableHover(group, emphasis.get('focus'), emphasis.get('blurScope'), emphasis.get('disabled'));
    return group;
  }
  remove() { this.paint([], null); }
}

registerModel(RadarSeriesModel);
registerChartView(RadarView);
filterItemsByLegend('radar');
registerLayout((ecModel: any) => ecModel.eachSeriesByType('radar', (series: any) => {
  const data = series.getData(), system = series.coordinateSystem;
  if (!system?.dimensions.length) return;
  const { cx, cy } = system, valid = (point: number[]) => !isNaN(point[0]) && !isNaN(point[1]), dims = system.dimensions.map((dim: string) => data.mapDimension(dim));
  for (let i = 0; i < data.count(); i++) {
    const points = dims.map((dim: string, k: number) => {
      const point = system.dataToPoint(data.get(dim, i), k);
      return valid(point) ? point : [cx, cy];
    });
    data.setItemLayout(i, [...points, points[0].slice()]);
  }
}));
registerVisual({
  seriesType: 'radar',
  reset(series: any) {
    const data = series.getData();
    data.setVisual('legendIcon', 'roundRect');
    for (let i = 0; i < data.count(); i++) data.setItemVisual(i, 'legendIcon', 'roundRect');
  },
});
