// Marker shapes, by name, image or path data.
import { isArray, isString } from '../util/util.ts';
import { parsePercent } from '../util/number.ts';
import { calculateTextPosition, Path } from './element.ts';
import { boxBounds, roundRectPath, makeImage, makePath } from './shapes.ts';

type Draw = (ctx: any, x: number, y: number, w: number, h: number) => void;
const TAU = Math.PI * 2;
const polygon = (points: number[][]): Draw => (ctx, x, y, w, h) => {
  points.forEach(([px, py], i) => i ? ctx.lineTo(x + w * px, y + h * py) : ctx.moveTo(x + w * px, y + h * py));
  ctx.closePath();
};
const shapes: Record<string, Draw> = {
  line: (ctx, x, y, w, h) => { ctx.moveTo(x, y + h / 2); ctx.lineTo(x + w, y + h / 2); },
  rect: (ctx, x, y, w, h) => ctx.rect(x, y, w, h),
  roundRect: (ctx, x, y, width, height) => roundRectPath(ctx, { x, y, width, height, r: Math.min(width, height) / 4 }),
  square: (ctx, x, y, w, h) => { const size = Math.min(w, h); ctx.rect(x, y, size, size); },
  circle: (ctx, x, y, w, h) => { const r = Math.min(w, h) / 2; ctx.moveTo(x + w / 2 + r, y + h / 2); ctx.arc(x + w / 2, y + h / 2, r, 0, TAU); },
  diamond: polygon([[0.5, 0], [1, 0.5], [0.5, 1], [0, 0.5]]),
  triangle: polygon([[0.5, 0], [1, 1], [0, 1]]),
  arrow(ctx, left, top, w, h) {
    const x = left + w / 2, y = top + h / 2, dx = w / 3 * 2;
    ctx.moveTo(x, y);
    ctx.lineTo(x + dx, y + h);
    ctx.lineTo(x, y + h / 4 * 3);
    ctx.lineTo(x - dx, y + h);
    ctx.lineTo(x, y);
    ctx.closePath();
  },
  pin(ctx, left, top, width, height) {
    const x = left + width / 2, y = top + height / 2;
    const w = width / 5 * 3, h = Math.max(w, height), r = w / 2, dy = r * r / (h - r), cy = y - h + r + dy;
    const angle = Math.asin(dy / r), dx = Math.cos(angle) * r, tx = Math.sin(angle), ty = Math.cos(angle), a = r * 0.6, b = r * 0.7;
    ctx.moveTo(x - dx, cy + dy);
    ctx.arc(x, cy, r, Math.PI - angle, TAU + angle);
    ctx.bezierCurveTo(x + dx - tx * a, cy + dy + ty * a, x, y - b, x, y);
    ctx.bezierCurveTo(x, y - b, x - dx + tx * a, cy + dy + ty * a, x - dx, cy + dy);
    ctx.closePath();
  },
};
export const isBuiltinSymbol = (name: string) => name in shapes;

/** Symbols that touch all sides of their box. */
const FILLING = new Set(['rect', 'roundRect', 'diamond', 'triangle']);

class SymbolPath extends Path {
  getDefaultShape() { return { symbolType: '', x: 0, y: 0, width: 0, height: 0 }; }
  measure() {
    const { symbolType, x, y, width, height } = this.shape;
    return FILLING.has(symbolType) || (symbolType === 'circle' && width === height && width >= 0) ? boxBounds(this, x, y, width, height) : super.measure();
  }
  buildPath(ctx: any, s: any) { if (s.symbolType !== 'none') (shapes[s.symbolType] || shapes.rect)(ctx, s.x, s.y, s.width, s.height); }
}
SymbolPath.prototype.type = 'symbol';
SymbolPath.prototype.calculateTextPosition = function (this: any, out: any, config: any, rect: any) {
  const result = calculateTextPosition(out, config, rect);
  // The middle of a pin is not the middle of its head.
  if (this.shape.symbolType === 'pin' && config.position === 'inside') result.y = rect.y + rect.height * 0.4;
  return result;
};

/** Paints the marker; hollow ones keep a white inside. */
function setColor(this: any, color: any, inner?: any) {
  if (this.type === 'image') return;
  const { style } = this;
  if (this.isHollow) {
    style.stroke = color;
    style.fill = inner || '#fff';
    style.lineWidth = 2;
  }
  else if (this.shape.symbolType === 'line') style.stroke = color;
  else style.fill = color;
  this.dirtyStyle();
}

export function parseSymbol(type: string): { name: string; hollow: boolean } {
  type = isString(type) ? type : type == null ? 'circle' : String(type);
  return type.startsWith('empty') ? { name: type[5].toLowerCase() + type.slice(6), hollow: true } : { name: type, hollow: false };
}

export function createSymbol(type: string, x: number, y: number, width: number, height: number, color?: any, keepAspect?: boolean): any {
  const { name, hollow } = parseSymbol(type);
  const rect = { x, y, width, height }, layout = keepAspect ? 'center' : 'cover';
  let el: any;
  if (name.startsWith('image://')) el = makeImage(name.slice(8), rect, layout);
  else if (name.startsWith('path://')) el = makePath(name.slice(7), {}, rect, layout);
  else el = new SymbolPath({ shape: { symbolType: name, x, y, width, height } });
  el.kind = type;
  el.isHollow = el.__isEmptyBrush = hollow;
  el.setColor = setColor;
  if (color) el.setColor(color);
  return el;
}

export const symbolSizeOf = (size: any): [number, number] => isArray(size) ? [+size[0] || 0, +size[1] || 0] : [+size || 0, +size || 0];
export function symbolOffsetOf(offset: any, size: number[]): [number, number] {
  if (offset == null) return undefined;
  const list = isArray(offset) ? offset : [offset, offset];
  return [parsePercent(list[0], size[0]) || 0, parsePercent(list[1] ?? list[0], size[1]) || 0];
}
