// Pointer input: hit testing, hover tracking, dragging and event bubbling.
import { Eventful } from './element.ts';
import { BoundingRect } from './geom.ts';

const SILENT = 'silent';
const now = () => Date.now();

/** Position relative to `el`, undoing CSS transforms on it or its ancestors. */
export function clientToLocal(el: any, e: any): [number, number] {
  if (e.zrX != null) return [e.zrX, e.zrY];
  // What the browser has worked out itself is more exact.
  if (e.offsetX != null && e.target?.tagName === 'CANVAS' && e.target.parentNode === el) return [e.offsetX, e.offsetY];
  const box = el.getBoundingClientRect?.();
  if (!box) return [e.offsetX || 0, e.offsetY || 0];
  const sx = el.offsetWidth ? box.width / el.offsetWidth : 1, sy = el.offsetHeight ? box.height / el.offsetHeight : 1;
  return [(e.clientX - box.left) / (sx || 1), (e.clientY - box.top) / (sy || 1)];
}
export function normalizeEvent(el: any, e: any): any {
  if (e.zrX != null) return e;
  const touch = e.type?.indexOf('touch') >= 0 ? e.targetTouches[0] || e.changedTouches[0] : null;
  const [x, y] = clientToLocal(el, touch || e);
  e.zrX = x; e.zrY = y;
  if (e.type === 'wheel' || e.type === 'mousewheel') {
    // 120 units is one notch of a classic wheel.
    const delta = e.wheelDelta || (Math.abs(e.deltaY) > Math.abs(e.deltaX) ? -e.deltaY : -(e.deltaX || 0)) * (e.deltaMode === 1 ? 40 : 1);
    e.zrDelta = delta / 120;
  } else e.zrDelta = -(e.detail || 0) / 3;
  if (e.which == null && e.button !== undefined) e.which = e.button & 1 ? 1 : e.button & 2 ? 3 : e.button & 4 ? 2 : 0;
  return e;
}
/** What listeners of elements get. */
const packetOf = (info: Hovered, name: string, e: any): any => ({
  type: name, event: e, target: info?.target, topTarget: info?.topTarget, cancelBubble: false, offsetX: e.zrX, offsetY: e.zrY,
  gestureEvent: e.gestureEvent, pinchX: e.pinchX, pinchY: e.pinchY, pinchScale: e.pinchScale, wheelDelta: e.zrDelta, zrByTouch: e.zrByTouch, which: e.which,
  stop: () => stopEvent(e),
});
export const stopEvent = (e: any) => { e.preventDefault?.(); e.stopPropagation?.(); };

/** Follows an element to the one that replaced it in an update. */
const live = (el: any): any => { while (el?.__next) el = el.__next; return el; };

interface Hovered { x: number; y: number; target?: any; topTarget?: any }

export class Handler extends Eventful {
  private hovered: Hovered = { x: 0, y: 0 };
  private downEl: any; private upEl: any; private downPoint: number[]; private downTime: number;
  private dragging: any; private dragX = 0; private dragY = 0; private dropTarget: any;
  private listeners: [any, string, any, any][] = [];
  private grabbing = false; private lastTouch = 0; private touches: number[][] = null; private cursor = 'default';
  proxy: any = { setCursor: (cursor: string) => this.setCursorStyle(cursor), trigger: (name: string, e: any) => this.dispatch(name, e) };

  /** `reach`: how far from the pointer elements are found when none is right below it; `always` or only below fingers. */
  constructor(private stage: any, private root: any, host: any, private reach = 0, private always = false) {
    super();
    if (!root?.addEventListener) return;
    const listen = (target: any, name: string, fn: (e: any) => void, options?: any) => { target.addEventListener(name, fn, options); this.listeners.push([target, name, fn, options]); };
    const touching = () => this.isTouching();
    for (const name of ['click', 'dblclick', 'contextmenu', 'mousedown']) {
      listen(root, name, e => { if (name === 'mousedown') { if (touching()) return; this.grabbing = true; } this.dispatch(name, normalizeEvent(root, e)); });
    }
    listen(root, 'mousemove', e => { if (!touching() && !this.grabbing) this.dispatch('mousemove', normalizeEvent(root, e)); });
    listen(root, 'mouseup', e => { if (!touching() && !this.grabbing) this.dispatch('mouseup', normalizeEvent(root, e)); });
    listen(root, 'mouseout', e => {
      if (touching() || this.grabbing) return;
      const to = e.relatedTarget;
      e = normalizeEvent(root, e);
      if (to && root.contains?.(to)) return;
      e.zrEventControl = 'no_globalout';
      if (!(to && host?.contains?.(to))) e.zrEventControl = null;
      this.dispatch('mouseout', e);
    });
    listen(root, 'wheel', e => { this.dispatch('mousewheel', normalizeEvent(root, e)); }, { passive: false });
    // A press keeps receiving moves after the pointer leaves the chart.
    const doc = root.ownerDocument;
    listen(doc, 'mousemove', e => { if (this.grabbing && !touching()) this.dispatch('mousemove', normalizeEvent(root, e)); }, true);
    listen(doc, 'mouseup', e => { if (this.grabbing && !touching()) { this.grabbing = false; this.dispatch('mouseup', normalizeEvent(root, e)); } }, true);
    listen(root, 'touchstart', e => {
      this.lastTouch = now();
      normalizeEvent(root, e); e.zrByTouch = true;
      this.pinch(e, 'start');
      this.dispatch('mousemove', e); this.dispatch('mousedown', e);
    }, { passive: false });
    listen(root, 'touchmove', e => { this.lastTouch = now(); normalizeEvent(root, e); e.zrByTouch = true; this.pinch(e, 'change'); this.dispatch('mousemove', e); }, { passive: false });
    // The browser cancels a touch when it scrolls the page instead.
    for (const name of ['touchend', 'touchcancel']) listen(root, name, e => {
      this.lastTouch = now();
      normalizeEvent(root, e); e.zrByTouch = true;
      this.pinch(e, 'end');
      this.dispatch('mouseup', e);
      if (name === 'touchend' && now() - this.downTime < 300) this.dispatch('click', e);
    }, { passive: false });
  }
  private isTouching() { return now() - this.lastTouch < 700; }
  private pinch(e: any, stage: string) {
    if (stage === 'end' || !e.touches || e.touches.length < 2) { if (stage !== 'change') this.touches = null; return; }
    const points = [0, 1].map(i => clientToLocal(this.root, e.touches[i]));
    e.gestureEvent = 'pinch';
    if (this.touches && stage === 'change') {
      const d = (p: number[][]) => Math.hypot(p[0][0] - p[1][0], p[0][1] - p[1][1]);
      const scale = d(points) / d(this.touches);
      if (isFinite(scale) && scale) {
        e.pinchScale = scale; e.pinchX = (points[0][0] + points[1][0]) / 2; e.pinchY = (points[0][1] + points[1][1]) / 2;
        const { target } = this.findHover(e.pinchX, e.pinchY);
        this.dispatchToElement({ x: e.pinchX, y: e.pinchY, target }, 'pinch', e);
      }
    }
    this.touches = points;
  }

  dispatch(name: string, e: any) {
    if (this.stage.isDisposed?.()) return;
    this.hovered.target = live(this.hovered.target);
    this.dragging = live(this.dragging);
    this.downEl = live(this.downEl);
    this.upEl = live(this.upEl);
    this.dropTarget = live(this.dropTarget);
    if (name === 'mousemove') this.mousemove(e);
    else if (name === 'mouseout') this.mouseout(e);
    else this.pointer(name, e);
  }
  private mousemove(e: any) {
    const { zrX: x, zrY: y } = e;
    let last = this.hovered;
    if (last.target && !last.target.__zr) last = this.findHover(last.x, last.y);
    const outside = x < 0 || x > this.stage.getWidth() || y < 0 || y > this.stage.getHeight();
    const hovered: Hovered = this.hovered = outside && !this.dragging ? { x, y } : this.findHover(x, y);
    this.setCursorStyle(hovered.target ? hovered.target.cursor : 'default');
    if (last.target && hovered.target !== last.target) this.dispatchToElement(last, 'mouseout', e);
    if (this.dragging) this.drag(e);
    this.dispatchToElement(hovered, 'mousemove', e);
    if (hovered.target && hovered.target !== last.target) this.dispatchToElement(hovered, 'mouseover', e);
  }
  private mouseout(e: any) {
    const control = e.zrEventControl;
    if (control !== 'only_globalout') this.dispatchToElement(this.hovered, 'mouseout', e);
    if (control !== 'no_globalout') this.trigger('globalout', { type: 'globalout', event: e });
    this.hovered = { x: 0, y: 0 };
  }
  private pointer(name: string, e: any) {
    const { zrX: x, zrY: y } = e;
    const outside = x < 0 || x > this.stage.getWidth() || y < 0 || y > this.stage.getHeight();
    let hovered: Hovered;
    if (name !== 'mouseup' || !outside) hovered = this.findHover(x, y);
    const target = hovered?.target;
    if (name === 'mousedown') { this.downEl = this.upEl = target; this.downPoint = [x, y]; this.downTime = now(); } else if (name === 'mouseup') this.upEl = target;
    else if (name === 'click') {
      if (this.downEl !== this.upEl || !this.downPoint || Math.hypot(this.downPoint[0] - x, this.downPoint[1] - y) > 4) return;
      this.downPoint = null;
    }
    this.dispatchToElement(hovered || { x, y }, name, e);
    if (name === 'mousedown') this.dragStart(target, e); else if (name === 'mouseup') this.dragEnd(e);
  }

  private dragStart(target: any, e: any) {
    let el = target;
    while (el && !el.draggable) el = el.parent || el.__hostTarget;
    if (!el) return;
    this.dragging = el; el.dragging = true; this.dragX = e.zrX; this.dragY = e.zrY;
    this.dispatchToElement({ x: e.zrX, y: e.zrY, target: el }, 'dragstart', e);
  }
  private drag(e: any) {
    const el = this.dragging, dx = e.zrX - this.dragX, dy = e.zrY - this.dragY;
    this.dragX = e.zrX; this.dragY = e.zrY;
    const at = { x: e.zrX, y: e.zrY, target: el };
    this.driftElement(el, dx, dy, packetOf(at, 'mousemove', e));
    this.dispatchToElement(at, 'drag', e);
    const drop = this.findHover(e.zrX, e.zrY, el).target, last = this.dropTarget;
    this.dropTarget = drop;
    if (el !== drop) {
      if (last && drop !== last) this.dispatchToElement({ x: e.zrX, y: e.zrY, target: last }, 'dragleave', e);
      if (drop && drop !== last) this.dispatchToElement({ x: e.zrX, y: e.zrY, target: drop }, 'dragenter', e);
    }
  }
  private driftElement(el: any, dx: number, dy: number, e: any) {
    if (el.drift) { el.drift(dx, dy, e); return; }
    if (el.draggable === 'horizontal') dy = 0; else if (el.draggable === 'vertical') dx = 0;
    const m = el.parent?.getComputedTransform?.();
    if (m) { const det = m[0] * m[3] - m[1] * m[2] || 1, x = (m[3] * dx - m[2] * dy) / det; dy = (m[0] * dy - m[1] * dx) / det; dx = x; }
    el.x += dx; el.y += dy;
    el.markRedraw();
  }
  private dragEnd(e: any) {
    const el = this.dragging;
    if (!el) return;
    el.dragging = false;
    this.dispatchToElement({ x: e.zrX, y: e.zrY, target: el }, 'dragend', e);
    if (this.dropTarget) this.dispatchToElement({ x: e.zrX, y: e.zrY, target: this.dropTarget }, 'drop', e);
    this.dragging = this.dropTarget = null;
  }

  dispatchToElement(info: Hovered, name: string, e: any) {
    const target = info?.target;
    if (target?.silent && !target.ignoreHostSilent && name !== 'mouseout') return;
    const packet = packetOf(info, name, e);
    for (let el = target; el && !this.muted; el = el.__hostTarget ? el.__hostTarget : el.parent) {
      if (el['on' + name]) packet.cancelBubble = !!el['on' + name](packet) || packet.cancelBubble;
      el.trigger(name, packet);
      if (packet.cancelBubble) break;
    }
    if (packet.cancelBubble) return;
    this.trigger(name, packet);
    // Layers of extensions look for what they have drawn themselves.
    this.stage.painter?.eachOtherLayer?.((layer: any) => { layer['on' + name]?.(packet); layer.trigger?.(name, packet); });
  }

  findHover(x: number, y: number, exclude?: any): Hovered {
    const list = this.stage.storage.getDisplayList(), out: Hovered = { x, y };
    this.probe(list, x, y, exclude, out);
    if (!out.target && this.reach && (this.always || this.isTouching())) this.probeAround(list, x, y, exclude, out);
    return out;
  }
  /** Fingers are not exact: looks in rings around the point. */
  private probeAround(list: any[], x: number, y: number, exclude: any, out: Hovered) {
    const { reach } = this, box = new BoundingRect(x - reach, y - reach, reach * 2, reach * 2), near = list.filter(el => {
      if (el.ignore || el.ignoreCoarsePointer || el.parent?.ignoreCoarsePointer) return false;
      const rect = BoundingRect.create(el.getBoundingRect());
      if (el.transform) rect.applyTransform(el.transform);
      return rect.intersect(box);
    });
    if (!near.length) return;
    for (let r = 4; r < reach; r += 4) {
      for (let i = 0; i < 24; i++) {
        const angle = i * Math.PI / 12;
        this.probe(near, x + r * Math.cos(angle), y + r * Math.sin(angle), exclude, out);
        if (out.target) return;
      }
    }
  }
  private probe(list: any[], x: number, y: number, exclude: any, out: Hovered) {
    for (let i = list.length - 1; i >= 0; i--) {
      const el = list[i];
      // Runs and backgrounds of a text belong to the text.
      let target = el.parent?.type === 'text' ? el.parent : el;
      if (target === exclude || el.ignore) continue;
      const hit = this.isHover(el, x, y);
      if (!hit) continue;
      // An element that draws many items hands out one for the item that was hit.
      if (el.itemAt) target = el.itemAt(x, y) || target;
      // The list is as old as the last picture.
      target = live(target);
      if (!out.topTarget) out.topTarget = target;
      if (hit !== SILENT) { out.target = target; break; }
    }
  }
  private isHover(el: any, x: number, y: number): boolean | 'silent' {
    // Invisible elements still catch the pointer; that is what they are for.
    if (!(el.rectHover ? el.rectContain(x, y) : el.contain(x, y))) return false;
    let silent = false, ignoreClip = false;
    for (let node = el; node; node = node.__hostTarget && node.type !== 'tspan' ? (node.ignoreHostSilent ? null : node.__hostTarget) : node.parent) {
      if (node.ignoreClip) ignoreClip = true;
      if (!ignoreClip) { const clip = node._clipPath; if (clip && !clip.contain(x, y)) return false; }
      if (node.silent) silent = true;
    }
    return silent ? SILENT : true;
  }
  setCursorStyle(cursor: string) {
    cursor = cursor || 'default';
    if (this.root?.style && this.cursor !== cursor) { this.cursor = cursor; this.root.style.cursor = cursor; }
  }
  resize() { this.hovered = { x: 0, y: 0 }; }
  isDragging() { return !!this.dragging; }
  dispose() {
    for (const [target, name, fn, options] of this.listeners) target.removeEventListener(name, fn, options);
    this.listeners = [];
    this.muted = true;
    this.off();
  }
}
