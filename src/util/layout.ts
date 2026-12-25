// Placement of components from left/top/right/bottom/width/height options.

import { BoundingRect } from '../render/geom.ts';
import { hasOwn, isArray, isObject, normalizeCssArray } from './util.ts';
import { parsePercent } from './number.ts';

export interface LayoutRect extends BoundingRect { margin: number[] }

const LOCATION = ['left', 'right', 'top', 'bottom', 'width', 'height'];
const HV = [['width', 'left', 'right'], ['height', 'top', 'bottom']];

/** Lays the children of a group out in lines, wrapping at the given size. */
export function box(orient: string, group: any, gap: number, maxWidth?: number, maxHeight?: number) {
  const horizontal = orient === 'horizontal';
  const limit = (horizontal ? maxWidth : maxHeight) ?? Infinity;
  let main = 0, cross = 0, lineSize = 0;
  group.eachChild((child: any, index: number) => {
    const rect = child.getBoundingRect();
    const next = group.childAt(index + 1)?.getBoundingRect();
    const move = horizontal ? rect.width + (next ? rect.x - next.x : 0) : rect.height + (next ? rect.y - next.y : 0);
    const size = horizontal ? rect.height : rect.width;
    let end = main + move;
    if (end > limit || child.newline) {
      main = 0;
      end = move;
      cross += lineSize + gap;
      lineSize = size;
    } else lineSize = Math.max(lineSize, size);
    if (child.newline) return;
    child.x = horizontal ? main : cross;
    child.y = horizontal ? cross : main;
    child.markRedraw();
    main = end + gap;
  });
}

export function getBoxLayoutParams(model: any, ignoreParent = false): any {
  const out: any = {};
  for (const key of LOCATION) out[key] = model.getShallow(key, ignoreParent);
  return out;
}

export function getLayoutRect(position: any, container: any, margin?: number | number[]): LayoutRect {
  const m = normalizeCssArray(margin || 0);
  const W = container.width, H = container.height;
  const right = parsePercent(position.right, W), bottom = parsePercent(position.bottom, H);
  const vertical = m[2] + m[0], horizontal = m[1] + m[3], { aspect } = position;
  let left = parsePercent(position.left, W), top = parsePercent(position.top, H);
  let width = parsePercent(position.width, W), height = parsePercent(position.height, H);
  if (isNaN(width)) width = W - right - horizontal - left;
  if (isNaN(height)) height = H - bottom - vertical - top;
  if (aspect != null) {
    if (isNaN(width) && isNaN(height)) {
      if (aspect > W / H) width = W * 0.8;
      else height = H * 0.8;
    }
    if (isNaN(width)) width = aspect * height;
    if (isNaN(height)) height = width / aspect;
  }
  if (isNaN(left)) left = W - right - width - horizontal;
  if (isNaN(top)) top = H - bottom - height - vertical;
  const h = position.left || position.right, v = position.top || position.bottom;
  if (h === 'center') left = W / 2 - width / 2 - m[3];
  else if (h === 'right') left = W - width - horizontal;
  if (v === 'middle' || v === 'center') top = H / 2 - height / 2 - m[0];
  else if (v === 'bottom') top = H - height - vertical;
  left = left || 0;
  top = top || 0;
  if (isNaN(width)) width = W - horizontal - left - (right || 0);
  if (isNaN(height)) height = H - vertical - top - (bottom || 0);
  const rect = new BoundingRect((container.x || 0) + left + m[3], (container.y || 0) + top + m[0], width, height) as LayoutRect;
  rect.margin = m;
  return rect;
}

/** Shrinks or grows a box to `aspect` when the component asks for `preserveAspect`. */
export function applyPreserveAspect(model: any, rect: LayoutRect, aspect: number): LayoutRect {
  const mode = model.getShallow('preserveAspect', true);
  if (!mode) return rect;
  const actual = rect.width / rect.height;
  if (Math.abs(Math.atan(aspect) - Math.atan(actual)) < 1e-9) return rect;
  const align = model.getShallow('preserveAspectAlign', true), verticalAlign = model.getShallow('preserveAspectVerticalAlign', true);
  const inner: any = { width: rect.width, height: rect.height }, cover = mode === 'cover';
  if ((actual > aspect && !cover) || (actual < aspect && cover)) {
    inner.width = rect.height * aspect;
    if (align === 'left') inner.left = 0;
    else if (align === 'right') inner.right = 0;
    else inner.left = 'center';
  } else {
    inner.height = rect.width / aspect;
    if (verticalAlign === 'top') inner.top = 0;
    else if (verticalAlign === 'bottom') inner.bottom = 0;
    else inner.top = 'middle';
  }
  return getLayoutRect(inner, rect);
}

/** The area a component is placed in: the canvas, or a cell of a calendar or matrix. */
export function layoutReference(model: any, api: any, byCenter = false): { rect?: any; point: number[]; from?: string } {
  const box = model.boxCoordinateSystem;
  if (box) {
    const coord = model.getShallow('coord', true), from = coord != null ? 'coord' : 'coord2';
    const data = coord ?? model.get('center', true);
    if (box.dataToLayout) {
      const result = box.dataToLayout(data);
      const rect = result.contentRect || result.rect;
      return { rect, point: [rect.x + rect.width / 2, rect.y + rect.height / 2], from };
    }
    if (byCenter && box.dataToPoint) return { point: box.dataToPoint(data), from };
  }
  const rect = { x: 0, y: 0, width: api.getWidth(), height: api.getHeight() };
  return { rect, point: [rect.width / 2, rect.height / 2] };
}

export function getCircleLayout(model: any, api: any) {
  const ref = layoutReference(model, api, true);
  const params = getBoxLayoutParams(model);
  const viewRect = getLayoutRect(params, ref.rect || { width: api.getWidth(), height: api.getHeight() });
  let center = ref.point;
  if (ref.rect && ref.from !== 'coord2') {
    let option = model.get('center');
    if (!isArray(option)) option = [option, option];
    center = [parsePercent(option[0], viewRect.width) + viewRect.x, parsePercent(option[1], viewRect.height) + viewRect.y];
  }
  let radius = model.get('radius');
  if (!isArray(radius)) radius = [0, radius];
  const size = Math.min(viewRect.width, viewRect.height);
  return { cx: center[0], cy: center[1], r0: parsePercent(radius[0], size / 2), r: parsePercent(radius[1], size / 2), viewRect };
}

export function positionElement(el: any, position: any, container: any, margin?: number[] | number, options?: { hv?: any[]; boundingMode?: string }, out: any = el): boolean {
  const h = !options?.hv || options.hv[0], v = !options?.hv || options.hv[1], raw = options?.boundingMode === 'raw';
  out.x = el.x;
  out.y = el.y;
  if (!h && !v) return false;
  let rect: BoundingRect;
  if (raw) rect = el.type === 'group' ? new BoundingRect(0, 0, +position.width || 0, +position.height || 0) : el.getBoundingRect();
  else {
    rect = el.getBoundingRect();
    if (el.needLocalTransform()) {
      rect = rect.clone();
      rect.applyTransform(el.getLocalTransform());
    }
  }
  const target = getLayoutRect({ ...position, width: rect.width, height: rect.height }, container, margin);
  const dx = h ? target.x - rect.x : 0, dy = v ? target.y - rect.y : 0;
  out.x = raw ? dx : out.x + dx;
  out.y = raw ? dy : out.y + dy;
  if (out === el) el.markRedraw();
  return true;
}

export const sizeCalculable = (option: any, hv: number): boolean =>
  option[HV[hv][0]] != null || (option[HV[hv][1]] != null && option[HV[hv][2]] != null);

export function fetchLayoutMode(model: any): any {
  const mode = model.layoutMode || model.constructor.layoutMode;
  return isObject(mode) ? mode : mode ? { type: mode } : null;
}

const has = (option: any, key: string) => option[key] != null && option[key] !== 'auto';

/** Two of the three values per direction define a box; new values push out the ones they contradict. */
export function mergeLayoutParam(target: any, source: any, mode?: any) {
  let ignore = mode?.ignoreSize;
  if (!isArray(ignore)) ignore = [ignore, ignore];
  const results = HV.map((names, axis) => {
    const fresh: any = {}, merged: any = {};
    let freshCount = 0, mergedCount = 0;
    for (const name of names) merged[name] = target[name];
    for (const name of names) {
      if (hasOwn(source, name)) fresh[name] = merged[name] = source[name];
      if (has(fresh, name)) freshCount++;
      if (has(merged, name)) mergedCount++;
    }
    if (ignore[axis]) {
      if (has(source, names[1])) merged[names[2]] = null;
      else if (has(source, names[2])) merged[names[1]] = null;
      return merged;
    }
    if (mergedCount === 2 || !freshCount) return merged;
    if (freshCount >= 2) return fresh;
    for (const name of names) {
      if (!hasOwn(fresh, name) && hasOwn(target, name)) {
        fresh[name] = target[name];
        break;
      }
    }
    return fresh;
  });
  HV.forEach((names, axis) => { for (const name of names) target[name] = results[axis][name]; });
}

export function getLayoutParams(source: any): any {
  const out: any = {};
  if (source) for (const name of LOCATION) if (hasOwn(source, name)) out[name] = source[name];
  return out;
}
