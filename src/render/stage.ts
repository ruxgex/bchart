// The stage: owns the display list, the painter, the frame loop and pointer input.
// Its public methods match a zrender instance, which `chart.getZr()` promises.
import { guid, indexOf } from '../util/util.ts';
import { lum } from '../util/color.ts';
import { Timeline } from './animation.ts';
import { CanvasPainter } from './canvas.ts';
import { DARK_MODE_THRESHOLD, Eventful, type Element } from './element.ts';
import { Handler } from './handler.ts';
import { SVGPainter } from './svg.ts';

const order = (a: any, b: any) => a.zlevel === b.zlevel ? (a.z === b.z ? a.z2 - b.z2 : a.z - b.z) : a.zlevel - b.zlevel;

export class Storage {
  private roots: Element[] = [];
  private list: any[] = [];
  getRoots() { return this.roots; }
  addRoot(el: Element) { if (indexOf(this.roots, el) < 0) this.roots.push(el); }
  delRoot(el?: any) {
    if (el instanceof Array) { el.forEach(e => this.delRoot(e)); return; }
    if (!el) this.roots = []; else this.roots = this.roots.filter(r => r !== el);
  }
  traverse(cb: (el: any) => any, ctx?: any) { for (const root of this.roots) root.traverse(cb, ctx); }
  getDisplayList(update?: boolean, includeIgnore?: boolean): any[] {
    if (update || !this.list.length) this.updateDisplayList(includeIgnore);
    return this.list;
  }
  updateDisplayList(includeIgnore?: boolean) {
    const out: any[] = [];
    for (const root of this.roots) this.collect(root, null, includeIgnore, out);
    let sorted = true;
    for (let i = 1; i < out.length; i++) if (order(out[i - 1], out[i]) > 0) { sorted = false; break; }
    if (!sorted) out.sort(order);
    this.list = out;
  }
  private collect(el: any, clips: any[], includeIgnore: boolean, out: any[]) {
    if (el.ignore && !includeIgnore) return;
    el.beforeUpdate();
    el.update();
    el.afterUpdate();
    if (el.ignoreClip) clips = null;
    let clip = el._clipPath;
    if (clip && !el.ignoreClip) {
      clips = clips ? clips.slice() : [];
      let parent = el;
      while (clip) { clip.parent = parent; clip.updateTransform(); if (clip.__dirty) { el.__dirty |= 1; clip.__dirty = 0; } clips.push(clip); parent = clip; clip = clip._clipPath; }
    }
    if (el._children) {
      for (const child of el._children) { if (el.__dirty) child.__dirty |= 1; this.collect(child, clips, includeIgnore, out); }
      el.__dirty = 0;
    } else {
      el.__clipPaths = clips;
      if (isNaN(el.z)) el.z = 0;
      if (isNaN(el.z2)) el.z2 = 0;
      if (isNaN(el.zlevel)) el.zlevel = 0;
      if (el.pieces) {
        for (const piece of el.pieces) {
          piece.z = el.z;
          piece.z2 = el.z2;
          piece.zlevel = el.zlevel;
          this.collect(piece, clips, includeIgnore, out);
        }
        el.__dirty = 0;
      } else out.push(el);
    }
    // Decal, guide line and text are drawn right after their host.
    if (el._textGuide) this.collect(el._textGuide, clips, includeIgnore, out);
    if (el._textContent) this.collect(el._textContent, clips, includeIgnore, out);
  }
  dispose() { this.roots = []; this.list = []; }
}

export class Stage extends Eventful {
  id = guid();
  storage = new Storage();
  painter: any;
  handler: Handler;
  animation: Timeline;
  private background: any;
  private dark: boolean;
  private needsRefresh = true;
  private unheard = false;
  private disposed = false;
  /** Called at the start of every frame. */
  beforeFrame: () => void;

  constructor(public dom: any, opts: any = {}) {
    super();
    const Painter = opts.renderer === 'svg' ? SVGPainter : painters[opts.renderer] || CanvasPainter;
    this.painter = new Painter(dom, this, opts, this.id);
    this.animation = new Timeline(delta => {
      if (this.disposed) return;
      this.beforeFrame?.();
      this.animation.trigger('frame', delta);
      this.flush(true);
    }, !!opts.ssr);
    const { useCoarsePointer: coarse, pointerSize = 44 } = opts, auto = coarse == null || coarse === 'auto';
    this.handler = new Handler(this, opts.ssr ? null : this.painter.getViewportRoot(), dom, coarse || auto ? pointerSize / 2 : 0, !auto);
  }
  add(el: any) { if (this.disposed || !el) return; this.storage.addRoot(el); el.addSelfToZr(this); this.refresh(); }
  remove(el: any) { if (this.disposed || !el) return; this.storage.delRoot(el); el.removeSelfFromZr(this); this.refresh(); }
  configLayer(zlevel: number, config: any) { this.painter.configLayer?.(zlevel, config); this.refresh(); }
  setBackgroundColor(color: any) { if (this.disposed) return; this.background = color; this.painter.setBackgroundColor(color); this.dark = typeof color === 'string' ? lum(color, 1) < DARK_MODE_THRESHOLD : false; this.refresh(); }
  getBackgroundColor() { return this.background; }
  setDarkMode(dark: boolean) { this.dark = dark; }
  isDarkMode() { return this.dark; }
  /** Schedules a repaint for the next frame. */
  refresh() { if (this.disposed) return; this.needsRefresh = true; this.animation.wake(); }
  refreshImmediately(fromInside?: boolean) { if (this.disposed) return; if (!fromInside) this.animation.update(); this.needsRefresh = false; this.painter.refresh(); this.needsRefresh = false; }
  refreshHover() { this.refresh(); }
  refreshHoverImmediately() { this.refreshImmediately(); }
  addHover() {}
  removeHover() {}
  clearHover() {}
  wakeUp() { this.animation.wake(); }
  /** With 0 frames keep coming although nothing changes. */
  setSleepAfterStill(frames: number) { this.animation.sleepless = !(frames > 0); this.animation.wake(); }
  /** Paints at once, as a canvas is empty after its size has changed; listeners hear of it in the next frame. */
  paintNow() {
    if (this.disposed) return;
    this.refreshImmediately();
    this.announce();
  }
  /** Tells listeners in the next frame, perhaps once more, that the picture is complete. */
  announce() {
    if (this.disposed) return;
    this.unheard = true;
    this.animation.wake();
  }
  flush(fromInside?: boolean) {
    if (this.disposed) return;
    const started = Date.now(), painted = this.needsRefresh || this.unheard;
    this.unheard = false;
    if (this.needsRefresh) this.refreshImmediately(fromInside);
    if (painted) this.trigger('rendered', { elapsedTime: Date.now() - started });
    if (this.animation.isFinished()) this.trigger('finished');
  }
  resize(opts: any = {}, later = false) {
    if (this.disposed) return;
    this.painter.resize(opts.width, opts.height);
    this.handler.resize();
    if (!later) this.paintNow();
  }
  clearAnimation() { this.animation.clear(); }
  getWidth(): number { return this.painter?.getWidth(); }
  getHeight(): number { return this.painter?.getHeight(); }
  setCursorStyle(cursor: string) { this.handler.setCursorStyle(cursor); }
  findHover(x: number, y: number) { return this.handler.findHover(x, y); }
  on(event: string, query: any, handler?: any, context?: any): this { this.handler?.on(event, query, handler, context); if (event === 'rendered' || event === 'finished') super.on(event, query, handler, context); return this; }
  off(event?: string, handler?: Function): this { this.handler?.off(event, handler); super.off(event, handler); return this; }
  clear() {
    if (this.disposed) return;
    for (const root of this.storage.getRoots().slice()) if ((root as any).isGroup) root.removeSelfFromZr();
    this.storage.delRoot();
    this.painter.clear();
  }
  isDisposed() { return this.disposed; }
  dispose() {
    if (this.disposed) return;
    this.disposed = true;
    this.animation.stop();
    for (const root of this.storage.getRoots()) root.removeSelfFromZr();
    this.storage.dispose(); this.painter.dispose(); this.handler.dispose();
    stages.delete(this.id);
  }
}
const stages = new Map<number, Stage>();
const painters: Record<string, any> = {};
export const registerPainter = (name: string, Painter: any) => { painters[name] = Painter; };
export function init(dom: any, opts?: any): Stage { const stage = new Stage(dom, opts); stages.set(stage.id, stage); return stage; }
export const dispose = (stage: Stage) => stage.dispose();
export const disposeAll = () => { for (const stage of Array.from(stages.values())) stage.dispose(); };
export const getInstance = (id: number) => stages.get(id);
