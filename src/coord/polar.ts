// The polar coordinate system: a radius axis and an angle axis around a centre.
import { isArray } from '../util/util.ts';
import { parsePercent } from '../util/number.ts';
import { layoutReference } from '../util/layout.ts';
import { textRect } from '../render/text.ts';
import { ComponentModel, registerModel } from '../model/component.ts';
import { SINGLE } from '../model/refer.ts';
import { registerCoordinateSystem } from '../core/registry.ts';
import { attach } from './attach.ts';
import { Axis, AxisModel, axisSpan, axisTypeOf, createScale, isOnBand, isOrdinal, registerAxisModel } from './axis.ts';
import { niceAxis, readAxisRange } from './extent.ts';

const DEGREE = Math.PI / 180;

export class PolarAxis extends Axis {
  polar: Polar;
  dataToRadius(value: any, clamp?: boolean) { return this.dataToCoord(value, clamp); }
  dataToAngle(value: any, clamp?: boolean) { return this.dataToCoord(value, clamp); }
  radiusToData(coord: number, clamp?: boolean) { return this.coordToData(coord, clamp); }
  angleToData(coord: number, clamp?: boolean) { return this.coordToData(coord, clamp); }
  pointToData(point: number[], clamp?: boolean) { return this.polar.pointToData(point, clamp)[this.dim === 'radius' ? 0 : 1]; }
}
export class AngleAxis extends PolarAxis {
  /** Labels sit side by side around the circle, so only their height counts. */
  calculateCategoryInterval(): number {
    const { scale, model } = this, [first, last] = scale.getExtent(), count = (scale as any).count();
    if (last - first < 1) return 0;
    const step = Math.abs(this.dataToCoord(first + 1) - this.dataToCoord(first));
    const share = Math.max(textRect(`${first}`, this.getLabelModel().getFont(), 'center', 'top').height, 7) / step;
    const interval = isNaN(share) ? Infinity : Math.max(0, Math.floor(share)), before = model.lastAutoInterval;
    if (before && before.interval > interval && before.interval - interval <= 1 && Math.abs(before.count - count) <= 1) return before.interval;
    model.lastAutoInterval = { interval, count };
    return interval;
  }
}

export class Polar {
  type = 'polar';
  static dimensions = ['radius', 'angle'];
  dimensions = Polar.dimensions;
  axisPointerEnabled = true;
  cx = 0;
  cy = 0;
  private radius = new PolarAxis('radius', null);
  private angle = new AngleAxis('angle', null, [0, 360]);

  constructor(public name: string, public model: any) {
    this.radius.polar = this.angle.polar = this;
    const { radius, angle } = this;
    for (const axis of [radius, angle]) {
      const axisModel = model.findAxisModel(`${axis.dim}Axis`);
      axis.type = axisTypeOf(axisModel);
      axis.scale = createScale(axisModel, axis.type);
      axis.onBand = isOnBand(axis.scale, axisModel);
      axis.inverse = !!axisModel.get('inverse');
      axis.model = axisModel;
      axisModel.axis = axis;
    }
    // Angles grow anticlockwise in the coordinate system.
    angle.inverse = angle.inverse !== angle.model.get('clockwise');
    const start = angle.model.get('startAngle');
    angle.setExtent(start, angle.model.get('endAngle') ?? start + (angle.inverse ? -360 : 360));
  }
  place(api: any) {
    const { model, radius } = this, { rect } = layoutReference(model, api), [x, y] = model.get('center'), size = Math.min(rect.width, rect.height) / 2;
    this.cx = parsePercent(x, rect.width) + rect.x;
    this.cy = parsePercent(y, rect.height) + rect.y;
    const option = model.get('radius') ?? '100%', [inner, outer] = (isArray(option) ? option : [0, option]).map((value: any) => parsePercent(value, size));
    if (radius.inverse) radius.setExtent(outer, inner); else radius.setExtent(inner, outer);
  }
  update() {
    const { angle } = this;
    for (const axis of this.getAxes()) readAxisRange(axis);
    niceAxis(angle);
    niceAxis(this.radius);
    // Leaves room between the last category and the first.
    if (!isOrdinal(angle.scale) || angle.onBand) return;
    const [from, to] = angle.getExtent(), share = 360 / angle.scale.count();
    angle.setExtent(from, angle.inverse ? to + share : to - share);
  }

  prepareCustom() {
    const { radius, angle, cx, cy } = this, [a, b] = radius.getExtent(), DEGREE = Math.PI / 180;
    return {
      coordSys: { type: 'polar', cx, cy, r: Math.max(a, b), r0: Math.min(a, b) },
      api: {
        coord: ([r, theta]: any[]) => {
          const at = [radius.dataToCoord(r), angle.dataToCoord(theta)];
          return [...this.coordToPoint(at), at[0], at[1] * DEGREE];
        },
        size: (size: any[], at: any[] = [0, 0]) => [axisSpan(radius, size[0], at[0]), axisSpan(angle, size[1], at[1]) * DEGREE],
      },
    };
  }
  getAxis(dim: string) { return dim === 'radius' ? this.radius : dim === 'angle' ? this.angle : undefined; }
  getAxes(): PolarAxis[] { return [this.radius, this.angle]; }
  getAxesByScale(type: string) { return [this.angle, this.radius].filter(axis => axis.scale.type === type); }
  getAngleAxis() { return this.angle; }
  getRadiusAxis() { return this.radius; }
  getOtherAxis(axis: Axis): PolarAxis { return axis === this.angle ? this.radius : this.angle; }
  getBaseAxis(): PolarAxis { return this.getAxesByScale('ordinal')[0] || this.getAxesByScale('time')[0] || this.angle; }
  getTooltipAxes(dim: string) {
    const base = dim != null && dim !== 'auto' ? this.getAxis(dim) : this.getBaseAxis();
    return { baseAxes: [base], otherAxes: [this.getOtherAxis(base)] };
  }

  containPoint(point: number[]) { const [r, a] = this.pointToCoord(point); return this.radius.contain(r) && this.angle.contain(a); }
  containData(data: any[]) { return this.radius.containData(data[0]) && this.angle.containData(data[1]); }
  dataToPoint(data: any[], clamp?: any, out?: number[]) { return this.coordToPoint([this.radius.dataToCoord(data[0], clamp === true), this.angle.dataToCoord(data[1], clamp === true)], out); }
  pointToData(point: number[], clamp?: any, out: number[] = []) {
    const [r, a] = this.pointToCoord(point);
    out[0] = this.radius.coordToData(r, clamp === true);
    out[1] = this.angle.coordToData(a, clamp === true);
    return out;
  }
  coordToPoint([r, degrees]: number[], out: number[] = []) {
    const angle = degrees * DEGREE;
    out[0] = Math.cos(angle) * r + this.cx;
    out[1] = -Math.sin(angle) * r + this.cy;
    return out;
  }
  /** Radius and angle in degrees, the latter within the turn the axis covers. */
  pointToCoord(point: number[]): number[] {
    const dx = point[0] - this.cx, dy = point[1] - this.cy, [from, to] = this.angle.getExtent();
    const [lo, hi] = this.angle.inverse ? [Math.max(from, to) - 360, Math.max(from, to)] : [Math.min(from, to), Math.min(from, to) + 360];
    let degrees = Math.atan2(-dy, dx) / DEGREE;
    const step = degrees < lo ? 360 : -360;
    while (degrees < lo || degrees > hi) degrees += step;
    return [Math.sqrt(dx * dx + dy * dy), degrees];
  }
  getArea() {
    const { cx, cy } = this, extent = this.radius.getExtent(), r0 = Math.min(...extent), r = Math.max(...extent), [from, to] = this.angle.getExtent();
    return {
      cx, cy, r0, r, startAngle: -from * DEGREE, endAngle: -to * DEGREE, clockwise: this.angle.inverse,
      x: cx - r, y: cy - r, width: r * 2, height: r * 2,
      contain(x: number, y: number) {
        const d = (x - this.cx) ** 2 + (y - this.cy) ** 2;
        return this.r !== this.r0 && d - 1e-4 <= this.r ** 2 && d + 1e-4 >= this.r0 ** 2;
      },
    };
  }

  private meant({ polarModel, seriesModel }: any) { return (polarModel?.coordinateSystem || seriesModel?.coordinateSystem) === this; }
  convertToPixel(_ecModel: any, finder: any, value: any) { return this.meant(finder) ? this.dataToPoint(value) : null; }
  convertFromPixel(_ecModel: any, finder: any, pixel: any) { return this.meant(finder) ? this.pointToData(pixel) : null; }

  static create(ecModel: any, api: any): Polar[] {
    const polars: Polar[] = [];
    ecModel.eachComponent('polar', (model: any, index: number) => {
      const polar = new Polar(`${index}`, model);
      polar.place(api);
      model.coordinateSystem = polar;
      polars.push(polar);
    });
    ecModel.eachSeries((series: any) => {
      const found = attach(series, 'polar', () => {
        const model = series.getReferringComponents('polar', SINGLE).models[0];
        if (!model) throw new Error(`Polar "${series.get('polarIndex') ?? series.get('polarId') ?? 0}" not found`);
        return model.coordinateSystem;
      });
      if (found === 'data') for (const axis of series.coordinateSystem.getAxes()) axis.series.push(series);
    });
    return polars;
  }
}

export class PolarAxisModel extends AxisModel {
  getCoordSysModel() { return this.getReferringComponents('polar', SINGLE).models[0]; }
}
registerAxisModel('angle', PolarAxisModel);
registerAxisModel('radius', PolarAxisModel);

class PolarModel extends ComponentModel {
  static type = 'polar';
  static dependencies = ['radiusAxis', 'angleAxis'];
  findAxisModel(type: string) {
    let found: any;
    this.ecModel.eachComponent(type, (axisModel: any) => { if (axisModel.getCoordSysModel() === this) found = axisModel; });
    if (!found) throw new Error(`${type} of polar "${this.componentIndex}" not found`);
    return found;
  }
}
registerModel(PolarModel);
registerCoordinateSystem('polar', Polar);
