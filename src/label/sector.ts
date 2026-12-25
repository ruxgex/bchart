// Label positions relative to sectors and rounded bars on polar axes.
import { isArray, isNumber } from '../util/util.ts';
import { parsePercent } from '../util/number.ts';
import { calculateTextPosition } from '../render/element.ts';

/** A `calculateTextPosition` that also knows arcs and angles, such as `insideEndAngle`. */
export function sectorTextPosition(rename: (position: any) => any, roundCap = false) {
  return function (this: any, out: any, config: any, rect: any) {
    const { position } = config;
    if (!position || isArray(position)) return calculateTextPosition(out, config, rect);
    const distance = config.distance ?? 5, { cx, cy, r, r0, startAngle, endAngle } = this.shape;
    const middle = (startAngle + endAngle) / 2, half = (r + r0) / 2, extra = roundCap ? Math.abs(r - r0) / 2 : 0;
    const onArc = (radius: number, verticalAlign: string) => ({ x: cx + radius * Math.cos(middle), y: cy + radius * Math.sin(middle), align: 'center', verticalAlign });
    const onSide = (angle: number, away: number, end: boolean, align: string) => ({
      x: cx + half * Math.cos(angle) + away * Math.sin(angle) * (end ? -1 : 1), y: cy + half * Math.sin(angle) + away * Math.cos(angle) * (end ? 1 : -1), align, verticalAlign: 'middle',
    });
    let found: any;
    switch (rename(position)) {
      case 'startArc': found = onArc(r0 - distance, 'top'); break;
      case 'insideStartArc': found = onArc(r0 + distance, 'bottom'); break;
      case 'startAngle': found = onSide(startAngle, distance + extra, false, 'right'); break;
      case 'insideStartAngle': found = onSide(startAngle, -distance + extra, false, 'left'); break;
      case 'middle': found = onArc(half, 'middle'); break;
      case 'endArc': found = onArc(r + distance, 'bottom'); break;
      case 'insideEndArc': found = onArc(r - distance, 'top'); break;
      case 'endAngle': found = onSide(endAngle, distance + extra, true, 'left'); break;
      case 'insideEndAngle': found = onSide(endAngle, -distance + extra, true, 'right'); break;
      default: return calculateTextPosition(out, config, rect);
    }
    return Object.assign(out || {}, found);
  };
}
/** Turns the label of a sector so that it reads along the arc, unless `rotate` is a number. */
export function sectorTextRotation(position: any, rename: (position: any) => any, shape: any, rotate: any): number {
  if (isNumber(rotate)) return rotate;
  if (isArray(position)) return 0;
  const [start, end] = shape.clockwise ? [shape.startAngle, shape.endAngle] : [shape.endAngle, shape.startAngle], name = rename(position);
  const anchor = /^(startArc|insideStartArc|middle|insideEndArc|endArc)$/.test(name) ? (start + end) / 2
    : name === 'startAngle' || name === 'insideStartAngle' ? start : name === 'endAngle' || name === 'insideEndAngle' ? end : null;
  if (anchor == null) return 0;
  const angle = Math.PI * 1.5 - anchor;
  return name === 'middle' && angle > Math.PI / 2 && angle < Math.PI * 1.5 ? angle - Math.PI : angle;
}
/** `borderRadius` of a sector in pixels; percentages are of its thickness. */
export function sectorRadius(model: any, shape: { r: number; r0: number }): number[] | number {
  const option = model.get('borderRadius');
  if (option == null) return null;
  // ECharts measures against the outer radius, not the thickness.
  const size = Math.abs(shape.r || 0);
  return (isArray(option) ? option : [option, option, option, option]).map((value: any) => parsePercent(value, size));
}
