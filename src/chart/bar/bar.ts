// Bar series on cartesian and polar axes, including bars that sort themselves while they change.
import { registerModel } from '../../model/component.ts';
import { createSeriesData, SeriesModel } from '../../model/series.ts';
import { registerAction, registerChartView } from '../../core/registry.ts';
import { enableHover, stateStyles } from '../../core/states.ts';
import { ChartView } from '../../core/view.ts';
import { animationConfig } from '../../core/motion.ts';
import { Rect, Sausage, Sector } from '../../render/shapes.ts';
import { registerSampling } from '../../processor/sample.ts';
import { defaultInterpolatedLabel, defaultLabel, labelModels, setLabel, setValueAnimation } from '../../label/style.ts';
import { sectorRadius, sectorTextPosition, sectorTextRotation } from '../../label/sector.ts';
import { isCrowd, joinCrowd, type Crowd } from '../helper/crowd.ts';
import { sharing } from '../helper/sharing.ts';
import { buildTiles } from '../helper/tiles.ts';
import { LargeBars, largeBars } from './large.ts';
import { registerBarLayout } from './layout.ts';
import './polar.ts';

export class BaseBarSeriesModel extends SeriesModel {
  getInitialData(_option?: any, _ecModel?: any): any { return createSeriesData(null, this, { useEncodeDefaulter: true }); }
  /** Bars start at zero, or at the axis option `startValue`. */
  requiresStartValue(axis: any) { return this.getBaseAxis() !== axis; }

  /** Where a marker of a value sits: in the middle of the bar, or at the edges of its band. */
  getMarkerPosition(value: any[], dims?: string[], atTicks?: boolean): number[] {
    const system = this.coordinateSystem;
    if (!system?.clampData) return [NaN, NaN];
    const at = system.clampData(value), point = system.dataToPoint(at);
    if (!atTicks) {
      const data = this.getData();
      point[system.getBaseAxis().isHorizontal() ? 0 : 1] += data.getLayout('offset') + data.getLayout('size') / 2;
      return point;
    }
    system.getAxes().forEach((axis: any, k: number) => {
      if (axis.type !== 'category' || !dims) return;
      const ticks = axis.getTicksCoords(), end = dims[k] === 'x1' || dims[k] === 'y1';
      const target = at[k] + (end && !axis.getTickModel().get('alignWithLabel') ? 1 : 0);
      if (ticks.length < 2) return;
      if (ticks.length === 2) { point[k] = axis.toGlobalCoord(axis.getExtent()[end ? 1 : 0]); return; }
      let before: number, coord: number, step = 1;
      for (let i = 0; i < ticks.length; i++) {
        const { coord: here } = ticks[i], tick = i === ticks.length - 1 ? ticks[i - 1].tickValue + step : ticks[i].tickValue;
        if (tick === target) { coord = here; break; }
        if (tick < target) before = here;
        else if (before != null) { coord = (here + before) / 2; break; }
        if (i === 1) step = tick - ticks[0].tickValue;
      }
      point[k] = axis.toGlobalCoord(coord ?? (before ? ticks[ticks.length - 1].coord : ticks[0].coord));
    });
    return point;
  }
}
export class BarSeriesModel extends BaseBarSeriesModel {
  static type = 'series.bar';
  static dependencies = ['grid', 'polar'];
  brushSelector(dataIndex: number, data: any, selectors: any) { return selectors.rect(data.getItemLayout(dataIndex)); }
  isLarge() { return !!this.get('large') && this.getData().count() >= this.get('largeThreshold') && this.coordinateSystem?.type === 'cartesian2d'; }
}

type Box = { x: number; y: number; width: number; height: number };
/** Cuts a bar, whose size can be negative, to an area. Returns true when nothing is left. */
function clipBox(area: Box, box: Box): boolean {
  let gone = false;
  for (const [xy, wh] of [['x', 'width'], ['y', 'height']] as const) {
    const size = box[wh], lo = Math.min(box[xy], box[xy] + size), hi = Math.max(box[xy], box[xy] + size), end = area[xy] + area[wh];
    let a = Math.max(lo, area[xy]), length = Math.min(hi, end) - a;
    if (length < 0) {
      gone = true;
      if (a > end) a += length;
      length = 0;
    }
    box[xy] = size < 0 ? a + length : a;
    box[wh] = size < 0 ? -length : length;
  }
  return gone;
}
function clipRing(area: any, ring: any): boolean {
  const flipped = ring.r0 > ring.r, r = Math.min(Math.max(ring.r, ring.r0), area.r), r0 = Math.max(Math.min(ring.r, ring.r0), area.r0);
  ring.r = flipped ? r0 : r;
  ring.r0 = flipped ? r : r0;
  return r < r0;
}

const borderOf = (model: any): number => {
  const color = model.get(['itemStyle', 'borderColor']);
  return color && color !== 'none' ? model.get(['itemStyle', 'borderWidth']) || 0 : 0;
};
/** The bar without its border, which is drawn inside. */
function insideBorder(border: number, { x, y, width, height }: Box): Box {
  const line = border && Math.min(border, isNaN(width) ? Infinity : Math.abs(width), isNaN(height) ? Infinity : Math.abs(height));
  const sx = width > 0 ? 1 : -1, sy = height > 0 ? 1 : -1;
  return { x: x + sx * line / 2, y: y + sy * line / 2, width: width - sx * line, height: height - sy * line };
}
const finite = (shape: any, names: string[]) => names.every(name => isFinite(shape[name]));

class BarView extends ChartView {
  static type = 'bar';
  private elements = new Map<string, any>();
  /** The bars of long series are drawn as one. */
  crowd: Crowd;
  private sorted = false;
  private onRendered: () => void;
  private polarNames = { true: polarPosition(true), false: polarPosition(false) };

  render(series: any, _ecModel: any, api: any, payload: any) {
    const data = series.getData(), system = series.coordinateSystem;
    this.stopSorting(api);
    if (!system || (system.type !== 'cartesian2d' && system.type !== 'polar')) { this.paint([]); return; }
    if (series.isLarge?.()) {
      this.elements.clear();
      this.paint(largeBars(series, api), null);
      return;
    }
    const polar = system.type === 'polar', base = system.getBaseAxis(), upright = polar ? base.dim === 'angle' : base.isHorizontal();
    const sorting = !polar && series.get('realtimeSort', true) && base.type === 'category';
    if (sorting) this.keepSorted(series, data, base, system.getOtherAxis(base), api, series.ecModel.ssr && payload?.type !== 'changeAxisOrder');
    const area = system.getArea(), clips = series.get('clip', true) || sorting;
    if (payload?.type === 'changeAxisOrder' && !payload.isInitSort && this.elements.size) { this.reorder(series, data, base, area); return; }

    const background = series.get('showBackground', true) && series.getModel('backgroundStyle'), roundCap = series.get('roundCap', true), scopeOf = sharing(data, ['label', 'itemStyle', 'emphasis', 'blur', 'select', 'cursor'], barScope), axisModel = base.model;
    const make = (i: number, key?: string): any => {
      const layout = data.getItemLayout(i), scope = scopeOf(i);
      const shape = polar ? { ...layout } : insideBorder(scope.border, layout);
      if (!data.hasValue(i) || !finite(shape, polar ? ['cx', 'cy', 'r', 'startAngle', 'endAngle'] : ['x', 'y', 'width', 'height'])) return null;
      const hidden = clips && (polar ? clipRing(area, shape) : clipBox(area, shape));
      const Shape = !polar ? Rect : !upright && roundCap ? Sausage : Sector, el = new Shape({ shape, z2: 1 });
      el.key = key;
      el.name = 'item';
      el.ignore = hidden;
      if (polar) {
        el.calculateTextPosition = sectorTextPosition(this.polarNames[`${upright}`], Shape === Sausage);
        if (!roundCap) el.shape.cornerRadius = sectorRadius(scope.model.getModel('itemStyle'), shape as any) || 0;
      }
      else el.shape.r = scope.radius;
      this.dress(el, series, data, i, scope, polar, upright, system);
      el.enter = { shape: !polar ? { [upright ? 'height' : 'width']: 0 } : upright ? { r: (shape as any).r0 } : { endAngle: (shape as any).startAngle } };
      if (sorting) {
        el.takeOver = (old: any, config: any) => {
          const along = upright ? ['y', 'height'] : ['x', 'width'], across = upright ? ['x', 'width'] : ['y', 'height'];
          const from = (names: string[]) => ({ shape: Object.fromEntries(names.map(name => [name, old.shape[name]])) });
          const sideways = animationConfig('update', axisModel);
          if (config) el.animateFrom(from(along), config);
          if (config && sideways?.duration > 0) el.animateFrom(from(across), sideways);
        };
      }
      return el;
    };
    this.elements.clear();
    if (!polar && !sorting && isCrowd(series, api)) {
      const n = data.count(), boxes = new Float32Array(n * 4), backs: number[] = [], shared = barScope(series);
      for (let i = 0; i < n; i++) {
        const layout = data.getItemLayout(i), box = layout && insideBorder(data.hasOwn(i, ['itemStyle']) ? borderOf(data.getItemModel(i)) : shared.border, layout);
        if (layout && background) upright ? backs.push(layout.x, area.y, layout.width, area.height) : backs.push(layout.y, area.x, layout.height, area.width);
        boxes.set(box && data.hasValue(i) && finite(box, ['x', 'y', 'width', 'height']) && !(clips && clipBox(area, box)) ? [box.x, box.y, box.width, box.height] : [NaN, NaN, 0, 0], i * 4);
      }
      const { model, radius, focus, blurScope, disabled } = shared, state = (name: string) => model.getModel([name, 'itemStyle']).getItemStyle();
      const states = () => ({ emphasis: state('emphasis'), blur: state('blur'), select: state('select') });
      const tiles = buildTiles(series, boxes, { make, radius, states, focus, blurScope, disabled }, 1);
      this.paint([...background ? [backdrops(background, backs, upright)] : [], ...tiles], null);
      joinCrowd(this, tiles[0]);
      return;
    }
    const keys = data.keys(), out: any[] = [];
    for (let i = 0; i < data.count(); i++) {
      const layout = data.getItemLayout(i);
      if (!layout) continue;
      if (background) out.push(this.backdrop(background, layout, area, upright, polar, keys[i]));
      const el = make(i, keys[i]);
      if (!el) continue;
      data.setItemGraphicEl(i, el);
      this.elements.set(keys[i], el);
      out.push(el);
    }
    this.paint(out, payload?.isInitSort ? null : undefined);
    joinCrowd(this, null);
  }

  private dress(el: any, series: any, data: any, i: number, scope: BarScope, polar: boolean, upright: boolean, system: any) {
    const style = data.getItemVisual(i, 'style') || {}, { shape } = el, { labels, model } = scope;
    el.useStyle(style);
    if (scope.cursor) el.cursor = scope.cursor;
    const inverse = !polar && system.getOtherAxis(system.getBaseAxis()).inverse;
    const outside = polar
      ? upright ? shape.r >= shape.r0 ? 'endArc' : 'startArc' : shape.endAngle >= shape.startAngle ? 'endAngle' : 'startAngle'
      : upright ? (shape.height === 0 ? inverse : shape.height > 0) ? 'bottom' : 'top' : (shape.width === 0 ? !inverse : shape.width > 0) ? 'right' : 'left';
    el.buildStates = () => {
      stateStyles(el, model);
      if (polar && shape.startAngle === shape.endAngle) for (const name of ['emphasis', 'blur', 'select']) Object.assign(el.states[name].style, { fill: 'none', stroke: 'none' });
    };
    const options = {
      labelFetcher: series, labelDataIndex: i, defaultText: () => defaultLabel(data, i), inheritColor: style.fill, defaultOpacity: style.opacity, defaultOutsidePosition: outside,
    };
    setLabel(el, labels, options);
    const label = el.getTextContent();
    if (polar && label) {
      const position = model.get(['label', 'position']);
      el.textConfig.inside = position === 'middle' ? true : null;
      el.textConfig.rotation = sectorTextRotation(position === 'outside' ? outside : position, this.polarNames[`${upright}`], shape, model.get(['label', 'rotate']));
    }
    if (label) setValueAnimation(label, labels, series.getRawValue(i), options, data, value => defaultInterpolatedLabel(data, value));
    if (polar && shape.startAngle === shape.endAngle) Object.assign(el.style, { fill: 'none', stroke: 'none' });
    enableHover(el, scope.focus, scope.blurScope, scope.disabled);
  }

  /** The full height of the plot behind a bar. */
  private backdrop(model: any, layout: any, area: any, upright: boolean, polar: boolean, key: string) {
    const radius = model.get('borderRadius') || 0;
    const el = polar
      ? new Sector({ shape: {
        cx: area.cx, cy: area.cy, cornerRadius: radius,
        ...(upright ? { r0: area.r0, r: area.r, startAngle: layout.startAngle, endAngle: layout.endAngle } : { r0: layout.r0, r: layout.r, startAngle: 0, endAngle: Math.PI * 2 }),
      } })
      : new Rect({ shape: { ...(upright ? { x: layout.x, y: area.y, width: layout.width, height: area.height } : { x: area.x, y: layout.y, width: area.width, height: layout.height }), r: radius } });
    el.useStyle(model.getItemStyle());
    el.silent = true;
    el.z2 = 0;
    el.key = `background_${key}`;
    el.leave = null;
    return el;
  }

  // ---- bars that change places while their values change

  /** Moves the bars to their new places; their lengths keep growing as they were. */
  private reorder(series: any, data: any, base: any, area: any) {
    const keys = data.keys(), upright = base.isHorizontal(), config = series.isAnimationEnabled() ? animationConfig('update', base.model) : null;
    for (let i = 0; i < data.count(); i++) {
      const el = this.elements.get(keys[i]), layout = data.getItemLayout(i);
      if (!el || !layout) continue;
      const shape = insideBorder(borderOf(data.getItemModel(i)), layout);
      el.ignore = clipBox(area, shape);
      const target = { shape: upright ? { x: shape.x, width: shape.width } : { y: shape.y, height: shape.height } };
      if (config?.duration > 0) el.animateTo(target, config); else el.attr(target);
      data.setItemGraphicEl(i, el);
    }
  }
  /** Bars overtake each other while they grow; without frames (`atOnce`) they are put in order right away. */
  private keepSorted(series: any, data: any, base: any, value: any, api: any, atOnce: boolean) {
    if (!data.count()) return;
    const type = `${base.dim}Axis`, dim = data.mapDimension(base.dim);
    const order = (size: (i: number) => number) => {
      const list = Array.from({ length: data.count() }, (_, i) => ({ category: data.get(dim, i), size: size(i) ?? NaN }));
      return { ordinalNumbers: list.sort((a, b) => b.size - a.size).map(item => item.category) };
    };
    if (!this.sorted || atOnce) {
      this.sorted = true;
      const valueDim = data.mapDimension(value.dim);
      api.dispatchAction({ type: 'changeAxisOrder', componentType: type, isInitSort: true, axisId: base.index, sortInfo: order(i => data.get(valueDim, i)) });
      return;
    }
    const length = (i: number) => { const el = data.getItemGraphicEl(i); return el ? Math.abs(base.isHorizontal() ? el.shape.height : el.shape.width) || 0 : 0; };
    this.onRendered = () => {
      const { scale } = base, total = scale.getOrdinalMeta().categories.length;
      let last = Infinity, changed = false;
      for (let place = 0; place < total && !changed; place++) {
        const raw = data.rawIndexOf(dim, scale.getRawOrdinalNumber(place)), size = raw < 0 ? Number.MIN_VALUE : length(data.indexOfRawIndex(raw));
        if (size > last) changed = true;
        last = size;
      }
      if (!changed) return;
      const sortInfo = order(length), [from, to] = scale.getExtent();
      for (let place = Math.max(0, from); place <= Math.min(to, total - 1); place++) {
        if (sortInfo.ordinalNumbers[place] === scale.getRawOrdinalNumber(place)) continue;
        this.stopSorting(api);
        api.dispatchAction({ type: 'changeAxisOrder', componentType: type, axisId: base.index, sortInfo });
        return;
      }
    };
    api.getZr().on('rendered', this.onRendered);
  }
  private stopSorting(api: any) {
    if (this.onRendered) api.getZr().off('rendered', this.onRendered);
    this.onRendered = null;
  }
  remove(_ecModel: any, api: any) {
    this.stopSorting(api);
    this.crowd = null;
    this.elements.clear();
    this.sorted = false;
    this.paint([]);
  }
  dispose(_ecModel: any, api: any) { this.stopSorting(api); }
}

interface BarScope { model: any; labels: any; focus: any; blurScope: string; disabled: boolean; cursor: string; border: number; radius: any }
function barScope(model: any): BarScope {
  const emphasis = model.getModel('emphasis');
  return {
    model, labels: labelModels(model), focus: emphasis.get('focus'), blurScope: emphasis.get('blurScope'), disabled: emphasis.get('disabled'), cursor: model.getShallow('cursor'),
    border: borderOf(model), radius: model.get(['itemStyle', 'borderRadius']) || 0,
  };
}
/** The full height of the plot behind all bars of a long series. */
function backdrops(model: any, boxes: number[], upright: boolean) {
  const el = new LargeBars({ shape: { boxes, upright }, z2: 0, silent: true });
  el.useStyle(model.getItemStyle());
  return el;
}
/** `start` and `end` are along the arc for rays, along the angle for rings. */
function polarPosition(radial: boolean) {
  return (position: any) => /^(start|insideStart|end|insideEnd)$/.test(position) ? position + (radial ? 'Arc' : 'Angle') : position;
}

registerModel(BarSeriesModel);
registerChartView(BarView);
registerBarLayout('bar');
registerSampling('bar');
registerAction({ type: 'changeAxisOrder', event: 'changeAxisOrder', update: 'update' }, (payload: any, ecModel: any) => {
  ecModel.eachComponent({ mainType: payload.componentType || 'series', query: payload }, (model: any) => {
    if (payload.sortInfo) model.axis?.setCategorySortInfo(payload.sortInfo);
  });
});
