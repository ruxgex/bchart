// The slider: a strip next to the axis, with a handle at each end of the window and the data behind it.
import { clearThrottle, createOrUpdateThrottle, isFunction, isString } from '../../util/util.ts';
import { linearMap, parsePercent, round } from '../../util/number.ts';
import { getLayoutParams, getLayoutRect, layoutReference } from '../../util/layout.ts';
import { registerModel } from '../../model/component.ts';
import { COLORS } from '../../model/theme.ts';
import { registerComponentView } from '../../core/registry.ts';
import { ComponentView } from '../../core/view.ts';
import { enableHover } from '../../core/states.ts';
import { isOrdinal } from '../../coord/axis.ts';
import { vector } from '../../render/geom.ts';
import { Group } from '../../render/element.ts';
import { stopEvent } from '../../render/handler.ts';
import { Polygon, Polyline, Rect } from '../../render/shapes.ts';
import { createSymbol, isBuiltinSymbol } from '../../render/symbol.ts';
import { Text } from '../../render/text.ts';
import { textStyle } from '../../label/style.ts';
import { alignTarget, DataZoomModel, moveRange } from './model.ts';

const THICKNESS = 30, MOVE_HANDLE = 7, LABEL_GAP = 5;
const FULL = [0, 100];
const WITH_SHADOW = ['line', 'bar', 'candlestick', 'scatter'];
const OTHER_DIM: Record<string, string> = { x: 'y', y: 'x', radius: 'angle', angle: 'radius' };
const sorted = (pair: number[]) => pair[0] > pair[1] ? [pair[1], pair[0]] : pair.slice();

class SliderZoomModel extends DataZoomModel {
  static type = 'dataZoom.slider';
  static layoutMode = 'box';
}

interface Shadow { axis: any; series: any; dim: string; other: string; inverse: boolean }
interface Outline { data: any; source: any; dim: string; size: number[]; area: number[][]; line: number[][] }
interface Parts {
  /** Drawn along x from 0 to the length of the slider, then turned into place. */
  bar: any; handles: any[]; labels: any[]; filler: any; segments: any[]; brush?: any;
  moveHandle?: any; moveIcon?: any; moveZone?: any;
}

class SliderZoomView extends ComponentView {
  static type = 'dataZoom.slider';
  private model: SliderZoomModel;
  private api: any;
  private parts: Parts;
  /** Length and thickness. */
  private size: number[];
  private handleSize: number[];
  private vertical = false;
  private sign = 1;
  /** The window in percent, and the positions of the handles for it. */
  private range: number[];
  private ends: number[];
  private outline: Outline;
  private dragging = false;
  private over = false;
  private brushFrom: { x: number; y: number; time: number };

  init(_ecModel: any, api: any) {
    this.api = api;
    this.brushMove = this.brushMove.bind(this);
    this.brushEnd = this.brushEnd.bind(this);
    api.getZr().on('mousemove', this.brushMove);
    api.getZr().on('mouseup', this.brushEnd);
  }
  dispose() {
    clearThrottle(this, 'announce');
    this.api.getZr().off('mousemove', this.brushMove);
    this.api.getZr().off('mouseup', this.brushEnd);
  }
  render(model: any, _ecModel: any, api: any, payload: any) {
    this.model = model;
    this.vertical = model.getOrient() === 'vertical';
    createOrUpdateThrottle(this, 'announce', model.get('throttle'), 'fixRate');
    if (model.get('show') === false || model.noTarget() || !model.findRepresentativeAxisProxy()) {
      this.parts = null;
      this.group.removeAll();
      return;
    }
    if (!this.parts || payload?.type !== 'dataZoom' || payload.from !== this.uid) this.build(api);
    this.refresh();
  }

  private build(api: any) {
    const { model } = this, { x, y } = this.locate(api);
    this.brushFrom = null;
    this.range = model.getPercentRange();
    this.ends = this.range.map(percent => linearMap(percent, FULL, [0, this.size[0]], true));
    const shadow = this.shadow(), bar = new Group();
    this.parts = { bar, handles: [], labels: [], filler: null, segments: [] };
    this.drawPanel(bar);
    this.drawHandles(bar);
    if (shadow) this.drawShadow(bar, shadow);
    this.sign = model.getFirstTargetAxisModel()?.get('inverse') ? -1 : 1;
    const up = shadow?.inverse ? -1 : 1;
    bar.attr({ scaleX: this.sign, scaleY: this.vertical ? up : -up, rotation: this.vertical ? Math.PI / 2 : 0 });
    this.paint([bar, ...this.parts.labels], null);
    const { group } = this, rect = group.getBoundingRect([bar]);
    group.x = x - (rect.x || 0);
    group.y = y - (rect.y || 0);
    group.markRedraw();
  }
  /** By default the slider lies below the coordinate system, or to its right. */
  private locate(api: any) {
    const { model, vertical } = this, container = layoutReference(model, api).rect, params = getLayoutParams(model.option);
    const system = model.systems()[0]?.model.coordinateSystem, width = api.getWidth(), height = api.getHeight();
    const rect = system?.getRect?.() || { x: width * 0.2, y: height * 0.2, width: width * 0.6, height: height * 0.6 }, gap = model.get('defaultLocationEdgeGap', true) || 0;
    const usual: any = vertical ? { right: gap, top: rect.y, width: THICKNESS, height: rect.height } : {
      right: container.width - rect.x - rect.width, top: container.height - THICKNESS - gap - (model.get('brushSelect') ? MOVE_HANDLE : 0), width: rect.width, height: THICKNESS,
    };
    for (const name in usual) if (params[name] === 'ph') params[name] = usual[name];
    const place = getLayoutRect(params, container);
    this.size = vertical ? [place.height, place.width] : [place.width, place.height];
    return place;
  }

  private drawPanel(bar: any) {
    const { model } = this, [width, height] = this.size, shape = { x: 0, y: 0, width, height }, brush = model.get('brushSelect');
    bar.add(new Rect({ silent: true, shape, style: { fill: model.get('backgroundColor') }, z2: -40 }));
    const panel: any = new Rect({ shape, style: { fill: 'transparent' }, z2: 0, onclick: (e: any) => this.jump(e) });
    if (brush) {
      panel.cursor = 'crosshair';
      panel.on('mousedown', (e: any) => { this.brushFrom = { x: e.offsetX, y: e.offsetY, time: Date.now() }; });
    }
    bar.add(panel);
  }
  private drawHandles(bar: any) {
    const { model, parts, size } = this, brush = model.get('brushSelect'), [width, height] = size;
    parts.filler = new Rect({ silent: brush, style: { fill: model.get('fillerColor') } });
    bar.add(parts.filler);
    bar.add(new Rect({
      silent: true, subPixelOptimize: true, shape: { x: 0, y: 0, width, height, r: model.get('borderRadius') || 0 },
      style: { stroke: model.get('dataBackgroundColor') || model.get('borderColor'), lineWidth: 1, fill: COLORS.transparent },
    }));

    const hover = { onmouseover: () => this.hover(true), onmouseout: () => this.hover(false) };
    let icon = model.get('handleIcon');
    if (!isBuiltinSymbol(icon) && !/(path|image):\/\//.test(icon)) icon = 'path://' + icon;
    const textModel = model.getModel('textStyle'), shown = model.get(['handleLabel', 'show']);
    for (const i of [0, 1] as const) {
      const handle = createSymbol(icon, -1, 0, 2, 2, null, true);
      handle.attr({
        ...hover, cursor: this.vertical ? 'ns-resize' : 'ew-resize', draggable: true, z2: 5,
        drift: (dx: number, dy: number, e: any) => this.drag(i, dx, dy, e), ondragend: () => this.release(),
      });
      const rect = handle.getBoundingRect().clone(), size = parsePercent(model.get('handleSize'), height);
      this.handleSize = [rect.width / rect.height * size, size];
      // The thin handles can be caught from a little further away.
      rect.expand(0.5);
      handle.contain = handle.rectContain = (x: number, y: number) => { const at = handle.transformCoordToLocal(x, y); return rect.contain(at[0], at[1]); };
      handle.setStyle(model.getModel('handleStyle').getItemStyle());
      handle.style.strokeNoScale = true;
      handle.rectHover = true;
      handle.ensureState('emphasis').style = model.getModel(['emphasis', 'handleStyle']).getItemStyle();
      enableHover(handle);
      const color = model.get('handleColor');
      if (color != null) handle.style.fill = color;
      bar.add(parts.handles[i] = handle);
      parts.labels[i] = new Text({
        silent: true, invisible: !shown, z2: 10,
        style: textStyle(textModel, {}, { x: 0, y: 0, text: '', verticalAlign: 'middle', align: 'center', fill: textModel.getTextColor(), font: textModel.getFont() }),
      });
    }

    let grip = parts.filler;
    if (brush) {
      const thick = parsePercent(model.get('moveHandleSize'), height), iconSize = thick * 0.8, reach = Math.min(height / 2, Math.max(thick, 10));
      const handle = parts.moveHandle = new Rect({ style: model.getModel('moveHandleStyle').getItemStyle(), silent: true, shape: { r: [0, 0, 2, 2], y: height - 0.5, height: thick } });
      const mark = parts.moveIcon = createSymbol(model.get('moveHandleIcon'), -iconSize / 2, -iconSize / 2, iconSize, iconSize, COLORS.neutral00, true);
      mark.silent = true;
      mark.y = height + thick / 2 - 0.5;
      handle.ensureState('emphasis').style = model.getModel(['emphasis', 'moveHandleStyle']).getItemStyle();
      grip = parts.moveZone = new Rect({ invisible: true, shape: { y: height - reach, height: thick + reach } });
      grip.on('mouseover', () => this.api.enterEmphasis(handle));
      grip.on('mouseout', () => this.api.leaveEmphasis(handle));
      bar.add(handle);
      bar.add(mark);
      bar.add(grip);
    }
    grip.attr({
      ...hover, draggable: true, cursor: 'grab',
      drift: (dx: number, dy: number, e: any) => { this.api.getZr().setCursorStyle('grabbing'); this.drag('all', dx, dy, e); },
      ondragstart: (e: any) => { e.target.attr('cursor', 'grabbing'); this.showLabels(true); },
      ondragend: (e: any) => { e.target.attr('cursor', 'grab'); this.release(); },
    });
  }

  // ---- the data behind the handles

  private shadow(): Shadow {
    const { model } = this, wanted = model.get('showDataShadow');
    let found: Shadow;
    if (wanted === false) return found;
    model.eachTargetAxis((dim, index) => {
      for (const series of model.getAxisProxy(dim, index)?.getTargetSeriesModels() || []) {
        if (found || (wanted !== true && !WITH_SHADOW.includes(series.get('type')))) continue;
        const { axis } = model.ecModel.getComponent(dim + 'Axis', index), data = series.getData(), system = series.coordinateSystem;
        const special = series.getShadowDim?.();
        found = {
          axis, series, dim: data.mapDimension(dim), other: special && data.getDimensionInfo(special) ? special : OTHER_DIM[dim] && data.mapDimension(OTHER_DIM[dim]),
          inverse: !!OTHER_DIM[dim] && !!system.getOtherAxis?.(axis)?.inverse,
        };
      }
    });
    return found;
  }
  private outlineOf({ axis, series, dim, other }: Shadow): Outline {
    const data = series.getRawData(), source = data.getSource(), [width, height] = this.size, last = this.outline;
    // The source is another one when rows have been added.
    if (last && last.data === data && last.source === source && last.dim === other && last.size[0] === width && last.size[1] === height) return last;
    const area = [[width, 0], [0, 0]], line: number[][] = [], count = data.count(), time = axis.type === 'time';
    const [from, to] = data.getDataExtent(dim), [lo, hi] = data.getDataExtent(other), margin = (hi - lo) * 0.3, range = [lo - margin, hi + margin];
    const step = width / Math.max(1, count - 1), stride = Math.max(1, Math.round(count / width)), both = (point: number[]) => { area.push(point); line.push(point); };
    let gap: boolean;
    for (let i = 0; i < count; i += stride) {
      const at = time ? (data.get(dim, i) - from) * width / (to - from) : i * step, value = data.get(other, i), empty = value == null || isNaN(value);
      if (empty && !gap && i) both([line[line.length - 1][0], 0]);
      else if (!empty && gap) both([at, 0]);
      if (!empty) both([at, linearMap(value, range, [0, height], true)]);
      gap = empty;
    }
    return this.outline = { data, source, dim: other, size: [width, height], area, line };
  }
  /** Three copies, so that the part inside the window can look different. */
  private drawShadow(bar: any, shadow: Shadow) {
    if (shadow.other == null) return;
    const { area, line } = this.outlineOf(shadow);
    for (const name of ['dataBackground', 'selectedDataBackground', 'dataBackground']) {
      const style = this.model.getModel(name), group: any = new Group(), common = { segmentIgnoreThreshold: 1, silent: true };
      group.add(new Polygon({ ...common, shape: { points: area }, style: style.getModel('areaStyle').getAreaStyle(), z2: -20 }));
      group.add(new Polyline({ ...common, shape: { points: line }, style: style.getModel('lineStyle').getLineStyle(), z2: -19 }));
      this.parts.segments.push(group);
      bar.add(group);
    }
  }

  // ---- showing the current window

  /** `preview`: the window has not been applied, so labels show what it would be. */
  private refresh(preview = false) {
    const { parts, ends, size: [width, height] } = this, [from, to] = sorted(ends), size = this.handleSize[1], shape = { x: from, width: to - from };
    parts.handles.forEach((handle, i) => handle.attr({ scaleX: size / 2, scaleY: size / 2, x: ends[i] + (i ? -1 : 1), y: height / 2 - size / 2 }));
    parts.filler.setShape({ ...shape, y: 0, height });
    if (parts.moveHandle) {
      parts.moveHandle.setShape(shape);
      parts.moveZone.setShape(shape);
      parts.moveIcon.attr('x', (from + to) / 2);
    }
    const cuts = [0, from, to, width];
    parts.segments.forEach((group, i) => {
      const clip = { x: cuts[i], y: 0, width: cuts[i + 1] - cuts[i], height }, path = group.getClipPath();
      if (path) path.setShape(clip);
      else group.setClipPath(new Rect({ shape: clip }));
    });
    this.refreshLabels(preview);
  }
  private refreshLabels(preview: boolean) {
    const { model, vertical, sign, parts, range } = this, proxy = model.findRepresentativeAxisProxy(), ends = sorted(this.ends), texts = ['', ''];
    if (model.get('showDetail') && proxy) {
      let window = proxy.getWindow();
      if (preview) {
        const target = alignTarget(model, proxy), given = { start: range[0], end: range[1] }, aligned = target?.calculateDataWindow(given).percentInverted;
        window = proxy.calculateDataWindow(aligned ? { start: aligned[0], end: aligned[1] } : given);
      }
      const { scale } = proxy.getAxisModel().axis, formatter = model.get('labelFormatter'), wanted = model.get('labelPrecision');
      const precision = wanted == null || wanted === 'auto' ? window.valuePrecision : wanted;
      window.value.forEach((value, i) => {
        const text = value == null || isNaN(value) ? '' : isOrdinal(scale) || scale.type === 'time' ? scale.getLabel({ value: Math.round(value) })
          : isFinite(precision) ? round(value, precision, true) : value + '';
        texts[i] = isFunction(formatter) ? formatter(value, text) : isString(formatter) ? formatter.replace('{value}', text) : text;
      });
    }
    const transform = parts.bar.getLocalTransform(), offset = this.handleSize[0] / 2 + LABEL_GAP;
    parts.labels.forEach((label, i) => {
      const [x, y] = vector.applyTransform([], [ends[i] + (i ? offset : -offset), this.size[1] / 2], transform), before = (i ? -1 : 1) * sign > 0;
      label.setStyle({ x, y, text: texts[i], ...(vertical ? { align: 'center', verticalAlign: before ? 'top' : 'bottom' } : { align: before ? 'right' : 'left', verticalAlign: 'middle' }) });
    });
  }
  private hover(over: boolean) {
    this.over = over;
    this.showLabels(over);
  }
  private showLabels(active: boolean) {
    const { model, parts } = this, show = !!model.get(active || this.dragging ? ['emphasis', 'handleLabel', 'show'] : ['handleLabel', 'show']);
    for (const label of parts.labels) label.attr('invisible', !show);
    if (parts.moveHandle) (show ? this.api.enterEmphasis : this.api.leaveEmphasis)(parts.moveHandle, 1);
  }

  // ---- changing it

  /** Moves handles by a distance along the slider, and tells whether that changed the window. */
  private shift(which: 'all' | 0 | 1, delta: number): boolean {
    const extent = [0, this.size[0]], { minSpan, maxSpan } = this.model.findRepresentativeAxisProxy().getMinMaxSpan();
    const pixels = (span: number) => span == null ? null : linearMap(span, FULL, extent, true), [start, end] = this.range;
    moveRange(delta, this.ends, extent, which, pixels(minSpan), pixels(maxSpan));
    this.range = sorted(this.ends.map(at => linearMap(at, extent, FULL, true)));
    return this.range[0] !== start || this.range[1] !== end;
  }
  private drag(which: 'all' | 0 | 1, dx: number, dy: number, e: any) {
    const { model, sign } = this, realtime = model.get('realtime');
    this.dragging = true;
    stopEvent(e.event);
    const changed = this.shift(model.get('zoomLock') ? 'all' : which, (this.vertical ? -dy : dx) * sign);
    this.refresh(!realtime);
    if (changed && realtime) this.announce(true);
  }
  private release() {
    this.dragging = false;
    if (!this.over) this.showLabels(false);
    if (!this.model.get('realtime')) this.announce(false);
  }
  /** A click centres the window at the pointer. */
  private jump(e: any) {
    const { size, ends, parts } = this, [x, y] = parts.bar.transformCoordToLocal(e.offsetX, e.offsetY);
    if (x < 0 || x > size[0] || y < 0 || y > size[1]) return;
    const changed = this.shift('all', x - (ends[0] + ends[1]) / 2);
    this.refresh();
    if (changed) this.announce(false);
  }
  private brushMove(e: any) {
    const { brushFrom: from, parts, size } = this;
    if (!from || !parts) return;
    stopEvent(e.event);
    if (!parts.brush) {
      parts.brush = new Rect({ silent: true, style: this.model.getModel('brushStyle').getItemStyle() });
      parts.bar.add(parts.brush);
    }
    const start = parts.bar.transformCoordToLocal(from.x, from.y)[0], end = Math.max(Math.min(size[0], parts.bar.transformCoordToLocal(e.offsetX, e.offsetY)[0]), 0);
    parts.brush.attr('ignore', false);
    parts.brush.setShape({ x: start, y: 0, width: end - start, height: size[1] });
  }
  private brushEnd() {
    const { brushFrom: from, parts } = this, brush = parts?.brush;
    this.brushFrom = null;
    if (!from || !brush || brush.ignore) return;
    brush.attr('ignore', true);
    const { x, width } = brush.shape;
    if (Date.now() - from.time < 200 && Math.abs(width) < 5) return;
    this.ends = [x, x + width];
    this.shift(0, 0);
    this.refresh();
    this.announce(false);
  }
  announce(live: boolean) {
    const [start, end] = this.range;
    if (this.api.isDisposed()) return;
    this.api.dispatchAction({
      type: 'dataZoom', from: this.uid, dataZoomId: this.model.id, animation: live ? { easing: 'cubicOut', duration: 100, delay: 0 } : null, start, end,
    });
  }
}
registerModel(SliderZoomModel);
registerComponentView(SliderZoomView);
