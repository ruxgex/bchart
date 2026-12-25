// Keyframe animation. One Animator drives any number of properties of one object.
import * as color from '../util/color.ts';
import { isArrayLike, isGradient, isString, keys } from '../util/util.ts';
import { resolveEasing, type Easing } from './easing.ts';

const enum T { Number, Array1, Array2, Color, Gradient, Discrete }
interface Frame { percent: number; value: any; easing?: Easing; curve?: any }

const kindOf = (value: any): T => {
  if (typeof value === 'number') return T.Number;
  if (isArrayLike(value)) return isArrayLike(value[0]) ? T.Array2 : typeof value[0] === 'number' || value.length === 0 ? T.Array1 : T.Discrete;
  if (isGradient(value)) return T.Gradient;
  if (isString(value)) return !isNaN(+value) && value !== '' ? T.Number : color.parse(value) ? T.Color : T.Discrete;
  return T.Discrete;
};
const lerp = (a: number, b: number, t: number) => a + (b - a) * t;

/** Grows the shorter array by repeating its last item, so shapes with different counts can blend. */
function matchLength(value: any, reference: any): any {
  const n = reference.length;
  if (value.length === n || !value.length) return value;
  const out = Array.prototype.slice.call(value, 0, n);
  while (out.length < n) out.push(isArrayLike(value[0]) ? Array.prototype.slice.call(value[value.length - 1]) : value[value.length - 1]);
  return out;
}

class Track {
  frames: Frame[] = [];
  kind: T;
  finished = false;
  private last = 0;
  constructor(readonly name: string) {}

  add(percent: number, value: any, easing?: any) {
    const at = this.frames.findIndex(f => f.percent > percent);
    const frame = { percent, value, easing: resolveEasing(easing), curve: easing };
    if (at < 0) this.frames.push(frame); else this.frames.splice(at, 0, frame);
  }

  prepare(maxTime: number, lengthOf: (percent: number) => number) {
    this.frames.sort((a, b) => a.percent - b.percent);
    for (const f of this.frames) f.percent = maxTime ? lengthOf(f.percent) / maxTime : 0;
    const kinds = this.frames.map(f => kindOf(f.value));
    this.kind = kinds.every(k => k === kinds[0]) ? kinds[0]
      : kinds.every(k => k === T.Color || k === T.Gradient) ? T.Gradient : T.Discrete;
    const final = this.frames[this.frames.length - 1];
    for (const f of this.frames) {
      if (this.kind === T.Color) f.value = color.parse(f.value);
      else if (this.kind === T.Number) f.value = +f.value;
      else if (this.kind === T.Array1 || this.kind === T.Array2) f.value = matchLength(f.value, final.value);
      else if (this.kind === T.Gradient) {
        const source = isGradient(f.value) ? f.value : { ...this.frames.find(o => isGradient(o.value)).value, solid: f.value };
        f.value = { ...source, colorStops: source.colorStops.map((s: any) => ({ offset: s.offset, rgba: color.parse(source.solid || s.color) || [0, 0, 0, 0] })) };
      }
    }
  }

  step(target: any, percent: number) {
    const frames = this.frames, n = frames.length;
    if (!n) return;
    let i = this.last;
    if (percent < frames[i].percent) i = 0;
    while (i < n - 1 && frames[i + 1].percent <= percent) i++;
    if (i > n - 2) i = Math.max(n - 2, 0);
    this.last = i;
    const from = frames[i], to = frames[i + 1] || from;
    const span = to.percent - from.percent;
    let w = span === 0 ? 1 : Math.min(Math.max((percent - from.percent) / span, 0), 1);
    if (to.easing) w = to.easing(w);
    target[this.name] = this.blend(target[this.name], from.value, to.value, w);
  }

  private blend(current: any, a: any, b: any, w: number): any {
    switch (this.kind) {
      case T.Number: return w === 1 ? b : a + (b - a) * w;
      case T.Array1: {
        const n = b.length;
        const out = current && current !== a && current !== b && current.length === n ? current : new Array(n);
        for (let i = 0; i < n; i++) out[i] = lerp(a[i], b[i], w);
        return out;
      }
      case T.Array2: return Array.prototype.map.call(b, (row: any, i: number) => {
        const from = a[i] || row;
        return Array.prototype.map.call(row, (v: number, j: number) => lerp(from[j], v, w));
      });
      case T.Color: return rgbaText(a, b, w);
      case T.Gradient: {
        if (a.colorStops.length !== b.colorStops.length || a.type !== b.type) return textStops(w < 1 ? a : b);
        const out = { ...b, x: num(a.x, b.x, w), y: num(a.y, b.y, w), x2: num(a.x2, b.x2, w), y2: num(a.y2, b.y2, w), r: num(a.r, b.r, w) };
        delete out.solid;
        out.colorStops = b.colorStops.map((s: any, i: number) => ({ offset: lerp(a.colorStops[i].offset, s.offset, w), color: rgbaText(a.colorStops[i].rgba, s.rgba, w) }));
        return out;
      }
      default: return w < 1 ? a : b;
    }
  }
  /** The value this track ends on, in the form options use. */
  finalValue() {
    const f = this.frames[this.frames.length - 1];
    return this.kind === T.Color ? rgbaText(f.value, f.value, 1) : this.kind === T.Gradient ? textStops(f.value) : f.value;
  }
}
const num = (a: any, b: any, w: number) => typeof a === 'number' && typeof b === 'number' ? lerp(a, b, w) : b;
const rgbaText = (a: number[], b: number[], w: number) =>
  `rgba(${Math.floor(lerp(a[0], b[0], w))},${Math.floor(lerp(a[1], b[1], w))},${Math.floor(lerp(a[2], b[2], w))},${lerp(a[3], b[3], w)})`;
const textStops = (g: any) => ({ ...g, colorStops: g.colorStops.map((s: any) => ({ offset: s.offset, color: rgbaText(s.rgba, s.rgba, 1) })) });

export class Animator {
  targetName: string;
  scope: string;
  /** What properties count as while they are not set. */
  defaults: Record<string, any>;
  /** Set on state transitions so that stopping an update animation leaves them alone. */
  fromState = false;
  private tracks = new Map<string, Track>();
  private maxTime = 0;
  private delayMs = 0;
  private easingFn: Easing;
  /** As it was given: a name or a function. */
  easing: any;
  private startAt: number = null;
  private pausedAt: number = null;
  private started = false;
  private waiting = false;
  private round = 0;
  private onDuring: ((target: any, percent: number) => void)[] = [];
  private onDone: (() => void)[] = [];
  private onAborted: (() => void)[] = [];
  timeline: Timeline;

  constructor(private target: any, private loop = false, timeline?: Timeline) { this.timeline = timeline; }

  getTarget() { return this.target; }
  changeTarget(target: any) { this.target = target; }
  getLoop() { return this.loop; }
  setLoop(loop: boolean) { this.loop = loop; return this; }
  getDelay() { return this.delayMs; }
  getMaxTime() { return this.maxTime; }
  getTracks() { return Array.from(this.tracks.values()); }
  getTrack(name: string) { return this.tracks.get(name); }
  has(name: string) { const t = this.tracks.get(name); return !!t && !t.finished; }

  when(time: number, props: any, easing?: any) { return this.whenWithKeys(time, props, keys(props), easing); }
  whenWithKeys(time: number, props: any, names: string[], easing?: any) {
    this.maxTime = Math.max(this.maxTime, time);
    for (const name of names) {
      let track = this.tracks.get(name);
      if (!track) {
        const initial = this.target[name] ?? this.defaults?.[name];
        if (initial == null) { if (props[name] == null) continue; }
        this.tracks.set(name, track = new Track(name));
        if (time > 0 && initial != null) track.add(0, copyValue(initial), easing);
      }
      track.add(time, copyValue(props[name]), easing);
    }
    return this;
  }
  delay(ms: number) { this.delayMs = ms || 0; return this; }
  during(cb: (target: any, percent: number) => void) { if (cb) this.onDuring.push(cb); return this; }
  done(cb: () => void) { if (cb) this.onDone.push(cb); return this; }
  aborted(cb: () => void) { if (cb) this.onAborted.push(cb); return this; }
  duration(ms: number) { this.maxTime = ms; return this; }
  scopeTo(scope: string) { this.scope = scope; return this; }

  start(easing?: any) {
    if (this.started) return this;
    this.started = true;
    this.easing = easing;
    this.easingFn = resolveEasing(easing);
    for (const track of this.tracks.values()) track.prepare(this.maxTime, time => time);
    if (!this.tracks.size && !this.onDone.length && !this.onDuring.length) return this;
    this.timeline?.add(this);
    return this;
  }
  pause() { this.pausedAt = this.timeline ? this.timeline.now : 0; }
  resume() { if (this.pausedAt != null) { if (this.startAt != null) this.startAt += this.timeline.now - this.pausedAt; this.pausedAt = null; } }
  isPaused() { return this.pausedAt != null; }

  /** Advances to `now`; returns true once finished. */
  step(now: number): boolean {
    if (this.pausedAt != null) return false;
    if (this.startAt == null) this.startAt = now + this.delayMs;
    const life = this.maxTime;
    const elapsed = now - this.startAt;
    if (elapsed < 0) {
      // Elements may already hold their final values; while waiting they show the first frame.
      if (!this.waiting) this.apply(0);
      this.waiting = true;
      return false;
    }
    const passed = life ? elapsed / life : 1, round = Math.floor(passed);
    // The last frame of a round always shows its end.
    const ended = this.loop && life ? round > this.round : passed >= 1;
    this.round = round;
    this.apply(ended ? 1 : passed % 1);
    return ended && !this.loop;
  }
  private apply(percent: number) {
    const p = this.easingFn ? this.easingFn(percent) : percent;
    for (const track of this.tracks.values()) if (!track.finished) track.step(this.target, p);
    for (const cb of this.onDuring) cb(this.target, p);
  }
  /** Shows how it will end, while it stays there. */
  showEnd() { if (!this.loop) this.apply(1); }
  /** Called by the timeline when the last frame was shown. */
  finish() { this.timeline?.remove(this); for (const cb of this.onDone.splice(0)) cb(); }

  stop(forwardToLast?: boolean) {
    if (!this.started) return;
    if (forwardToLast) this.apply(1);
    this.started = false;
    this.timeline?.remove(this);
    if (forwardToLast) for (const cb of this.onDone.splice(0)) cb();
    else for (const cb of this.onAborted.splice(0)) cb();
  }
  /** Ends single properties. Returns true when nothing is left to animate. */
  stopTracks(names: string[], forwardToLast?: boolean): boolean {
    if (!this.started) return true;
    for (const name of names) {
      const track = this.tracks.get(name);
      if (track && !track.finished) {
        if (forwardToLast) track.step(this.target, 1);
        track.finished = true;
      }
    }
    if (!this.tracks.size || this.getTracks().some(t => !t.finished)) return false;
    this.started = false;
    this.timeline?.remove(this);
    for (const cb of this.onAborted.splice(0)) cb();
    return true;
  }
  names() { return Array.from(this.tracks.keys()); }
  /** Where its keyframes are, as shares of its duration, and the easings that lead to them. */
  marks(): [number, any][] { return this.getTracks().filter(t => !t.finished).flatMap(t => t.frames.map(({ percent, curve }): [number, any] => [percent, curve])); }
  /** Its values after a share of its duration, without its own easing. */
  valuesAt(percent: number, out: any = {}): any { for (const t of this.tracks.values()) if (!t.finished) t.step(out, percent); return out; }
  /** Writes where every running property will end. */
  saveTo(target: any) { for (const t of this.tracks.values()) if (!t.finished) target[t.name] = t.finalValue(); }
}
export const copyValue = (value: any): any => isArrayLike(value) ? (isArrayLike(value[0]) ? Array.prototype.map.call(value, (row: any) => Array.prototype.slice.call(row)) : Array.prototype.slice.call(value)) : value;

const raf: (cb: (t: number) => void) => any = (globalThis as any).requestAnimationFrame?.bind(globalThis) || ((cb: any) => setTimeout(cb, 16));

/** Runs every animator of one chart from a single frame callback. */
export class Timeline {
  now = 0;
  private items = new Set<Animator>();
  private running = false;
  private offset = 0;
  private pausedAt: number = null;
  /** Clips of other libraries' animators (zrender's, as echarts-gl brings its own). */
  private clips = new Set<any>();
  private watchers: [Function, any][] = [];
  /** Keeps the frames coming while nothing moves. */
  sleepless = false;
  /** Without a screen there are no frames. */
  constructor(private onFrame: (delta: number) => void, private idle = false) {}

  /** `'frame'` is the only event: listeners get the time since the last one. */
  on(name: string, fn: Function, context?: any) { if (name === 'frame' && fn) { this.watchers.push([fn, context]); this.wake(); } return this; }
  off(name?: string, fn?: Function) { this.watchers = fn ? this.watchers.filter(w => w[0] !== fn) : []; return this; }
  trigger(name: string, delta: number) { if (name === 'frame') for (const [fn, context] of this.watchers.slice()) fn.call(context || this, delta); return this; }
  addClip(clip: any) { clip.animation = this; this.clips.add(clip); this.wake(); }
  removeClip(clip: any) { clip.animation = null; this.clips.delete(clip); }
  addAnimator(item: any) {
    if (item instanceof Animator) { this.add(item); return; }
    item.animation = this;
    const clip = item.getClip?.();
    if (clip) this.addClip(clip);
  }
  removeAnimator(item: any) {
    if (item instanceof Animator) { this.remove(item); return; }
    const clip = item.getClip?.();
    if (clip) this.removeClip(clip);
    item.animation = null;
  }

  add(item: Animator) {
    item.timeline = this;
    this.items.add(item);
    this.wake();
  }
  remove(item: Animator) { this.items.delete(item); }
  animate(target: any, options?: { loop?: boolean }) { return new Animator(target, options?.loop, this); }
  get size() { return this.items.size; }
  private time() { return (typeof performance !== 'undefined' ? performance.now() : Date.now()) - this.offset; }

  wake() {
    if (this.running || this.idle) return;
    this.running = true;
    this.now = this.time();
    raf(() => this.frame());
  }
  private frame() {
    this.running = false;
    const last = this.now;
    if (this.pausedAt == null) this.update();
    this.onFrame(this.now - last);
    if ((this.items.size || this.clips.size || this.sleepless) && this.pausedAt == null) this.wake();
  }
  update() {
    const last = this.now;
    this.now = this.time();
    for (const clip of this.clips) if (clip.step(this.now, this.now - last)) { clip.ondestroy?.(); this.removeClip(clip); }
    const finished: Animator[] = [];
    for (const item of this.items) if (item.step(this.now)) finished.push(item);
    for (const item of finished) if (this.items.has(item)) item.finish();
  }
  showEnd() { for (const item of Array.from(this.items)) item.showEnd(); }
  finishAll() { for (const item of Array.from(this.items)) if (!item.getLoop()) item.stop(true); }
  start() { this.wake(); }
  stop() { this.clear(); this.sleepless = false; }
  pause() { if (this.pausedAt == null) this.pausedAt = this.time(); }
  resume() { if (this.pausedAt != null) { this.offset += this.time() - this.pausedAt; this.pausedAt = null; this.wake(); } }
  clear() { this.items.clear(); this.clips.clear(); }
  isFinished() { return !this.items.size && !this.clips.size; }
}
