// A coordinate system of one axis, which takes up a box of its own.
import { isArray } from '../util/util.ts';
import { getLayoutRect, layoutReference } from '../util/layout.ts';
import { registerCoordinateSystem } from '../core/registry.ts';
import type { AxisLayout } from '../component/axis/builder.ts';
import { attach, referredSystem } from './attach.ts';
import { Axis, AxisModel, axisSpan, axisTypeOf, createScale, isOnBand, registerAxisModel } from './axis.ts';
import { niceAxis, readAxisRange } from './extent.ts';

export class SingleAxis extends Axis {
  coordinateSystem: Single;
  position: 'top' | 'bottom' | 'left' | 'right';
  orient: 'horizontal' | 'vertical';
  isHorizontal() { return this.position === 'top' || this.position === 'bottom'; }
  pointToData(point: number[]) { return this.coordinateSystem.pointToData(point)[0]; }
  toGlobalCoord(coord: number): number {
    const [a, b] = this.getExtent(), { x, y } = this.coordinateSystem.getRect();
    return this.isHorizontal() ? coord + x : a + b - coord + y;
  }
  toLocalCoord(coord: number): number {
    const [a, b] = this.getExtent(), { x, y } = this.coordinateSystem.getRect();
    return this.isHorizontal() ? coord - x : a + b - coord + y;
  }
}

export class Single {
  type = 'single';
  static dimensions = ['single'];
  dimension = 'single';
  dimensions = Single.dimensions;
  axisPointerEnabled = true;
  private axis: SingleAxis;
  private rect: any;

  constructor(public name: string, public model: any, api: any) {
    const type = axisTypeOf(model), axis = this.axis = new SingleAxis('single', createScale(model, type, true));
    axis.type = type;
    // Either option can turn the axis upright; the other one follows.
    const position = model.get('position') || 'bottom', beside = position === 'left' || position === 'right', upright = beside || model.get('orient') === 'vertical';
    axis.position = upright && !beside ? 'left' : position;
    axis.onBand = isOnBand(axis.scale, model);
    axis.inverse = !!model.get('inverse');
    axis.orient = upright ? 'vertical' : 'horizontal';
    axis.model = model;
    axis.coordinateSystem = this;
    model.axis = axis;
    const rect = this.rect = getLayoutRect(model.getBoxLayoutParams(), layoutReference(model, api).rect), size = axis.isHorizontal() ? rect.width : rect.height;
    if (axis.inverse) axis.setExtent(size, 0); else axis.setExtent(0, size);
  }
  update() { readAxisRange(this.axis); niceAxis(this.axis); }

  getRect() { return this.rect; }
  getAxis() { return this.axis; }
  getBaseAxis() { return this.axis; }
  getAxes() { return [this.axis]; }
  getTooltipAxes() { return { baseAxes: [this.axis], otherAxes: [] as SingleAxis[] }; }

  /** Whether the axis runs along x (0) or y (1). */
  private get along() { return this.axis.orient === 'horizontal' ? 0 : 1; }
  containPoint(point: number[]) {
    const { rect, axis, along } = this, [from, size] = along ? [rect.x, rect.width] : [rect.y, rect.height], across = point[1 - along];
    return axis.contain(axis.toLocalCoord(point[along])) && across >= from && across <= from + size;
  }
  dataToPoint(value: any, _clamp?: any, out: number[] = []) {
    const { rect, axis, along } = this;
    out[along] = axis.toGlobalCoord(axis.dataToCoord(isArray(value) ? value[0] : value));
    out[1 - along] = along ? rect.x + rect.width / 2 : rect.y + rect.height / 2;
    return out;
  }
  pointToData(point: number[], _clamp?: any, out: number[] = []) {
    out[0] = this.axis.coordToData(this.axis.toLocalCoord(point[this.along]));
    return out;
  }
  prepareCustom() {
    const { x, y, width, height } = this.rect;
    return {
      coordSys: { type: 'singleAxis', x, y, width, height },
      api: {
        coord: (value: any) => this.dataToPoint(value),
        size: (size: any, at: any) => axisSpan(this.axis, isArray(size) ? size[0] : size, isArray(at) ? at[0] : at),
      },
    };
  }
  private meant({ singleAxisModel, seriesModel }: any) { return (singleAxisModel?.coordinateSystem || seriesModel?.coordinateSystem) === this; }
  convertToPixel(_ecModel: any, finder: any, value: any) { return this.meant(finder) ? this.dataToPoint(value) : null; }
  convertFromPixel(_ecModel: any, finder: any, pixel: any) { return this.meant(finder) ? this.pointToData(pixel) : null; }

  static create(ecModel: any, api: any): Single[] {
    const singles: Single[] = [];
    ecModel.eachComponent('singleAxis', (model: any, index: number) => { singles.push(model.coordinateSystem = new Single(`single_${index}`, model, api)); });
    ecModel.eachSeries((series: any) => { if (attach(series, 'singleAxis', referredSystem) === 'data') series.coordinateSystem.getAxis().series.push(series); });
    return singles;
  }
}

export function singleLayout(axisModel: any, { labelInside }: { labelInside?: boolean } = {}): AxisLayout {
  const { axis } = axisModel, { x, y, width, height } = axis.coordinateSystem.getRect(), { position } = axis, upright = axis.orient === 'vertical', rotate = axisModel.get(['axisLabel', 'rotate']);
  const direction = position === 'top' || position === 'left' ? -1 : 1;
  return {
    position: upright ? [position === 'left' ? x : x + width, y + height] : [x, position === 'top' ? y : y + height],
    rotation: upright ? Math.PI / 2 : 0,
    nameDirection: direction,
    tickDirection: axisModel.get(['axisTick', 'inside']) ? -direction : direction,
    labelDirection: labelInside ?? axisModel.get(['axisLabel', 'inside']) ? -direction : direction,
    labelRotate: position === 'top' ? -rotate : rotate,
  };
}

export class SingleAxisModel extends AxisModel {
  static layoutMode = 'box';
  coordinateSystem: Single;
  getCoordSysModel() { return this; }
}
registerAxisModel('single', SingleAxisModel);
registerCoordinateSystem('single', Single);
