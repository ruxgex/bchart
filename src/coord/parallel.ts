// Parallel coordinates: axes side by side, each showing one dimension of the data.
import { clone, isObject, merge, toArray } from '../util/util.ts';
import { clamp, round } from '../util/number.ts';
import { getLayoutRect, layoutReference } from '../util/layout.ts';
import { ComponentModel, registerModel } from '../model/component.ts';
import { makeStyleMapper } from '../model/model.ts';
import { registerCoordinateSystem, registerPreprocessor } from '../core/registry.ts';
import type { AxisLayout } from '../component/axis/builder.ts';
import { moveRange } from '../component/data-zoom/model.ts';
import { attach, referredSystem } from './attach.ts';
import { Axis, AxisModel, axisTypeOf, createScale, isOnBand, registerAxisModel } from './axis.ts';
import { niceAxis, readAxisRange } from './extent.ts';

export type ActiveState = 'normal' | 'active' | 'inactive';

export class ParallelAxis extends Axis {
  coordinateSystem: Parallel;
  axisIndex: number;
  isHorizontal() { return this.coordinateSystem.model.get('layout') !== 'horizontal'; }
}

const selectStyle = makeStyleMapper([['fill', 'color'], ['lineWidth', 'borderWidth'], ['stroke', 'borderColor'], ['width', 'width'], ['opacity', 'opacity']]);
export class ParallelAxisModel extends AxisModel {
  coordinateSystem: Parallel;
  /** The ranges chosen by brushing on the axis. */
  activeIntervals: number[][] = [];
  getCoordSysModel() { return this.ecModel.getComponent('parallel', this.get('parallelIndex') || 0); }
  getAreaSelectStyle() { return selectStyle(this.getModel('areaSelectStyle')); }
  setActiveIntervals(intervals: number[][]) { this.activeIntervals = (intervals || []).map(([a, b]) => (a <= b ? [a, b] : [b, a])); }
  getActiveState(value?: any): ActiveState {
    if (!this.activeIntervals.length) return 'normal';
    return value != null && this.activeIntervals.some(([lo, hi]) => lo <= value && value <= hi) ? 'active' : 'inactive';
  }
}
registerAxisModel('parallel', ParallelAxisModel);

const EXPAND_KEYS = ['axisExpandable', 'axisExpandCenter', 'axisExpandCount', 'axisExpandWidth', 'axisExpandWindow'];
export class ParallelModel extends ComponentModel {
  static type = 'parallel';
  static dependencies = ['parallelAxis'];
  static layoutMode = 'box';
  /** `dim0`, `dim1`, … in the order of the axes. */
  dimensions: string[];
  parallelAxisIndex: number[];
  init(option: any, parent: any, ecModel: any) { super.init(option, parent, ecModel); this.collect(); }
  mergeOption(option: any, ecModel?: any) {
    if (option) super.mergeOption(option, ecModel);
    this.collect();
  }
  private collect() {
    const axes = this.ecModel.queryComponents({ mainType: 'parallelAxis' }).filter((axis: any) => (axis.get('parallelIndex') || 0) === this.componentIndex);
    this.dimensions = axes.map((axis: any) => `dim${axis.get('dim')}`);
    this.parallelAxisIndex = axes.map((axis: any) => axis.componentIndex);
  }
  contains(model: any, ecModel: any) { const index = model.get('parallelIndex'); return index != null && ecModel.getComponent('parallel', index) === this; }
  setAxisExpand(options: any) { for (const key of EXPAND_KEYS) if (key in options) this.option[key] = options[key]; }
}
registerModel(ParallelModel);

export class Parallel {
  type = 'parallel';
  dimensions: string[];
  private axes = new Map<string, ParallelAxis>();
  private places = new Map<string, AxisLayout>();
  private rect: any;

  constructor(public name: string, public model: ParallelModel, ecModel: any, api: any) {
    this.dimensions = model.dimensions;
    this.rect = getLayoutRect(model.getBoxLayoutParams(), layoutReference(model, api).rect);
    this.dimensions.forEach((dim, i) => {
      const axisIndex = model.parallelAxisIndex[i], axisModel = ecModel.getComponent('parallelAxis', axisIndex), type = axisTypeOf(axisModel), axis = new ParallelAxis(dim, createScale(axisModel, type));
      axis.type = type;
      axis.axisIndex = axisIndex;
      axis.onBand = isOnBand(axis.scale, axisModel);
      axis.inverse = !!axisModel.get('inverse');
      axis.model = axisModel;
      axis.coordinateSystem = axisModel.coordinateSystem = this;
      axisModel.axis = axis;
      this.axes.set(dim, axis);
    });
    this.place();
  }
  update() { for (const axis of this.axes.values()) { readAxisRange(axis); niceAxis(axis); } }
  getModel() { return this.model; }
  getRect() { return this.rect; }
  getAxis(dim: string) { return this.axes.get(dim); }
  getAxes() { return [...this.axes.values()]; }

  // ---- layout

  private info() {
    const { model, rect } = this, count = this.dimensions.length, side = model.get('layout') === 'horizontal' ? 0 : 1, length = side ? rect.height : rect.width;
    const width = clamp(model.get('axisExpandWidth'), 0, length), open = clamp(model.get('axisExpandCount') || 0, 0, count), given = model.get('axisExpandWindow');
    const size = clamp(given ? given[1] - given[0] : width * (open - 1), 0, length), from = given ? given[0] : width * (model.get('axisExpandCenter') || Math.floor(count / 2)) - size / 2, to = from + size;
    const least = (length - size) / (count - open), collapsed = least < 3 ? 0 : least;
    return {
      side, length, count, width, collapsed, window: [from, to], base: side ? rect.y : rect.x, axisBase: side ? rect.x : rect.y, axisLength: side ? rect.width : rect.height,
      expandable: model.get('axisExpandable') && count > 3 && count > open && open > 1 && width > 0 && length > 0,
      /** The first and last axis inside the window, and where the window starts on screen. */
      inner: [Math.floor(round(from / width, 1)) + 1, Math.ceil(round(to / width, 1)) - 1], windowStart: collapsed / width * from,
    };
  }
  private place() {
    const info = this.info(), { side, length, count, width, collapsed, window, axisLength, expandable, inner, windowStart } = info, { x, y } = this.rect, step = length / (count - 1);
    for (const axis of this.axes.values()) if (axis.inverse) axis.setExtent(axisLength, 0); else axis.setExtent(0, axisLength);
    this.dimensions.forEach((dim, i) => {
      let at = step * i, room = step, shown = true, cut: number;
      if (expandable) {
        shown = i >= inner[0] && i <= inner[1];
        at = shown ? windowStart + i * width - window[0] : i < inner[0] ? i * collapsed : length - (count - 1 - i) * collapsed;
        room = shown ? width : collapsed;
        cut = shown ? undefined : collapsed;
      }
      this.places.set(dim, {
        position: side ? [x, y + at] : [x + at, y + axisLength], rotation: side ? 0 : Math.PI / 2,
        axisNameAvailableWidth: room, axisLabelShow: shown, nameTruncateMaxWidth: cut, tickDirection: 1, labelDirection: 1,
      } as AxisLayout);
    });
  }
  getAxisLayout(dim: string): AxisLayout { return clone(this.places.get(dim)); }
  axisCoordToPoint(coord: number, dim: string): number[] {
    const { position: [x, y], rotation } = this.places.get(dim);
    return rotation ? [x, y - coord] : [x + coord, y];
  }
  dataToPoint(value: any, dim: string): number[] { return this.axisCoordToPoint(this.axes.get(dim).dataToCoord(value), dim); }
  containPoint(point: number[]) {
    const { side, base, length, axisBase, axisLength } = this.info(), along = point[side], across = point[1 - side];
    return across >= axisBase && across <= axisBase + axisLength && along >= base && along <= base + length;
  }
  /** The axes to spread out when the pointer is at a point. */
  getSlidedAxisExpandWindow(point: number[]): { axisExpandWindow: number[]; behavior: 'none' | 'slide' | 'jump' } {
    const { side, base, windowStart, window, width, count, collapsed } = this.info(), extent = [0, width * (count - 1)], size = window[1] - window[0];
    if (!this.containPoint(point)) return { behavior: 'none', axisExpandWindow: window };
    const at = point[side] - base - windowStart;
    if (!collapsed) {
      const to = Math.min(extent[1], Math.max(0, extent[1] * at / size - size / 2) + size);
      return { behavior: 'slide', axisExpandWindow: [to - size, to] };
    }
    const [edge, slide, jump] = this.model.get('axisExpandSlideTriggerArea'), jumps = edge != null && (at < size * edge || at > size * (1 - edge));
    let delta: number;
    if (jumps) delta = at < size * edge ? at - size * jump : at - size * (1 - jump);
    else delta = at < size * slide ? at - size * slide : at > size * (1 - slide) ? at - size * (1 - slide) : 0;
    if (!delta) return { behavior: 'none', axisExpandWindow: window };
    return { behavior: jumps ? 'jump' : 'slide', axisExpandWindow: moveRange(delta * width / collapsed, window, extent, 'all') };
  }

  // ---- brushing

  hasAxisBrushed() { return this.getAxes().some(axis => axis.model.activeIntervals.length > 0); }
  /** Whether items lie within what is brushed on every axis. */
  eachActiveState(data: any, visit: (state: ActiveState, index: number) => void, start = 0, end = data.count()) {
    const brushed = this.getAxes().filter(axis => axis.model.activeIntervals.length).map(axis => ({ model: axis.model, dim: data.mapDimension(axis.dim) }));
    for (let i = start; i < end; i++) visit(!brushed.length ? 'normal' : brushed.every(({ model, dim }) => model.getActiveState(data.get(dim, i)) === 'active') ? 'active' : 'inactive', i);
  }

  static create(ecModel: any, api: any): Parallel[] {
    const out: Parallel[] = [];
    ecModel.eachComponent('parallel', (model: any, index: number) => { out.push(model.coordinateSystem = new Parallel(`parallel_${index}`, model, ecModel, api)); });
    ecModel.eachSeries((series: any) => { if (attach(series, 'parallel', referredSystem) === 'data') for (const axis of series.coordinateSystem.getAxes()) axis.series.push(series); });
    return out;
  }
}
registerCoordinateSystem('parallel', Parallel);
registerPreprocessor((option: any) => {
  if (!option.parallel && toArray(option.series).some((series: any) => series?.type === 'parallel')) option.parallel = [{}];
  const systems = toArray(option.parallel);
  for (const axis of toArray(option.parallelAxis)) {
    const defaults = isObject(axis) && systems[(axis as any).parallelIndex || 0]?.parallelAxisDefault;
    if (defaults) merge(axis, defaults, false);
  }
});
