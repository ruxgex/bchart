// Draws the pointers: a line or a band at the value, a label on the axis, and a handle for touch.
import { createOrUpdateThrottle, clearThrottle, isArray, normalizeCssArray } from '../../util/util.ts';
import { matrix, vector } from '../../render/geom.ts';
import { Group } from '../../render/element.ts';
import { createIcon, Line, Rect } from '../../render/shapes.ts';
import { Text, textRect } from '../../render/text.ts';
import { reconcile } from '../../render/reconcile.ts';
import { stopEvent } from '../../render/handler.ts';
import { textStyle } from '../../label/style.ts';
import { ComponentModel, registerModel } from '../../model/component.ts';
import { ComponentView } from '../../core/view.ts';
import { animationConfig } from '../../core/motion.ts';
import { PRIORITY, registerAction, registerComponentView, registerPreprocessor, registerProcessor } from '../../core/registry.ts';
import { bandWidth } from '../../coord/axis.ts';
import { axisLayout } from '../../coord/cartesian.ts';
import { alignBeside, type AxisLayout } from '../axis/builder.ts';
import { collect, pointerInfo, settleValue, valueLabel, type AxisInfo } from './info.ts';
import { listenToPointer, stopListening } from './listener.ts';
import { moveAxisPointers } from './trigger.ts';

interface Anchor { x: number; y: number; rotation: number }
/** How a coordinate system places the parts of a pointer. */
export interface PointerPlace {
  line(): any;
  shadow(width: number): any;
  label(margin: number): { position: number[]; align: string; verticalAlign: string };
  handle?(margin: number): Anchor;
  /** Where the handle may go when dragged, and the point on screen it stands for. */
  drag?(from: Anchor, delta: number[]): { to: Anchor; point: number[]; tooltip: any };
  /** Items must be this far apart for the pointer to glide between them. */
  threshold?: number;
}
export const pointerPlaces: Record<string, (axisModel: any, value: any) => PointerPlace> = {};

/** The band around a pointer, kept within the axis. */
export const shadowEnds = (at: number, extent: number[], width: number) =>
  [Math.max(Math.min(extent[0], extent[1]), at - width / 2), Math.min(at + width / 2, Math.max(extent[0], extent[1]))];

/** Pointers of axes that are straight lines over a rectangle. */
export function straightPlace(axisModel: any, value: any, options: {
  horizontal: boolean; pixel: number; along: number[]; across: number[]; layout: (options?: any) => AxisLayout; tooltip: any;
}): PointerPlace {
  const { horizontal, pixel, along, across, tooltip } = options, { axis } = axisModel;
  const locate = ({ rotation, position, labelOffset, labelDirection }: AxisLayout, margin: number) => {
    const m = matrix.rotate([], matrix.create(), rotation);
    m[4] = position[0];
    m[5] = position[1];
    return vector.applyTransform([], [axis.dataToCoord(value), (labelOffset || 0) + (labelDirection || 1) * (margin || 0)], m);
  };
  return {
    line: () => new Line({
      subPixelOptimize: true,
      shape: horizontal ? { x1: pixel, y1: across[0], x2: pixel, y2: across[1] } : { x1: across[0], y1: pixel, x2: across[1], y2: pixel },
    }),
    shadow(width) {
      const [min, max] = shadowEnds(pixel, along, width), size = across[1] - across[0];
      return new Rect({ shape: horizontal ? { x: min, y: across[0], width: max - min, height: size } : { x: across[0], y: min, width: size, height: max - min } });
    },
    label(margin) {
      const layout = options.layout(), { align, verticalAlign } = alignBeside(layout.rotation, 0, layout.labelDirection);
      return { position: locate(layout, margin), align, verticalAlign };
    },
    handle(margin) {
      const layout = options.layout({ labelInside: false }), [x, y] = locate(layout, margin);
      return { x, y, rotation: layout.rotation + (layout.labelDirection < 0 ? Math.PI : 0) };
    },
    drag(from, delta) {
      const to = { ...from }, key = horizontal ? 'x' : 'y', middle = (across[0] + across[1]) / 2;
      to[key] = Math.max(Math.min(along[0], along[1]), Math.min(Math.max(along[0], along[1]), to[key] + delta[horizontal ? 0 : 1]));
      return { to, point: horizontal ? [to.x, middle] : [middle, to.y], tooltip };
    },
  };
}
pointerPlaces.grid = (axisModel, value) => {
  const { axis } = axisModel, { grid } = axis, horizontal = axis.dim === 'x';
  return straightPlace(axisModel, value, {
    horizontal, pixel: axis.toGlobalCoord(axis.dataToCoord(value, true)), along: axis.getGlobalExtent(),
    across: grid.getCartesian({ [`${axis.dim}AxisIndex`]: axis.index }).getOtherAxis(axis).getGlobalExtent(),
    layout: layout => axisLayout(grid.getRect(), axisModel, layout), tooltip: horizontal ? { verticalAlign: 'middle' } : { align: 'center' },
  });
};

class AxisPointer {
  private group = new Group();
  private handle: any = null;
  private value: any;
  private status: string;
  private info: AxisInfo;
  private place: PointerPlace;
  private dragging = false;
  private dragged: ReturnType<PointerPlace['drag']>;

  constructor(private api: any) { api.getZr().add(this.group); }

  render(info: AxisInfo, force: boolean) {
    const { model, axis } = info, value = model.get('value'), status = model.get('status');
    this.info = info;
    if (!force && value === this.value && status === this.status) return;
    this.value = value;
    this.status = status;
    const hidden = !status || status === 'hide';
    this.group.attr('ignore', hidden);
    this.handle?.attr('ignore', hidden);
    if (hidden) return;

    const place = this.place = pointerPlaces[info.system.type](axis.model, value), type = model.get('type'), children: any[] = [];
    if (type && type !== 'none') {
      const shadow = type === 'shadow';
      const el = shadow ? place.shadow(bandWidth(axis, (model.get('seriesDataIndices') || []).map((item: any) => axis.model.ecModel.getSeriesByIndex(item.seriesIndex)), 1).w) : place.line();
      el.useStyle(shadow ? { ...model.getModel('shadowStyle').getAreaStyle(), stroke: null } : { ...model.getModel('lineStyle').getLineStyle(), fill: null });
      el.key = 'pointer';
      children.push(el);
    }
    children.push(this.label(info, value));
    const z = model.get('z'), zlevel = model.get('zlevel');
    for (const el of children) {
      if (z != null) el.z = z;
      if (zlevel != null) el.zlevel = zlevel;
      el.silent = true;
    }
    const config = this.glides(place.threshold ?? 15) ? animationConfig('update', model) : null;
    reconcile(this.group, children, { enter: () => null, update: () => config, leave: () => null });
    this.drawHandle(config);
  }
  /** Follows the mouse without delay, but glides when it jumps from item to item. */
  private glides(threshold: number): boolean {
    const { model, axis, dataCount } = this.info, animation = model.get('animation'), category = axis.type === 'category', snap = model.get('snap');
    if (!snap && !category) return false;
    if (animation !== 'auto' && animation != null) return animation === true;
    if (category && bandWidth(axis).w > threshold) return true;
    const [from, to] = axis.getExtent();
    return !!snap && Math.abs(to - from) / dataCount > threshold;
  }
  private label({ model, axis }: AxisInfo, value: any) {
    const labelModel = model.getModel('label'), { ecModel } = axis.model;
    const text = valueLabel(value, axis, ecModel, model.get('seriesDataIndices'), { precision: labelModel.get('precision'), formatter: labelModel.get('formatter') });
    const padding = normalizeCssArray(labelModel.get('padding') || 0), font = labelModel.getFont(), rect = textRect(text, font);
    const width = rect.width + padding[1] + padding[3], height = rect.height + padding[0] + padding[2];
    const { position: [x, y], align, verticalAlign } = this.place.label(labelModel.get('margin'));
    const left = x - (align === 'right' ? width : align === 'center' ? width / 2 : 0), top = y - (verticalAlign === 'bottom' ? height : verticalAlign === 'middle' ? height / 2 : 0);
    let color = labelModel.get('backgroundColor');
    if (!color || color === 'auto') color = axis.model.get(['axisLine', 'lineStyle', 'color']);
    const el: any = new Text({
      x: Math.max(Math.min(left, this.api.getWidth() - width), 0), y: Math.max(Math.min(top, this.api.getHeight() - height), 0), z2: 10,
      style: textStyle(labelModel, {}, { text, font, fill: labelModel.getTextColor(), padding, backgroundColor: color }),
    });
    el.key = 'label';
    el.ignore = !labelModel.get('show');
    return el;
  }

  private drawHandle(config: any) {
    const { model } = this.info, handleModel = model.getModel('handle'), zr = this.api.getZr();
    if (this.dragging || !this.place.handle) return;
    if (!handleModel.get('show')) {
      if (this.handle) zr.remove(this.handle);
      this.handle = null;
      return;
    }
    const at = this.place.handle(handleModel.get('margin')), first = !this.handle;
    if (first) {
      this.handle = createIcon(handleModel.get('icon'), {
        cursor: 'move', draggable: true,
        onmousemove: (e: any) => stopEvent(e.event), onmousedown: () => this.moveHandle(0, 0), drift: (dx: number, dy: number) => this.moveHandle(dx, dy),
        ondragend: () => this.releaseHandle(),
      });
      zr.add(this.handle);
    }
    const { handle } = this, size = handleModel.get('size'), [w, h] = isArray(size) ? size : [size, size], z = model.get('z'), zlevel = model.get('zlevel');
    if (z != null) handle.z = z;
    if (zlevel != null) handle.zlevel = zlevel;
    handle.setStyle(handleModel.getItemStyle(null, ['color', 'borderColor', 'borderWidth', 'opacity', 'shadowColor', 'shadowBlur', 'shadowOffsetX', 'shadowOffsetY']));
    handle.scaleX = w / 2;
    handle.scaleY = h / 2;
    createOrUpdateThrottle(this, 'announce', handleModel.get('throttle') || 0, 'fixRate');
    if (first || !config) { handle.stopAnimation(); handle.attr(at); }
    else handle.animateTo(at, config);
  }
  private moveHandle(dx: number, dy: number) {
    const { handle } = this;
    if (!handle) return;
    this.dragging = true;
    this.dragged = this.place.drag({ x: handle.x, y: handle.y, rotation: handle.rotation }, [dx, dy]);
    handle.stopAnimation();
    handle.attr(this.dragged.to);
    this.announce();
  }
  announce() {
    const { axis } = this.info, { point, tooltip } = this.dragged;
    if (!this.handle) return;
    this.api.dispatchAction({
      type: 'updateAxisPointer', x: point[0], y: point[1], tooltipOption: tooltip, axesInfo: [{ axisDim: axis.dim, axisIndex: axis.model.componentIndex }],
    });
  }
  private releaseHandle() {
    this.dragging = false;
    if (!this.handle) return;
    this.drawHandle(animationConfig('update', this.info.model));
    this.api.dispatchAction({ type: 'hideTip' });
  }

  dispose() {
    const zr = this.api.getZr();
    clearThrottle(this, 'announce');
    zr.remove(this.group);
    if (this.handle) zr.remove(this.handle);
    this.handle = null;
  }
}

class AxisPointerModel extends ComponentModel {
  static type = 'axisPointer';
  /** Found out anew in every update, see info.ts. */
  coordSysAxesInfo: any;
}
registerModel(AxisPointerModel);

class AxisPointerView extends ComponentView {
  static type = 'axisPointer';
  private pointers = new Map<string, AxisPointer>();
  render(model: any, ecModel: any, api: any) {
    if (!api.isSSR()) {
      const triggerOn = model.get('triggerOn') || ecModel.getComponent('tooltip')?.get('triggerOn') || 'mousemove|click|mousewheel';
      listenToPointer('axisPointer', api, (trigger, e, dispatch) => {
        if (triggerOn === 'none' || (trigger !== 'leave' && triggerOn.indexOf(trigger) < 0)) return;
        dispatch({ type: 'updateAxisPointer', currTrigger: trigger, x: e?.offsetX, y: e?.offsetY });
      });
    }
    this.draw(ecModel, api, true);
  }
  updateAxisPointer(_model: any, ecModel: any, api: any) { this.draw(ecModel, api, false); }
  private draw(ecModel: any, api: any, force: boolean) {
    const { axes } = pointerInfo(ecModel);
    axes.forEach((info, key) => {
      if (!pointerPlaces[info.system.type]) return;
      if (force) settleValue(info);
      let pointer = this.pointers.get(key);
      if (!pointer) this.pointers.set(key, pointer = new AxisPointer(api));
      pointer.render(info, force);
    });
    this.pointers.forEach((pointer, key) => {
      if (axes.has(key)) return;
      pointer.dispose();
      this.pointers.delete(key);
    });
  }
  dispose(_ecModel: any, api: any) {
    stopListening('axisPointer', api);
    this.pointers.forEach(pointer => pointer.dispose());
    this.pointers.clear();
  }
}
registerComponentView(AxisPointerView);

registerPreprocessor((option: any) => {
  if (!option) return;
  if (!option.axisPointer || option.axisPointer.length === 0) option.axisPointer = {};
  const { link } = option.axisPointer;
  if (link && !isArray(link)) option.axisPointer.link = [link];
});
registerProcessor(PRIORITY.PROCESSOR.STATISTIC, (ecModel: any, api: any) => { ecModel.getComponent('axisPointer').coordSysAxesInfo = collect(ecModel, api); });
registerAction({ type: 'updateAxisPointer', event: 'updateAxisPointer', update: ':updateAxisPointer' }, moveAxisPointers);
