// The radar coordinate system: one axis per indicator, all starting from the centre.
import { clone, isArray, isFunction, isString, merge } from '../util/util.ts';
import { parsePercent } from '../util/number.ts';
import { layoutReference } from '../util/layout.ts';
import { ComponentModel, getUID, registerModel } from '../model/component.ts';
import { Model } from '../model/model.ts';
import { registerCoordinateSystem, registerPreprocessor } from '../core/registry.ts';
import { attach } from './attach.ts';
import { Axis } from './axis.ts';
import { alignAxis } from './extent.ts';
import { IntervalScale } from './scale.ts';

export class IndicatorAxis extends Axis { angle = 0; name = ''; }

/** The options of one axis, put together from the indicator and the radar. */
class IndicatorModel extends Model {
  mainType = 'radar';
  componentIndex: number;
  uid = getUID('ec_radar');
  axis: IndicatorAxis;
  needIncludeZero() { return !this.option.scale; }
}

export class RadarModel extends ComponentModel {
  static type = 'radar';
  private indicators: IndicatorModel[] = [];
  optionUpdated() {
    const own = (name: string) => this.get(name), names = own('axisName'), format = this.get(['axisName', 'formatter']);
    this.indicators = (own('indicator') || []).map((indicator: any) => {
      if (indicator.max > 0 && !indicator.min) indicator.min = 0;
      else if (indicator.min < 0 && !indicator.max) indicator.max = 0;
      const option: any = merge(clone(indicator), {
        boundaryGap: own('boundaryGap'), splitNumber: own('splitNumber'), clockwise: own('clockwise'), scale: own('scale'),
        axisLine: own('axisLine'), axisTick: own('axisTick'), axisLabel: own('axisLabel'), triggerEvent: own('triggerEvent'),
        name: indicator.text, showName: this.get(['axisName', 'show']), nameLocation: 'end', nameGap: own('axisNameGap'),
        nameTextStyle: indicator.color != null ? { ...names, color: indicator.color } : names,
      });
      if (isString(format)) option.name = format.replace('{value}', () => option.name ?? '');
      else if (isFunction(format)) option.name = format(option.name, option);
      const model = new IndicatorModel(option, null, this.ecModel);
      model.componentIndex = this.componentIndex;
      return model;
    });
  }
  getIndicatorModels() { return this.indicators; }
}

export class Radar {
  type = 'radar';
  static dimensions: string[] = [];
  dimensions: string[];
  cx = 0; cy = 0; r = 0; r0 = 0; startAngle = 0;
  private axes: IndicatorAxis[];
  constructor(public model: RadarModel, api: any) {
    this.axes = model.getIndicatorModels().map((indicator, i) => {
      const axis = new IndicatorAxis(`indicator_${i}`, new IntervalScale());
      axis.name = indicator.get('name');
      axis.model = indicator;
      indicator.axis = axis;
      return axis;
    });
    this.dimensions = this.axes.map(axis => axis.dim);
    const { rect } = layoutReference(model, api), size = Math.min(rect.width, rect.height) / 2, [x, y] = model.get('center'), radius = model.get('radius');
    this.cx = parsePercent(x, rect.width) + rect.x;
    this.cy = parsePercent(y, rect.height) + rect.y;
    this.startAngle = model.get('startAngle') * Math.PI / 180;
    [this.r0, this.r] = (isArray(radius) ? radius : [0, radius]).map((value: any) => parsePercent(value, size));
    const turn = (model.get('clockwise') ? -1 : 1) * Math.PI * 2 / this.axes.length;
    this.axes.forEach((axis, i) => {
      const angle = this.startAngle + turn * i;
      axis.setExtent(this.r0, this.r);
      axis.angle = Math.atan2(Math.sin(angle), Math.cos(angle));
    });
  }
  /** All axes get the same number of ticks. */
  update() {
    const split = Math.round(this.model.get('splitNumber')), ticks = new IntervalScale(), count = split > 0 ? split : 5;
    ticks.setExtent(0, count);
    ticks.setConfig({ interval: 1 });
    for (const axis of this.axes) alignAxis(axis, { scale: ticks } as any);
  }
  getIndicatorAxes() { return this.axes; }
  getAxes() { return this.axes; }
  dataToPoint(value: any, index: number) { return this.coordToPoint(this.axes[index].dataToCoord(value), index); }
  coordToPoint(coord: number, index: number) {
    const { angle } = this.axes[index];
    return [this.cx + coord * Math.cos(angle), this.cy - coord * Math.sin(angle)];
  }
  /** The nearest axis and the value on it. */
  pointToData(point: number[]) {
    const dx = point[0] - this.cx, dy = point[1] - this.cy, angle = Math.atan2(-dy, dx);
    let found = -1, least = Infinity;
    this.axes.forEach((axis, i) => {
      const off = Math.abs(angle - axis.angle);
      if (off < least) { least = off; found = i; }
    });
    return [found, found < 0 ? NaN : this.axes[found].coordToData(Math.sqrt(dx * dx + dy * dy))];
  }
  containPoint() { return false; }

  static create(ecModel: any, api: any): Radar[] {
    const radars: Radar[] = [];
    ecModel.eachComponent('radar', (model: RadarModel) => { radars.push(model.coordinateSystem = new Radar(model, api)); });
    ecModel.eachSeriesByType('radar', (series: any) => {
      if (attach(series, 'radar', () => radars[series.get('radarIndex') || 0])) for (const axis of series.coordinateSystem.getIndicatorAxes()) axis.series.push(series);
    });
    return radars;
  }
}
registerModel(RadarModel);
registerCoordinateSystem('radar', Radar);

/** ECharts 2 described radars as a kind of `polar`. */
registerPreprocessor((option: any) => {
  if (option.polar) {
    const polars = isArray(option.polar) ? option.polar : [option.polar], radars = polars.filter((polar: any) => polar.indicator);
    for (const radar of radars) if (radar.type && !radar.shape) radar.shape = radar.type;
    if (radars.length) option.radar = [...isArray(option.radar) ? option.radar : option.radar ? [option.radar] : [], ...radars];
    option.polar = polars.filter((polar: any) => !polar.indicator);
  }
  const series = isArray(option.series) ? option.series : [option.series];
  for (const item of series) if (item?.type === 'radar' && item.polarIndex) item.radarIndex = item.polarIndex;
});
