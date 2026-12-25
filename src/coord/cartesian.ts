// The x/y coordinate system: grids, their axes, and how much room axis labels take.
import { isObject } from '../util/util.ts';
import { parseSize } from '../util/number.ts';
import { getLayoutRect, layoutReference, getLayoutParams, mergeLayoutParam } from '../util/layout.ts';
import { BoundingRect } from '../render/geom.ts';
import { ComponentModel, registerModel } from '../model/component.ts';
import { SINGLE } from '../model/refer.ts';
import { registerCoordinateSystem, registerPreprocessor } from '../core/registry.ts';
import { AxisBuilder, axisShown, isCentered, type AxisLayout } from '../component/axis/builder.ts';
import { resizeRect } from '../label/layout.ts';
import { attach } from './attach.ts';
import { Axis, AxisModel, axisSpan, axisTypeOf, breaksOption, createScale, isIntervalOrLog, isOnBand, isOrdinal, labelFormatter, outerValue, registerAxisModel } from './axis.ts';
import { alignAxis, canAlign, niceAxis, readAxisRange } from './extent.ts';

type Dim = 'x' | 'y';
type Side = 'left' | 'right' | 'top' | 'bottom';

export class Axis2D extends Axis {
  grid: Grid;
  builder: AxisBuilder;
  /** The axis this one crosses at zero. */
  onZeroOf: Axis2D = null;
  /** Global coord = base + sign × coord. */
  private base = 0;
  private sign = 1;
  constructor(dim: Dim, scale: any, public position: Side) { super(dim, scale); }

  isHorizontal() { return this.position === 'top' || this.position === 'bottom'; }
  /** Stretches the axis over the grid. */
  place(from: number, size: number) {
    const [a, b] = this.getExtent(), next = this.inverse ? [size, 0] : [0, size];
    if (a !== next[0] || b !== next[1]) this.invalidateLabels();
    this.setExtent(next[0], next[1]);
    this.sign = this.dim === 'x' ? 1 : -1;
    this.base = this.dim === 'x' ? from : size + from;
  }
  toGlobalCoord(coord: number) { return this.base + this.sign * coord; }
  toLocalCoord(coord: number) { return (coord - this.base) * this.sign; }
  /** Like `coefficients`, but to positions on the canvas. */
  globalCoefficients() {
    const local = this.coefficients();
    return local && { slope: local.slope * this.sign, offset: this.base + this.sign * local.offset, log: local.log };
  }
  getGlobalExtent(ascending?: boolean): number[] {
    const out = this.getExtent().map(coord => this.toGlobalCoord(coord));
    return ascending && out[0] > out[1] ? out.reverse() : out;
  }
  pointToData(point: number[], clamp?: boolean) { return this.coordToData(this.toLocalCoord(point[this.dim === 'x' ? 0 : 1]), clamp); }
  getAxesOnZeroOf(): Axis2D[] { return this.onZeroOf ? [this.onZeroOf] : []; }
  setCategorySortInfo(info: any) {
    if (this.type !== 'category') return false;
    this.model.option.categorySortInfo = info;
    (this.scale as any).setSortInfo(info);
  }
}

export class Cartesian2D {
  type = 'cartesian2d';
  dimensions = ['x', 'y'];
  private linear: { x: any; y: any } = null;
  constructor(public name: string, public master: Grid, public model: any, private x: Axis2D, private y: Axis2D) {}
  getAxis(dim: string): Axis2D { return dim === 'x' ? this.x : dim === 'y' ? this.y : undefined; }
  getAxes() { return [this.x, this.y]; }
  getAxesByScale(type: string) { return this.getAxes().filter(axis => axis.scale.type === type); }
  getBaseAxis(): Axis2D { return this.getAxesByScale('ordinal')[0] || this.getAxesByScale('time')[0] || this.x; }
  getOtherAxis(axis: Axis2D): Axis2D { return axis.dim === 'x' ? this.y : this.x; }

  /** Works out straight formulas for both axes once their final size is known. */
  prepare() {
    const x = this.x.globalCoefficients(), y = this.y.globalCoefficients();
    this.linear = x && y && !x.log && !y.log && !isOrdinal(this.x.scale) && !isOrdinal(this.y.scale) ? { x, y } : null;
  }
  dataToPoint(data: any[], clamp?: any, out: number[] = []): number[] {
    const [a, b] = data, { linear } = this;
    if (linear && !clamp && typeof a === 'number' && typeof b === 'number' && isFinite(a) && isFinite(b)) {
      out[0] = linear.x.slope * a + linear.x.offset;
      out[1] = linear.y.slope * b + linear.y.offset;
      return out;
    }
    out[0] = this.x.toGlobalCoord(this.x.dataToCoord(a, clamp === true));
    out[1] = this.y.toGlobalCoord(this.y.dataToCoord(b, clamp === true));
    return out;
  }
  pointToData(point: number[], clamp?: any, out: number[] = []): number[] {
    out[0] = this.x.pointToData(point, clamp === true);
    out[1] = this.y.pointToData(point, clamp === true);
    return out;
  }
  clampData(data: any[], out: number[] = []): number[] {
    [this.x, this.y].forEach((axis, i) => {
      const [a, b] = axis.scale.getExtent();
      out[i] = Math.min(Math.max(Math.min(a, b), axis.scale.parse(data[i])), Math.max(a, b));
    });
    return out;
  }
  prepareCustom() {
    const { x, y, width, height } = this.master.getRect();
    return {
      coordSys: { type: 'cartesian2d', x, y, width, height },
      api: {
        coord: (data: any[]) => this.dataToPoint(data),
        size: (size: any[], at: any[] = [0, 0]) => this.getAxes().map((axis, k) => axisSpan(axis, size[k], at[k])),
      },
    };
  }
  containPoint(point: number[]) { return this.x.contain(this.x.toLocalCoord(point[0])) && this.y.contain(this.y.toLocalCoord(point[1])); }
  containData(data: any[]) { return this.x.containData(data[0]) && this.y.containData(data[1]); }
  containZone(a: any[], b: any[]) {
    const p = this.dataToPoint(a), q = this.dataToPoint(b);
    return this.getArea().intersect(new BoundingRect(p[0], p[1], q[0] - p[0], q[1] - p[1]));
  }
  getArea(tolerance = 0): BoundingRect {
    const [x0, x1] = this.x.getGlobalExtent(true), [y0, y1] = this.y.getGlobalExtent(true);
    return new BoundingRect(x0 - tolerance, y0 - tolerance, x1 - x0 + tolerance * 2, y1 - y0 + tolerance * 2);
  }
}

const SIDES: Record<Dim, Side[]> = { x: ['bottom', 'top'], y: ['left', 'right'] };

export class Grid {
  type = 'grid';
  static dimensions = ['x', 'y'];
  dimensions = Grid.dimensions;
  axisPointerEnabled = true;
  name: string;
  private rect: any;
  private axes: Record<Dim, Axis2D[]> = { x: [], y: [] };
  private cartesians: Cartesian2D[] = [];

  constructor(public model: any, ecModel: any) {
    const taken = new Set<string>(), found: Record<Dim, Axis2D[]> = { x: [], y: [] };
    for (const dim of ['x', 'y'] as Dim[]) {
      ecModel.eachComponent(`${dim}Axis`, (axisModel: any, index: number) => {
        if (axisModel.getCoordSysModel() !== model) return;
        const [usual, other] = SIDES[dim], asked = axisModel.get('position');
        const position = asked === usual || asked === other ? asked : taken.has(usual) ? other : usual;
        taken.add(position);
        const type = axisTypeOf(axisModel), axis = new Axis2D(dim, createScale(axisModel, type, true), position);
        axis.type = type;
        axis.onBand = isOnBand(axis.scale, axisModel);
        axis.inverse = !!axisModel.get('inverse');
        axis.model = axisModel;
        axis.grid = this;
        axis.index = index;
        axisModel.axis = axis;
        found[dim].push(axis);
      });
    }
    if (!found.x.length || !found.y.length) return;
    this.axes = found;
    for (const x of found.x) for (const y of found.y) this.cartesians.push(new Cartesian2D(`x${x.index}y${y.index}`, this, model, x, y));
    for (const dim of ['x', 'y'] as Dim[]) linkAligned(found[dim]);
  }
  getRect() { return this.rect; }
  getAxis(dim: string, index = 0): Axis2D { return this.axes[dim as Dim]?.find(axis => axis.index === index); }
  getAxes(): Axis2D[] { return [...this.axes.x, ...this.axes.y]; }
  getCartesians() { return this.cartesians.slice(); }
  getCartesian(x?: any, y?: any): Cartesian2D {
    if (isObject(x)) ({ xAxisIndex: x, yAxisIndex: y } = x);
    else if (x != null && y != null) return this.cartesians.find(one => one.name === `x${x}y${y}`);
    return this.cartesians.find(one => one.getAxis('x').index === x || one.getAxis('y').index === y);
  }
  getTooltipAxes(dim: string) {
    const baseAxes = new Set<Axis2D>(), otherAxes = new Set<Axis2D>();
    for (const cartesian of this.cartesians) {
      const base = dim != null && dim !== 'auto' ? cartesian.getAxis(dim) : cartesian.getBaseAxis();
      baseAxes.add(base);
      otherAxes.add(cartesian.getOtherAxis(base));
    }
    return { baseAxes: Array.from(baseAxes), otherAxes: Array.from(otherAxes) };
  }
  containPoint(point: number[]) { return !!this.cartesians[0]?.containPoint(point); }

  private target(finder: any): { cartesian?: Cartesian2D; axis?: Axis2D } {
    const { seriesModel, gridModel } = finder;
    const xModel = finder.xAxisModel || seriesModel?.getReferringComponents('xAxis', SINGLE).models[0];
    const yModel = finder.yAxisModel || seriesModel?.getReferringComponents('yAxis', SINGLE).models[0];
    if (seriesModel) return { cartesian: this.cartesians.includes(seriesModel.coordinateSystem) ? seriesModel.coordinateSystem : null };
    if (xModel && yModel) return { cartesian: this.getCartesian(xModel.componentIndex, yModel.componentIndex) };
    if (xModel) return { axis: this.getAxis('x', xModel.componentIndex) };
    if (yModel) return { axis: this.getAxis('y', yModel.componentIndex) };
    return gridModel?.coordinateSystem === this ? { cartesian: this.cartesians[0] } : {};
  }
  convertToPixel(_ecModel: any, finder: any, value: any) {
    const { cartesian, axis } = this.target(finder);
    return cartesian ? cartesian.dataToPoint(value) : axis ? axis.toGlobalCoord(axis.dataToCoord(value)) : null;
  }
  convertFromPixel(_ecModel: any, finder: any, value: any) {
    const { cartesian, axis } = this.target(finder);
    return cartesian ? cartesian.pointToData(value) : axis ? axis.coordToData(axis.toLocalCoord(value)) : null;
  }

  /** Settles the range of every axis, then the layout, once the data has been processed. */
  update(_ecModel: any, api: any) {
    for (const axis of this.getAxes()) {
      readAxisRange(axis);
      if (isOrdinal(axis.scale)) (axis.scale as any).setSortInfo(axis.model.get('categorySortInfo'));
    }
    for (const dim of ['x', 'y'] as Dim[]) {
      const axes = this.axes[dim].slice().reverse();
      for (const axis of axes) if (!axis.alignTo) niceAxis(axis);
      for (const axis of axes) if (axis.alignTo) canAlign(axis, axis.alignTo) ? alignAxis(axis, axis.alignTo) : niceAxis(axis);
    }
    const crossed = new Set<Axis2D>();
    for (const [dim, other] of [['x', 'y'], ['y', 'x']] as Dim[][]) for (const axis of this.axes[dim]) crossAtZero(axis, this.axes[other], crossed);
    this.resize(this.model, api);
  }

  /** `early` runs before the data is known: only the outer rectangle is needed then. */
  resize(model: any, api: any, early?: boolean) {
    const reference = layoutReference(model, api).rect, rect = this.rect = getLayoutRect(model.getBoxLayoutParams(), reference);
    this.place();
    if (early || !this.cartesians.length) return;
    const contain = model.get('containLabel'), axes = this.getAxes();
    for (const axis of axes) {
      axis.builder = axisShown(axis.model) ? new AxisBuilder(axis.model, api, { ...axisLayout(rect, axis.model), ...this.autoShow(axis), defaultNameMoveOverlap: !contain }) : null;
    }
    if (contain) this.containLabels();
    else this.fitInside(reference);
    for (const axis of axes) {
      if (!axis.builder) continue;
      const { position, labelOffset } = axisLayout(rect, axis.model);
      axis.builder.updateLayout({ position, labelOffset });
      axis.builder.build({ labels: true });
    }
    const level = this.nameLevels(reference);
    for (const axis of axes) {
      axis.builder?.buildName(level[axis.dim as Dim], this.crossing(axis));
      axis.builder?.buildLine();
    }
    for (const cartesian of this.cartesians) cartesian.prepare();
  }
  private place() {
    const { rect } = this;
    for (const axis of this.axes.x) axis.place(rect.x, rect.width);
    for (const axis of this.axes.y) axis.place(rect.y, rect.height);
  }
  private crossing(axis: Axis2D) { return this.axes[axis.dim === 'x' ? 'y' : 'x'].map(other => other.builder).filter(Boolean); }
  private nameLevels(reference: any): Record<Dim, number> {
    return { y: this.rect.width <= reference.width * 0.5 ? 0 : 2, x: this.rect.height <= reference.height * 0.5 ? 0 : 1 };
  }
  /** Lines and ticks of an axis are drawn by default only when they help to read a number axis. */
  private autoShow(axis: Axis2D): Partial<AxisLayout> {
    const show = this.cartesians.some(one => one.getAxes().includes(axis) && isIntervalOrLog(one.getOtherAxis(axis).scale));
    return { axisLineAutoShow: show, axisTickAutoShow: show && !(axis.type === 'category' && axis.onBand) };
  }

  /** Shrinks the grid until labels and names stay within the outer bounds. */
  private fitInside(reference: any) {
    const { model, rect } = this, mode = model.get('outerBoundsMode', true);
    if (mode === 'none') return;
    const outer = mode === 'same' ? rect.clone() : getLayoutRect(model.get('outerBounds', true) || { left: 0, right: 0, top: 0, bottom: 0 }, reference);
    const withNames = model.get('outerBoundsContain', true) !== 'axisLabel', axes = this.getAxes().filter(axis => axis.builder);
    for (const axis of axes) {
      axis.estimating = true;
      axis.builder.buildLabels();
      axis.estimating = false;
    }
    if (withNames) {
      const level = this.nameLevels(reference);
      for (const axis of axes) axis.builder.buildName(level[axis.dim as Dim], this.crossing(axis));
    }

    // How far something sticks out counts more the closer it is to the far end, as shrinking moves it less there.
    const margin = [0, 0, 0, 0];
    const need = (item: any, vertical: boolean, share: number) => {
      const xy = vertical ? 'y' : 'x', wh = vertical ? 'height' : 'width', [near, far] = vertical ? [0, 2] : [3, 1];
      const grow = (overflow: number, part: number) => overflow > 0 && part > 1e-4 ? overflow / part : overflow;
      margin[near] = Math.max(margin[near], grow(outer[xy] - item[xy], 1 - share));
      margin[far] = Math.max(margin[far], grow(item[xy] + item[wh] - outer[xy] - outer[wh], share));
    };
    for (const axis of axes) {
      const vertical = axis.dim === 'y', { labels, name, nameLocation } = axis.builder;
      for (const item of labels) {
        if (item.label.ignore) continue;
        const share = axis.scale.normalize(outerValue(axis.scale, item.info.tick));
        need(item.rect, vertical, vertical ? 1 - share : share);
        need(item.rect, !vertical, NaN);
      }
      if (name && withNames) {
        need(name.rect, vertical, isCentered(nameLocation) ? 0.5 : NaN);
        need(name.rect, !vertical, NaN);
      }
    }
    need(rect, false, NaN);
    need(rect, true, NaN);
    if (margin.some(value => value > 0)) {
      resizeRect(rect, margin.map(value => -value), [parseSize(model.get('outerBoundsClampWidth', true) ?? '25%', rect.width), parseSize(model.get('outerBoundsClampHeight', true) ?? '25%', rect.height)]);
      this.place();
    }
    for (const axis of axes) axis.invalidateLabels();
  }
  /** `containLabel`: takes the size of the largest label off the grid. */
  private containLabels() {
    const { rect } = this;
    for (const axis of this.getAxes()) {
      const { model, scale } = axis, labelModel = axis.getLabelModel();
      if (labelModel.get('inside') || !labelModel.get('show') || scale.isBlank()) continue;
      const ticks = isOrdinal(scale) ? null : scale.getTicks(), [first] = scale.getExtent();
      const count = ticks ? ticks.length : (scale as any).count(), step = count > 40 ? Math.ceil(count / 40) : 1, format = labelFormatter(axis);
      const angle = (labelModel.get('rotate') || 0) * Math.PI / 180, cos = Math.abs(Math.cos(angle)), sin = Math.abs(Math.sin(angle));
      let all: BoundingRect;
      for (let i = 0; i < count; i += step) {
        const { x, y, width, height } = labelModel.getTextRect(format(ticks ? ticks[i] : { value: first + i }, i));
        const turned = new BoundingRect(x, y, width * cos + height * sin, width * sin + height * cos);
        if (all) all.union(turned); else all = turned;
      }
      if (!all) continue;
      const margin = model.get(['axisLabel', 'margin']), size = axis.isHorizontal() ? 'height' : 'width';
      rect[size] -= all[size] + margin;
      if (axis.position === 'top') rect.y += all.height + margin;
      else if (axis.position === 'left') rect.x += all.width + margin;
    }
    this.place();
  }

  static create(ecModel: any, api: any): Grid[] {
    const grids: Grid[] = [];
    ecModel.eachComponent('grid', (model: any, index: number) => {
      const grid = new Grid(model, ecModel);
      grid.name = `grid_${index}`;
      grid.resize(model, api, true);
      model.coordinateSystem = grid;
      grids.push(grid);
    });
    ecModel.eachSeries((series: any) => {
      let axes: Axis2D[];
      const found = attach(series, 'cartesian2d', () => {
        const [x, y] = ['xAxis', 'yAxis'].map(type => series.getReferringComponents(type, SINGLE).models[0]);
        const gridModel = x?.getCoordSysModel();
        if (!gridModel) throw new Error(`Grid "${x?.get('gridIndex') ?? x?.get('gridId') ?? 0}" not found`);
        if (gridModel !== y.getCoordSysModel()) throw new Error('xAxis and yAxis must use the same grid');
        axes = [x.axis, y.axis];
        return gridModel.coordinateSystem.getCartesian(x.componentIndex, y.componentIndex);
      });
      if (found) for (const axis of axes) axis?.series.push(series);
    });
    return grids;
  }
}

/** Decides which axes copy the ticks of another one (`alignTicks`). */
function linkAligned(axes: Axis2D[]) {
  let target: Axis2D = null;
  const following: Axis2D[] = [];
  for (const axis of axes.slice().reverse()) {
    const { model } = axis;
    if (!isIntervalOrLog(axis.scale) || breaksOption(model, axis.type, true) != null) continue;
    if (model.get('alignTicks') && model.get('interval') == null) following.push(axis);
    else target = axis;
  }
  target = target || following.pop();
  if (target) for (const axis of following) axis.alignTo = target;
}

/** Finds the axis whose zero this one is drawn at. Each axis is only used once. */
function crossAtZero(axis: Axis2D, others: Axis2D[], crossed: Set<Axis2D>) {
  axis.onZeroOf = null;
  const onZero = axis.model.get(['axisLine', 'onZero']), index = axis.model.get(['axisLine', 'onZeroAxisIndex']);
  if (!onZero) return;
  const fits = (other: Axis2D) => {
    if (!other || other.type === 'category' || other.type === 'time' || (onZero === 'auto' && other.zeroDiscouraged)) return false;
    const [a, b] = other.scale.getExtent();
    return Math.min(a, b) <= 0 && Math.max(a, b) >= 0;
  };
  const found = index != null ? [others.find(other => other.index === index)].find(fits) : others.find(other => fits(other) && !crossed.has(other));
  if (!found) return;
  axis.onZeroOf = found;
  crossed.add(found);
}

/** Where an axis lies in a rectangle, and which way its labels go. */
export function axisLayout(rect: any, axisModel: any, options: { labelInside?: boolean } = {}): AxisLayout {
  const axis: Axis2D = axisModel.axis, x = axis.dim === 'x', other = axis.onZeroOf, offset = axisModel.get('offset') || 0;
  const near = (x ? rect.y : rect.x) - offset, far = (x ? rect.y + rect.height : rect.x + rect.width) + offset;
  const after = axis.position === 'bottom' || axis.position === 'right', side = after ? far : near;
  const at = other ? Math.max(Math.min(other.toGlobalCoord(other.dataToCoord(0)), far), near) : side;
  const direction = after ? 1 : -1, rotate = axisModel.get(['axisLabel', 'rotate']);
  return {
    position: x ? [rect.x, at] : [at, rect.y + rect.height],
    rotation: x ? 0 : Math.PI / 2,
    nameDirection: direction,
    tickDirection: axisModel.get(['axisTick', 'inside']) ? -direction : direction,
    labelDirection: options.labelInside ?? axisModel.get(['axisLabel', 'inside']) ? -direction : direction,
    labelOffset: other ? side - at : 0,
    labelRotate: !other && axis.position === 'top' ? -rotate : rotate,
  };
}

export class CartesianAxisModel extends AxisModel {
  getCoordSysModel() { return this.getReferringComponents('grid', SINGLE).models[0]; }
}
registerAxisModel('x', CartesianAxisModel, { offset: 0 });
registerAxisModel('y', CartesianAxisModel, { offset: 0 });

export class GridModel extends ComponentModel {
  static type = 'grid';
  static dependencies = ['xAxis', 'yAxis'];
  static layoutMode = 'box';
  mergeDefaultAndTheme(option: any, ecModel: any) {
    const bounds = getLayoutParams(option.outerBounds);
    super.mergeDefaultAndTheme(option, ecModel);
    if (option.outerBounds) mergeLayoutParam(option.outerBounds, bounds);
  }
  mergeOption(option: any, ecModel: any) {
    super.mergeOption(option, ecModel);
    if (option.outerBounds && this.option.outerBounds) mergeLayoutParam(this.option.outerBounds, option.outerBounds);
  }
}
registerModel(GridModel);
registerCoordinateSystem('cartesian2d', Grid);
registerPreprocessor((option: any) => { if (option.xAxis && option.yAxis && !option.grid) option.grid = {}; });
