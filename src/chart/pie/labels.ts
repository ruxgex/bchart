// Places the labels of a pie in two columns beside it, or inside the slices, with lines to them.
import { isNumber } from '../../util/util.ts';
import { parsePercent } from '../../util/number.ts';
import { Point } from '../../render/geom.ts';
import { measureLabel, spreadLabels, type LabelItem } from '../../label/layout.ts';
import { limitSurfaceAngle, limitTurnAngle } from '../../label/line.ts';
import { STATES } from '../../label/style.ts';

interface Item extends LabelItem {
  position: string;
  model: any;
  centered: boolean;
  /** Corners of the line: on the slice, where it bends, and at the label. */
  points: number[][];
  align: string;
  alignTo: string;
  distance: number;
  edge: number;
  bleed: number;
  length: number;
  length2: number;
  normal: { x: number; y: number };
  /** Set by the option `label.width`; such labels keep their width. */
  fixed: boolean;
  wide: number;
  target?: number;
}
type Pie = { cx: number; cy: number; r: number };
type Box = { x: number; y: number; width: number; height: number };

const MARGINS = { marginDefault: [1, 0, 1, 0], minMarginForce: [null, 0, null, 0] as number[] };
const outside = (position: any) => position === 'outside' || position === 'outer';
const sidePadding = (style: any) => style.padding ? style.padding[1] + style.padding[3] : 0;

/** Makes a label narrower when there is not enough room; `again` also lets it grow back. */
function fit(item: Item, room: number, again = false) {
  if (item.fixed) return;
  const { label } = item, { style } = label, box = style.backgroundColor, padding = sidePadding(style);
  const width = item.rect.width + (box ? 0 : padding);
  if (room >= width && !again) return;
  if (style.overflow?.includes('break')) {
    label.setStyle({ backgroundColor: null, width: room - padding });
    label.setStyle('width', Math.ceil(label.getBoundingRect().width));
    label.setStyle('backgroundColor', box);
  }
  else label.setStyle('width', room < width ? room - padding : room - padding > item.wide ? null : room - padding);
  measureLabel(item);
}

function arrangeSide(items: Item[], { cx, cy, r }: Pie, dir: number, view: Box, farthest: number) {
  if (items.length < 2) return;
  for (const item of items) {
    if (item.position !== 'outer' || item.alignTo !== 'labelLine') continue;
    item.points[1][0] += item.label.x - farthest;
    item.label.x = farthest;
  }
  if (!spreadLabels(items, 'y', view.y, view.y + view.height)) return;
  // Labels moved up or down follow an ellipse around the pie.
  for (const below of [false, true]) {
    const half = items.filter(item => item.alignTo === 'none' && item.label.y > cy === below);
    let height = 0, b: number;
    for (const { label, length, length2 } of half) {
      const dy = Math.abs(label.y - cy);
      if (dy < height) continue;
      const dx = label.x - cx - length2 * dir, a = r + length;
      b = Math.abs(dx) < a ? Math.sqrt(dy * dy / (1 - dx * dx / a / a)) : a;
      height = dy;
    }
    for (const item of half) {
      const dy = Math.abs(item.label.y - cy), a = r + item.length;
      const x = cx + (Math.sqrt(Math.abs((1 - dy * dy / (b * b)) * a * a)) + item.length2) * dir;
      fit(item, item.target - (x - item.label.x) * dir, true);
      item.label.x = x;
    }
  }
}

function avoidOverlap(items: Item[], pie: Pie, view: Box) {
  const { cx } = pie, right = view.x + view.width;
  const left = items.filter(item => !item.centered && item.label.x < cx), rest = items.filter(item => !item.centered && item.label.x >= cx);
  const leftmost = Math.min(Number.MAX_VALUE, ...left.map(item => item.label.x)), rightmost = Math.max(-Number.MAX_VALUE, ...rest.map(item => item.label.x));
  for (const item of items) {
    if (item.centered || !item.points || item.fixed) continue;
    const { label: { x }, points, bleed } = item, end = points[2][0];
    if (item.alignTo === 'edge') item.target = (x < cx ? end - view.x : right - end) - item.distance - item.edge;
    else {
      const from = item.alignTo === 'labelLine' ? x < cx ? leftmost : rightmost : x;
      item.target = (x < cx ? from - view.x : right - from) - bleed;
    }
    fit(item, item.target);
  }
  arrangeSide(rest, pie, 1, view, rightmost);
  arrangeSide(left, pie, -1, view, leftmost);
  for (const { label, points, centered, alignTo, rect, edge, distance } of items) {
    if (centered || !points) continue;
    const { style } = label, isLeft = label.x < cx, bend = points[1][0] - points[2][0];
    if (alignTo === 'edge') {
      const width = rect.width + (style.backgroundColor ? 0 : sidePadding(style));
      points[2][0] = isLeft ? view.x + edge + width + distance : right - edge - width - distance;
    }
    else {
      points[2][0] = label.x + (isLeft ? distance : -distance);
      points[1][0] = points[2][0] + bend;
    }
    points[1][1] = points[2][1] = label.y;
  }
}

function rotationOf(rotate: any, position: any, angle: number, nx: number, ny: number): number {
  if (isNumber(rotate)) return rotate * Math.PI / 180;
  if (position === 'center') return 0;
  if (rotate === 'radial' || rotate === true) return nx < 0 ? Math.PI - angle : -angle;
  if (rotate !== 'tangential' && !(rotate === 'tangential-noflip' && !outside(position))) return 0;
  let turn = Math.atan2(nx, ny);
  if (turn < 0) turn += Math.PI * 2;
  return (ny > 0 && rotate !== 'tangential-noflip' ? turn + Math.PI : turn) - Math.PI;
}

/** Whether the label shows normally or in some state. */
function everShown(label: any) {
  if (!label.ignore) return true;
  label.prepareStates();
  return STATES.some(name => label.states[name]?.ignore === false);
}
function hideAlways(el: any) {
  if (!el) return;
  el.ignore = true;
  el.prepareStates();
  for (const name of STATES) if (el.states[name]) el.states[name].ignore = true;
}

export function layoutPieLabels(series: any) {
  const data = series.getData(), view: Box = data.getLayout('viewRect'), r: number = data.getLayout('r');
  const least = (series.get('minShowLabelAngle') || 0) * Math.PI / 180, items: Item[] = [];
  let turned = false, pie: Pie;
  for (let i = 0; i < data.count(); i++) {
    const sector = data.getItemGraphicEl(i);
    if (!sector) continue;
    const shape = data.getItemLayout(i), { cx, cy } = shape, label = sector.getTextContent(), line = sector.getTextGuideLine();
    if (!label) continue;
    const item = data.getItemModel(i), model = item.getModel('label'), lineModel = item.getModel('labelLine');
    if (Math.abs(shape.endAngle - shape.startAngle) < least) {
      hideAlways(label);
      hideAlways(line);
      continue;
    }
    if (!everShown(label)) continue;
    pie = { cx, cy, r };
    const position = model.get('position') || item.get(['emphasis', 'label', 'position']), inside = position === 'inside' || position === 'inner';
    const distance = model.get('distanceToLabelLine'), alignTo = model.get('alignTo'), edge = parsePercent(model.get('edgeDistance'), view.width);
    const length = parsePercent(lineModel.get('length'), view.width), length2 = parsePercent(lineModel.get('length2'), view.width);
    const angle = (shape.startAngle + shape.endAngle) / 2, nx = Math.cos(angle), ny = Math.sin(angle), side = nx < 0 ? -1 : 1;
    let x = cx, y = cy, align = 'center', points: number[][];
    if (position !== 'center') {
      const from = inside ? (shape.r + shape.r0) / 2 : shape.r, x1 = cx + from * nx, y1 = cy + from * ny;
      x = x1 + nx * 3;
      y = y1 + ny * 3;
      if (!inside) {
        const out = length + r - shape.r, x2 = x1 + nx * out, y2 = y1 + ny * out, x3 = x2 + side * length2;
        points = [[x1, y1], [x2, y2], [x3, y2]];
        x = alignTo === 'edge' ? nx < 0 ? view.x + edge : view.x + view.width - edge : x3 + side * distance;
        y = y2;
        align = (alignTo === 'edge') === nx > 0 ? 'right' : 'left';
      }
    }
    label.x = x;
    label.y = y;
    label.rotation = rotationOf(model.get('rotate'), position, angle, nx, ny);
    turned = !!label.rotation;
    label.setStyle('verticalAlign', 'middle');
    sector.setTextConfig({ inside });
    if (inside) {
      label.setStyle('align', align);
      continue;
    }
    const entry: Item = {
      ...MARGINS, label, line, model: lineModel, position, centered: position === 'center', points, align, alignTo, distance, edge, length, length2,
      bleed: model.get('bleedMargin') ?? (Math.min(view.width, view.height) > 200 ? 10 : 2), normal: { x: nx, y: ny }, fixed: label.style.width != null, wide: 0,
    };
    entry.wide = measureLabel(entry).rect.width;
    items.push(entry);
  }
  if (items.length && !turned && series.get('avoidLabelOverlap')) avoidOverlap(items, pie, view);
  for (const { label, line, points, align, model, normal } of items) {
    const lost = isNaN(label.x) || isNaN(label.y);
    label.setStyle('align', align);
    if (lost) hideAlways(label);
    if (!line) continue;
    if (lost || !points) { hideAlways(line); continue; }
    limitTurnAngle(points, model.get('minTurnAngle'));
    limitSurfaceAngle(points, normal, model.get('maxSurfaceAngle'));
    line.setShape({ points });
    label.__hostTarget.textGuideLineConfig = { anchor: new Point(points[0][0], points[0][1]) };
  }
}
