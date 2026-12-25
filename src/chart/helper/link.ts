// A line between two points, with a symbol at each end and a label along it. Used by mark lines,
// by the edges of graphs and by line series on maps.
import { isArray } from '../../util/util.ts';
import { round } from '../../util/number.ts';
import { Group, Path } from '../../render/element.ts';
import { BezierCurve, Line } from '../../render/shapes.ts';
import { createSymbol, symbolOffsetOf, symbolSizeOf } from '../../render/symbol.ts';
import { enableHover } from '../../core/states.ts';
import { labelModels, setLabel, type LabelModels } from '../../label/style.ts';
import { sharing } from './sharing.ts';

const isCurved = (shape: any) => !isNaN(shape.cpx1) && !isNaN(shape.cpy1);

/** Straight, or bent towards a control point. */
export class LinkPath extends Path {
  getDefaultStyle() { return { stroke: '#000', fill: null as string }; }
  getDefaultShape() { return { x1: 0, y1: 0, x2: 0, y2: 0, cpx1: NaN, cpy1: NaN, percent: 1 }; }
  buildPath(ctx: any, shape: any) { (isCurved(shape) ? BezierCurve : Line).prototype.buildPath.call(this, ctx, shape); }
  pointAt(t: number): number[] { return (isCurved(this.shape) ? BezierCurve : Line).prototype.pointAt.call(this, t); }
  /** Direction at `t`, of length 1. */
  tangentAt(t: number): number[] {
    const { shape: s } = this;
    if (isCurved(s)) return BezierCurve.prototype.tangentAt.call(this, t);
    const x = s.x2 - s.x1, y = s.y2 - s.y1, length = Math.hypot(x, y);
    return length ? [x / length, y / length] : [0, 0];
  }
}
LinkPath.prototype.type = 'ec-line';

export const linkShape = ([a, b, control]: number[][]) =>
  ({ x1: a[0], y1: a[1], x2: b[0], y2: b[1], cpx1: control ? control[0] : NaN, cpy1: control ? control[1] : NaN, percent: 1 });
export const linkVisible = (points: number[][]) => !!points && [points[0], points[1]].every(point => !isNaN(point[0]) && !isNaN(point[1]));

/** Undoes the scaling of the groups around an element, for parts that keep their size when zooming. */
export function inverseScale(el: any): number {
  let scale = 1;
  for (let parent = el.parent; parent; parent = parent.parent) if (parent.scaleX) scale /= parent.scaleX;
  return scale;
}

const TOP = new Set(['insideStartTop', 'insideMiddleTop', 'insideEndTop', 'middle']);
const BOTTOM = new Set(['insideStartBottom', 'insideMiddleBottom', 'insideEndBottom']);

export class Link extends Group {
  line: any;
  /** Symbols at the start and the end. */
  ends: any[] = [null, null];
  labelPosition: string;
  labelDistance: number[];
  private labelAlign: string;
  private labelVerticalAlign: string;

  takeOver = (old: any) => {
    const a = old.line?.shape, b = this.line.shape;
    if (!a || isNaN(a.cpx1) === isNaN(b.cpx1) || a.points || b.points) return;
    // A straight line is a curve whose control point is in the middle.
    for (const s of [a, b]) if (isNaN(s.cpx1)) { s.cpx1 = (s.x1 + s.x2) / 2; s.cpy1 = (s.y1 + s.y2) / 2; }
  };
  /** Remembers how the label was asked to be aligned, since its place decides that otherwise. */
  adoptLabel(model: any) {
    const label = this.getTextContent();
    if (!label) return;
    const distance = model.get('distance');
    this.labelPosition = model.get('position') || 'middle';
    this.labelDistance = isArray(distance) ? distance : [distance, distance];
    this.labelAlign = label.style.align;
    this.labelVerticalAlign = label.style.verticalAlign;
  }

  /** Symbols and label follow the line, also while it is drawn or moves. */
  beforeUpdate() {
    const { line, ends: [from, to] } = this, label = this.getTextContent();
    if ((!from && !to && (!label || label.ignore)) || (!this.__dirty && !line.__dirty)) return;
    const scale = inverseScale(this), percent = line.shape.percent ?? line.style.strokePercent ?? 1;
    const start = line.pointAt(0), end = line.pointAt(percent);
    this.ends.forEach((symbol, k) => {
      if (!symbol) return;
      const [x, y] = k ? end : start, along = symbol.turn == null && line.tangentAt(k);
      symbol.x = x;
      symbol.y = y;
      symbol.rotation = symbol.turn ?? (k ? -1 : 1) * Math.PI / 2 - Math.atan2(along[1], along[0]);
      symbol.scaleX = symbol.scaleY = scale * percent;
      symbol.markRedraw();
    });
    if (label && !label.ignore) this.placeLabel(label, line, start, end, percent / 2, scale);
  }
  private placeLabel(label: any, line: any, start: number[], end: number[], middle: number, scale: number) {
    const position = this.labelPosition, dx = this.labelDistance[0] * scale, dy = this.labelDistance[1] * scale;
    const tangent = line.tangentAt(middle), side = tangent[0] < 0 ? -1 : 1;
    let align: string, verticalAlign: string, x = 0, y = 0, originX = 0, originY = 0;
    if (position === 'start' || position === 'end') {
      const length = Math.hypot(end[0] - start[0], end[1] - start[1]) || 1, sign = position === 'end' ? 1 : -1;
      // The direction pointing away from the line.
      const out = [(end[0] - start[0]) / length * sign, (end[1] - start[1]) / length * sign], at = position === 'end' ? end : start;
      x = at[0] + out[0] * dx;
      y = at[1] + out[1] * dy;
      align = out[0] > 0.8 ? 'left' : out[0] < -0.8 ? 'right' : 'center';
      verticalAlign = out[1] > 0.8 ? 'top' : out[1] < -0.8 ? 'bottom' : 'middle';
    } else {
      label.rotation = (end[0] < start[0] ? Math.PI : 0) - Math.atan2(tangent[1], tangent[0]);
      const lift = TOP.has(position) ? -dy : BOTTOM.has(position) ? dy : 0;
      verticalAlign = TOP.has(position) ? 'bottom' : BOTTOM.has(position) ? 'top' : 'middle';
      if (position.startsWith('insideStart')) {
        x = start[0] + dx * side;
        y = start[1] + lift;
        align = tangent[0] < 0 ? 'right' : 'left';
        originX = -dx * side;
      } else if (position.startsWith('insideEnd')) {
        x = end[0] - dx * side;
        y = end[1] + lift;
        align = tangent[0] >= 0 ? 'right' : 'left';
        originX = dx * side;
      } else {
        const at = line.pointAt(middle);
        x = at[0];
        y = at[1] + lift;
        align = 'center';
      }
      originY = -lift;
    }
    label.x = x;
    label.y = y;
    label.originX = originX;
    label.originY = originY;
    label.scaleX = label.scaleY = scale;
    label.setStyle({ align: this.labelAlign || align, verticalAlign: this.labelVerticalAlign || verticalAlign });
  }
}
Link.prototype.placesLabel = true;

export interface LinkScope {
  labels: LabelModels; focus: any; blurScope: string; disabled: boolean;
  styles: () => Record<'emphasis' | 'blur' | 'select', any>;
}
/** What the links of a series, or one of them, have in common. */
export function linkScope(model: any): LinkScope {
  const emphasis = model.getModel('emphasis');
  let styles: any;
  return {
    labels: labelModels(model), focus: emphasis.get('focus'), blurScope: emphasis.get('blurScope'), disabled: emphasis.get('disabled'),
    styles: () => styles ||= {
      emphasis: emphasis.getModel('lineStyle').getLineStyle(),
      blur: model.getModel(['blur', 'lineStyle']).getLineStyle(),
      select: model.getModel(['select', 'lineStyle']).getLineStyle(),
    },
  };
}

export const linkScopes = (data: any) => sharing(data, ['label', 'emphasis', 'blur', 'select'], linkScope);

const ENDS = ['fromSymbol', 'toSymbol'];
/** Whether any link has a symbol at one of its ends. */
export const hasEnds = (data: any): boolean => ENDS.some(end => [data.getVisual(end), ...data.ownVisuals().map((own: any) => own?.[end])].some(type => type && type !== 'none'));
function endSymbol(data: any, i: number, name: string, color: any, opacity: number, scope: LinkScope) {
  const type = data.getItemVisual(i, name);
  if (!type || type === 'none') return null;
  const size = symbolSizeOf(data.getItemVisual(i, name + 'Size')), offset = symbolOffsetOf(data.getItemVisual(i, name + 'Offset') || 0, size);
  const el = createSymbol(type, -size[0] / 2 + offset[0], -size[1] / 2 + offset[1], size[0], size[1], null, data.getItemVisual(i, name + 'KeepAspect'));
  const rotate = data.getItemVisual(i, name + 'Rotate');
  el.turn = rotate == null || isNaN(rotate) ? null : +rotate * Math.PI / 180 || 0;
  el.name = el.key = name;
  el.leave = null;
  // Its place comes from the line.
  el.takeOver = () => {};
  el.setColor(color);
  el.style.opacity = opacity;
  el.buildStates = () => {
    const styles: any = scope.styles();
    for (const state of Object.keys(styles)) {
      const { stroke, opacity: faded } = styles[state], style: any = el.ensureState(state).style = {};
      if (stroke != null) style[el.isHollow ? 'stroke' : 'fill'] = stroke;
      if (faded != null) style.opacity = faded;
    }
  };
  return el;
}

/** Dresses link `i`, whose points are its layout: from, to and possibly a control point. */
export function buildLink(data: any, i: number, scope: LinkScope): Link {
  const host = data.hostModel, link = new Link(), style = data.getItemVisual(i, 'style') || {}, color = style.stroke;
  const line: any = link.line = new LinkPath({ shape: linkShape(data.getItemLayout(i)) });
  line.name = line.key = 'line';
  line.subPixelOptimize = true;
  line.z2 = data.getItemVisual(i, 'z2') || 0;
  line.useStyle(style);
  line.style.fill = null;
  line.style.strokeNoScale = true;
  line.buildStates = () => {
    const styles = scope.styles();
    line.states.emphasis = { style: { ...styles.emphasis } };
    line.states.blur = { style: { ...styles.blur } };
    line.states.select = { style: { ...styles.select } };
  };
  line.enter = { shape: { percent: 0 } };
  link.add(line);
  link.ends = ENDS.map(name => endSymbol(data, i, name, color, style.opacity, scope));
  for (const symbol of link.ends) if (symbol) link.add(symbol);

  setLabel(link, scope.labels, {
    labelDataIndex: i, dataType: data.dataType, labelFetcher: host, inheritColor: color || '#000', defaultOpacity: style.opacity,
    defaultText: () => {
      const value = host.getRawValue(i, data.dataType);
      return (value == null ? data.getName(i) : isFinite(value) ? round(value, 10) : value) + '';
    },
  });
  link.adoptLabel(scope.labels.normal);
  link.setTextConfig({ position: null, local: true, inside: false });
  enableHover(link, scope.focus, scope.blurScope, scope.disabled);
  link.leave = null;
  return link;
}
