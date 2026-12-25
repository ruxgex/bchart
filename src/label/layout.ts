// Geometry of labels on screen: measuring, overlap tests, and moving labels apart.
import { OrientedBoundingRect, type BoundingRect, type IntersectOptions, type Mat } from '../render/geom.ts';

export interface LabelItem {
  label: any;
  line?: any;
  priority?: number;
  /** Result of `labelLayout`, see label/manager.ts. */
  option?: any;
  /** Hidden in favour of others when they overlap. */
  yields?: boolean;
  marginDefault?: number[];
  marginForce?: number[];
  minMarginForce?: number[];
  /** The label's area on screen with its margins, and the same before it was transformed. */
  rect?: BoundingRect;
  localRect?: BoundingRect;
  transform?: Mat;
  straight?: boolean;
  box?: OrientedBoundingRect;
}

const isStraight = (m: Mat) => !m || (Math.abs(m[1]) < 1e-5 && Math.abs(m[2]) < 1e-5) || (Math.abs(m[0]) < 1e-5 && Math.abs(m[3]) < 1e-5);

/** Shrinks or expands a rectangle by `[top, right, bottom, left]`, down to `least` at most. */
export function resizeRect(rect: any, delta: number[], least: number[] = [0, 0]) {
  const one = (xy: string, wh: string, before: number, after: number, min: number) => {
    const old = rect[wh], sum = before + after, floor = Math.max(0, Math.min(min || 0, old));
    rect[wh] += sum;
    if (rect[wh] < floor) {
      rect[wh] = floor;
      rect[xy] += before >= 0 ? -before : after >= 0 ? old + after : Math.abs(sum) > 1e-8 ? (old - floor) * before / sum : 0;
    }
    else rect[xy] -= before;
  };
  one('x', 'width', delta[3], delta[1], least[0]);
  one('y', 'height', delta[0], delta[2], least[1]);
  return rect;
}

export function measureLabel(item: LabelItem): LabelItem {
  const { label } = item, { style } = label;
  const m = label.getComputedTransform();
  item.transform = m ? m.slice() : null;
  const local = item.localRect = label.getBoundingRect().clone();
  let margin = style.margin, minimum = !!style.marginIsMinimum;
  if (!margin && item.marginDefault) { margin = item.marginDefault; minimum = false; }
  const forced = [0, 1, 2, 3].map(i => (minimum ? item.minMarginForce?.[i] : null) ?? item.marginForce?.[i] ?? margin?.[i] ?? 0);
  if (margin && !minimum) resizeRect(local, forced);
  item.rect = local.clone();
  if (m) item.rect.applyTransform(m);
  if (margin && minimum) resizeRect(item.rect, forced);
  item.straight = isStraight(m);
  item.box = null;
  return item;
}
/** An area that labels must stay off, in the coordinates of `transform`. */
export function areaItem(localRect: BoundingRect, transform: Mat): LabelItem {
  const rect = localRect.clone();
  if (transform) rect.applyTransform(transform);
  return { label: { ignore: false }, localRect, rect, transform, straight: isStraight(transform) };
}

const boxOf = (item: LabelItem) => item.box || (item.box = new OrientedBoundingRect(item.localRect, item.transform));
export function labelsOverlap(a: LabelItem, b: LabelItem, mtv?: any, options?: IntersectOptions): boolean {
  if (!a || !b || a.label.ignore || b.label.ignore || !a.rect.intersect(b.rect, mtv, options)) return false;
  return (a.straight && b.straight) || boxOf(a).intersect(boxOf(b), mtv, options);
}
export function moveLabel(item: LabelItem, dx: number, dy: number) {
  item.label.x += dx;
  item.label.y += dy;
  item.label.markRedraw();
  if (item.transform) { item.transform[4] += dx; item.transform[5] += dy; }
  else item.transform = [1, 0, 0, 1, dx, dy];
  if (item.rect) { item.rect.x += dx; item.rect.y += dy; }
  item.box = null;
}
/** Moves a label along `(dx, dy)` until it is clear of another one. */
export function moveOff(fixed: LabelItem, item: LabelItem, dx: number, dy: number) {
  const mtv = { x: 0, y: 0 };
  if (labelsOverlap(fixed, item, mtv, { direction: Math.atan2(dy, dx), bidirectional: false, touchThreshold: 0.05 })) moveLabel(item, mtv.x, mtv.y);
}

function hide(el: any) {
  if (!el.ignore) {
    el.prepareStates();
    const state = el.ensureState('emphasis');
    state.ignore ??= false;
  }
  el.ignore = true;
}
/** Hides labels that lie over one with a higher priority. They still show when highlighted. */
export function hideOverlaps(items: LabelItem[]) {
  const order = items.slice().sort((a, b) => (b.yields ? 1 : 0) - (a.yields ? 1 : 0) || b.priority - a.priority);
  const shown = new Shelf();
  for (const item of order) {
    if (item.label.ignore) continue;
    if (!item.rect) measureLabel(item);
    if (shown.collides(item)) {
      hide(item.label);
      if (item.line) hide(item.line);
    }
    else shown.add(item);
  }
}
/** Labels bucketed by position, so each one is only compared with its neighbours. */
class Shelf {
  private cells = new Map<number, LabelItem[]>();
  private each(rect: BoundingRect, visit: (key: number) => boolean | void) {
    const x1 = Math.floor((rect.x + rect.width) / 64), y1 = Math.floor((rect.y + rect.height) / 64);
    for (let x = Math.floor(rect.x / 64); x <= x1; x++) for (let y = Math.floor(rect.y / 64); y <= y1; y++) if (visit(x * 65536 + y)) return true;
    return false;
  }
  collides(item: LabelItem): boolean {
    return this.each(item.rect, key => this.cells.get(key)?.some(other => labelsOverlap(item, other, null, { touchThreshold: 0.05 })));
  }
  add(item: LabelItem) {
    this.each(item.rect, key => { const cell = this.cells.get(key); if (cell) cell.push(item); else this.cells.set(key, [item]); });
  }
}

/** Spreads labels along x or y so that they do not overlap and stay within the bounds. */
export function spreadLabels(list: LabelItem[], dim: 'x' | 'y', min: number, max: number, balance?: boolean): boolean {
  const count = list.length, size = dim === 'x' ? 'width' : 'height';
  if (count < 2) return false;
  list.sort((a, b) => a.rect[dim] - b.rect[dim]);
  let moved = false;
  const shift = (delta: number, from: number, to: number) => {
    if (delta !== 0) moved = true;
    for (let i = from; i < to; i++) { list[i].rect[dim] += delta; list[i].label[dim] += delta; }
  };
  const squeeze = (delta: number, most: number) => {
    const gaps = list.slice(1).map((item, i) => Math.max(item.rect[dim] - list[i].rect[dim] - list[i].rect[size], 0));
    const total = gaps.reduce((sum, gap) => sum + gap, 0);
    if (!total) return;
    const part = Math.min(Math.abs(delta) / total, most);
    if (delta > 0) for (let i = 0; i < count - 1; i++) shift(gaps[i] * part, 0, i + 1);
    else for (let i = count - 1; i > 0; i--) shift(-gaps[i - 1] * part, i, count);
  };
  const press = (delta: number) => {
    const forward = delta >= 0, each = Math.ceil(Math.abs(delta) / (count - 1));
    delta = Math.abs(delta);
    for (let i = 0; i < count - 1 && delta > 0; i++, delta -= each) {
      if (forward) shift(each, 0, i + 1);
      else shift(-each, count - i - 1, count);
    }
  };

  let end = 0, total = 0;
  for (const { rect, label } of list) {
    const overlap = end - rect[dim];
    if (overlap > 0) {
      rect[dim] += overlap;
      label[dim] += overlap;
      moved = true;
      total += overlap;
    }
    end = rect[dim] + rect[size];
  }
  if (total > 0 && balance) shift(-total / count, 0, count);

  const first = list[0], last = list[count - 1];
  let before: number, after: number;
  const measure = () => { before = first.rect[dim] - min; after = max - last.rect[dim] - last.rect[size]; };
  const borrow = (own: number, other: number, sign: number) => {
    if (own >= 0) return;
    const move = Math.min(other, -own);
    if (move > 0) {
      shift(move * sign, 0, count);
      if (move + own < 0) squeeze(-(move + own) * sign, 1);
    }
    else squeeze(-own * sign, 1);
  };
  measure();
  if (before < 0) squeeze(-before, 0.8);
  if (after < 0) squeeze(after, 0.8);
  measure();
  borrow(before, after, 1);
  borrow(after, before, -1);
  measure();
  if (before < 0) press(-before);
  if (after < 0) press(after);
  return moved;
}
