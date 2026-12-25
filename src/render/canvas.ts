// Canvas painter: one canvas per zlevel, repainted only when something on it changed.
import { isArray, isGradient, isString, logError } from '../util/util.ts';
import { isPlaced, matrix, type Mat } from './geom.ts';
import { isImageReady, loadImage } from './shapes.ts';
import { SparsePen } from './path.ts';
import { DEFAULT_FONT, platform } from './text.ts';

export function lineDash(style: any, scale = 1): number[] {
  const w = style.lineWidth ?? 1, type = style.lineDash;
  if (!type || type === 'solid' || !(w > 0)) return null;
  const dash = type === 'dashed' ? [4 * w, 2 * w] : type === 'dotted' ? [w] : typeof type === 'number' ? [type] : isArray(type) ? type : null;
  return dash && scale !== 1 ? dash.map((v: number) => v / scale) : dash;
}

const finite = (v: number, fallback: number) => isFinite(v) ? v : fallback;
export function canvasGradient(ctx: CanvasRenderingContext2D, g: any, rect: any) {
  let gradient: CanvasGradient;
  if (g.type === 'radial') {
    let x = g.x ?? 0.5, y = g.y ?? 0.5, r = g.r ?? 0.5;
    if (!g.global) { x = x * rect.width + rect.x; y = y * rect.height + rect.y; r *= Math.min(rect.width, rect.height); }
    gradient = ctx.createRadialGradient(finite(x, 0.5), finite(y, 0.5), 0, finite(x, 0.5), finite(y, 0.5), r >= 0 && isFinite(r) ? r : 0.5);
  } else {
    let x = g.x ?? 0, x2 = g.x2 ?? 1, y = g.y ?? 0, y2 = g.y2 ?? 0;
    if (!g.global) { x = x * rect.width + rect.x; x2 = x2 * rect.width + rect.x; y = y * rect.height + rect.y; y2 = y2 * rect.height + rect.y; }
    gradient = ctx.createLinearGradient(finite(x, 0), finite(y, 0), finite(x2, 1), finite(y2, 0));
  }
  for (const stop of g.colorStops) gradient.addColorStop(Math.min(Math.max(stop.offset, 0), 1), stop.color);
  return gradient;
}
function canvasPattern(ctx: CanvasRenderingContext2D, p: any, el: any): any {
  const image = loadImage(p.image, () => el.markRedraw());
  if (!isImageReady(image)) return null;
  const pattern = ctx.createPattern(image, p.repeat || 'repeat');
  if (pattern?.setTransform && typeof DOMMatrix === 'function') {
    const m = new DOMMatrix();
    m.translateSelf(p.x || 0, p.y || 0);
    m.rotateSelf(0, 0, (p.rotation || 0) * 180 / Math.PI);
    m.scaleSelf(p.scaleX || 1, p.scaleY || 1);
    pattern.setTransform(m);
  }
  return pattern;
}
function paintStyle(ctx: CanvasRenderingContext2D, value: any, el: any): any {
  if (isString(value)) return value;
  if (isGradient(value)) {
    const rect = el.getBoundingRect();
    const memo = el.__gradient;
    if (memo && memo.source === value && memo.ctx === ctx && memo.x === rect.x && memo.y === rect.y && memo.w === rect.width && memo.h === rect.height) return memo.result;
    const result = canvasGradient(ctx, value, rect);
    el.__gradient = { source: value, ctx, x: rect.x, y: rect.y, w: rect.width, h: rect.height, result };
    return result;
  }
  return value?.image ? canvasPattern(ctx, value, el) : value;
}

/** Sharp corners of letters would grow spikes. */
export const TEXT_MITER = 2;
const IDENTITY = matrix.create();

/** A canvas that is painted on. It remembers what the context is set to, since setting it to the same again takes time. */
class Brush {
  /** What the picture is cut to at the moment, and whether there is something to undo for it. */
  clips: any[] = null;
  clipped = false;
  private a = NaN; private b = NaN; private c = NaN; private d = NaN; private e = NaN; private f = NaN;
  private alpha = NaN; private blend: string = null;
  private shaded: boolean = null; private blur = NaN; private dx = NaN; private dy = NaN; private shade: any = null;
  private fillStyle: any = null; private strokeStyle: any = null;
  private width = NaN; private cap: string = null; private join: string = null; private miter = NaN; private dash: string = null; private dashOffset = NaN;
  private font: string = null; private align: string = null; private baseline: string = null;
  constructor(readonly ctx: any, readonly dpr: number, readonly right: number, readonly bottom: number) {}
  /** To be called when the context has gone back to an earlier state. */
  forget() {
    this.a = this.alpha = this.blur = this.dx = this.dy = this.width = this.miter = this.dashOffset = NaN;
    this.blend = this.shaded = this.shade = this.fillStyle = this.strokeStyle = this.cap = this.join = this.dash = this.font = this.align = this.baseline = null;
  }
  place(m: Mat) {
    if (!m) m = IDENTITY;
    const a = m[0], b = m[1], c = m[2], d = m[3], e = m[4], f = m[5], k = this.dpr;
    if (this.a === a && this.b === b && this.c === c && this.d === d && this.e === e && this.f === f) return;
    this.ctx.setTransform(k * a, k * b, k * c, k * d, k * e, k * f);
    this.a = a; this.b = b; this.c = c; this.d = d; this.e = e; this.f = f;
  }
  fade(alpha: number) { if (this.alpha !== alpha) this.ctx.globalAlpha = this.alpha = alpha; }
  /** What applies to all of an element. */
  dip(s: any) {
    const { ctx, dpr } = this, blend = s.blend || 'source-over', blur = s.shadowBlur || 0, dx = s.shadowOffsetX || 0, dy = s.shadowOffsetY || 0;
    this.fade(s.opacity ?? 1);
    if (this.blend !== blend) ctx.globalCompositeOperation = this.blend = blend;
    if (blur || dx || dy) {
      const shade = s.shadowColor || '#000';
      if (this.blur !== blur) { this.blur = blur; ctx.shadowBlur = blur * dpr; }
      if (this.dx !== dx) { this.dx = dx; ctx.shadowOffsetX = dx * dpr; }
      if (this.dy !== dy) { this.dy = dy; ctx.shadowOffsetY = dy * dpr; }
      if (this.shade !== shade) ctx.shadowColor = this.shade = shade;
      this.shaded = true;
    } else if (this.shaded !== false) {
      ctx.shadowBlur = ctx.shadowOffsetX = ctx.shadowOffsetY = this.blur = this.dx = this.dy = 0;
      this.shaded = false;
    }
  }
  setFill(value: any) { if (this.fillStyle !== value) this.ctx.fillStyle = this.fillStyle = value; }
  /** `scale` is what the canvas enlarges the line by and should not. */
  setStroke(value: any, s: any, scale = 1, miterLimit = 10) {
    const { ctx } = this, width = (s.lineWidth ?? 1) / scale, cap = s.lineCap || 'butt', join = s.lineJoin || 'miter', miter = s.miterLimit || miterLimit;
    if (this.strokeStyle !== value) ctx.strokeStyle = this.strokeStyle = value;
    if (this.width !== width) ctx.lineWidth = this.width = width;
    if (this.cap !== cap) ctx.lineCap = this.cap = cap;
    if (this.join !== join) ctx.lineJoin = this.join = join;
    if (this.miter !== miter) ctx.miterLimit = this.miter = miter;
    const dash = s.lineDash ? lineDash(s, scale) : null, key = dash ? dash.join() : '';
    if (this.dash !== key) { this.dash = key; ctx.setLineDash(dash || []); }
    if (!dash) return;
    const offset = (s.lineDashOffset || 0) / scale;
    if (this.dashOffset !== offset) ctx.lineDashOffset = this.dashOffset = offset;
  }
  setFont(font: string, align: string, baseline: string) {
    const { ctx } = this;
    if (this.font !== font) ctx.font = this.font = font;
    if (this.align !== align) ctx.textAlign = this.align = align;
    if (this.baseline !== baseline) ctx.textBaseline = this.baseline = baseline;
  }
}

function sameClips(a: any[], b: any[]) {
  if (a === b || (!a?.length && !b?.length)) return true;
  return !!a && !!b && a.length === b.length && a.every((c, i) => c === b[i]);
}

function tracePath({ ctx, dpr }: Brush, el: any) {
  const skip = el.segmentIgnoreThreshold;
  ctx.beginPath();
  if (!skip) { el.buildPath(ctx, el.shape, false); return; }
  const [sx, sy] = el.getGlobalScale(), pen = new SparsePen(ctx, Math.abs(skip / dpr / sx) || 0, Math.abs(skip / dpr / sy) || 0);
  el.buildPath(pen, el.shape, false);
  pen.flush();
}
function fillPath(brush: Brush, el: any, fill: any) {
  const { ctx } = brush, { style: s } = el;
  brush.fade((s.opacity ?? 1) * (s.fillOpacity ?? 1));
  if (fill) { brush.setFill(fill); ctx.fill(); }
  const pattern = s.decal && (fill || el.hasFill()) && canvasPattern(ctx, s.decal, el);
  if (pattern) { brush.setFill(pattern); ctx.fill(); }
}
function strokePath(brush: Brush, el: any, partial: boolean) {
  const { ctx } = brush, { style: s } = el;
  brush.fade((s.opacity ?? 1) * (s.strokeOpacity ?? 1));
  if (partial) {
    ctx.beginPath();
    el.getPath().setScale(el.getLineScale()).rebuildPath(ctx, s.strokePercent);
  }
  ctx.stroke();
}
function brushPath(brush: Brush, el: any) {
  const { ctx } = brush, s = el.style, fill = el.hasFill() && s.fillOpacity !== 0 ? paintStyle(ctx, el.getFill(), el) : null, stroke = el.hasStroke() ? paintStyle(ctx, s.stroke, el) : null;
  if (!fill && !stroke && !s.decal) return;
  brush.dip(s);
  const partial = stroke && s.strokePercent != null && s.strokePercent < 1, below = stroke && s.strokeFirst;
  if (stroke) brush.setStroke(stroke, s, s.strokeNoScale ? el.getLineScale() || 1 : 1);
  tracePath(brush, el);
  if (below) {
    strokePath(brush, el, partial);
    if (partial) tracePath(brush, el);
  }
  if (fill || s.decal) fillPath(brush, el, fill);
  if (stroke && !below) strokePath(brush, el, partial);
}
function brushImage(brush: Brush, el: any) {
  const { ctx } = brush, s = el.style;
  const image = el.__image = loadImage(s.image, img => { el.__image = img; el._rect = null; el.onload?.(img); el.markRedraw(); });
  if (!isImageReady(image)) return;
  brush.dip(s);
  const x = s.x || 0, y = s.y || 0, w = el.getWidth(), h = el.getHeight();
  if (s.r) { ctx.save(); ctx.beginPath(); ctx.roundRect?.(x, y, w, h, s.r); ctx.clip(); }
  if (s.sWidth && s.sHeight) ctx.drawImage(image, s.sx || 0, s.sy || 0, s.sWidth, s.sHeight, x, y, w, h);
  else if (s.sx && s.sy) ctx.drawImage(image, s.sx, s.sy, w - s.sx, h - s.sy, x, y, w, h);
  else ctx.drawImage(image, x, y, w, h);
  if (s.r) ctx.restore();
}
function brushText(brush: Brush, el: any) {
  const { ctx } = brush, s = el.style, text = s.text == null ? '' : s.text + '', x = s.x || 0, y = s.y || 0;
  if (!text) return;
  brush.dip(s);
  brush.setFont(s.font || DEFAULT_FONT, s.textAlign || 'left', s.textBaseline || 'alphabetic');
  const stroke = () => {
    if (!el.hasStroke()) return;
    brush.setStroke(s.stroke, s, 1, TEXT_MITER);
    brush.fade((s.opacity ?? 1) * (s.strokeOpacity ?? 1));
    ctx.strokeText(text, x, y);
  };
  if (s.strokeFirst) stroke();
  if (el.hasFill()) {
    brush.setFill(s.fill);
    brush.fade((s.opacity ?? 1) * (s.fillOpacity ?? 1));
    ctx.fillText(text, x, y);
  }
  if (!s.strokeFirst) stroke();
}

function isVisible(el: any, right: number, bottom: number): boolean {
  if (el.invisible || el.style.opacity === 0) return false;
  const m = el.transform;
  if (m) {
    // Whatever is in a group that is squeezed to nothing has no area either.
    const p = m[0] * m[3], q = m[1] * m[2];
    if (Math.abs(p - q) <= 1e-12 * (Math.abs(p) + Math.abs(q)) || !isPlaced(m)) return false;
  }
  // Most elements that may be out of sight have their origin in it, which is quicker to see.
  if (el.culling && right && !(m && m[4] >= 0 && m[5] >= 0 && m[4] <= right && m[5] <= bottom)) {
    const r = el.getPaintRect();
    if (r.x > right || r.y > bottom || r.x + r.width < 0 || r.y + r.height < 0) return false;
  }
  return true;
}

function paint(brush: Brush, el: any) {
  el.__dirty &= ~1;
  if (!isVisible(el, brush.right, brush.bottom)) return;
  const { ctx } = brush, clips = el.__clipPaths;
  if (!sameClips(clips, brush.clips)) {
    if (brush.clipped) { ctx.restore(); brush.forget(); brush.clipped = false; }
    brush.clips = clips;
    if (clips?.length) {
      ctx.save();
      brush.clipped = true;
      for (const clip of clips) {
        brush.place(clip.transform);
        ctx.beginPath();
        clip.buildPath(ctx, clip.shape, false);
        ctx.clip();
      }
    }
  }
  brush.place(el.transform);
  if (el.paint) {
    ctx.save();
    brush.dip(el.style);
    el.paint(ctx, brush.dpr, brush.right, brush.bottom);
    ctx.restore();
    brush.forget();
  } else if (el.type === 'image') brushImage(brush, el);
  else if (el.type === 'tspan') brushText(brush, el);
  else if (el.buildPath) brushPath(brush, el);
}
export function paintList(ctx: any, list: Iterable<any>, dpr: number, width: number, height: number) {
  const brush = new Brush(ctx, dpr, width, height);
  ctx.save();
  for (const el of list) paint(brush, el);
  if (brush.clipped) ctx.restore();
  ctx.restore();
}
/** Draws one element by itself. */
export const brushSingle = (ctx: any, el: any, dpr = 1, width = 0, height = 0) => paintList(ctx, [el], dpr, width, height);

export class Layer {
  dom: HTMLCanvasElement; ctx: any; id: any; zlevel: number; width: number; height: number; dpr: number;
  motionBlur = false; lastFrameAlpha = 0.7; clearColor: any = 0; config: any = {};
  virtual = false; list: any[] = []; dirty = true; incremental = false;
  private back: any;
  constructor(id: any, width: number, height: number, dpr: number, canvas?: any) {
    this.id = id;
    this.dpr = dpr;
    this.dom = canvas || platform.createCanvas();
    const style = this.dom.style;
    if (style && !canvas) {
      style.cssText = `position:absolute;left:0;top:0;width:${width}px;height:${height}px;user-select:none;-webkit-user-select:none;padding:0;margin:0;border-width:0;-webkit-tap-highlight-color:rgba(0,0,0,0)`;
      this.dom.setAttribute?.('data-zr-dom-id', 'zr_' + id);
    }
    this.resize(width, height);
  }
  resize(width: number, height: number) {
    this.width = width; this.height = height;
    this.dom.width = Math.round(width * this.dpr); this.dom.height = Math.round(height * this.dpr);
    if (this.dom.style && this.id !== 'single') { this.dom.style.width = width + 'px'; this.dom.style.height = height + 'px'; }
    this.ctx = this.dom.getContext('2d');
    this.back = null;
    this.dirty = true;
  }
  /** Moving trails keep a fading copy of the last frame unless `all` is set. */
  clear(all?: boolean, color?: any) {
    const { ctx, dom } = this;
    let back: any;
    if (this.motionBlur && !all && dom.width) {
      back = this.back || (this.back = Object.assign(platform.createCanvas(), { width: dom.width, height: dom.height }));
      const b = back.getContext('2d');
      b.globalCompositeOperation = 'copy';
      b.drawImage(dom, 0, 0);
    }
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.globalAlpha = 1;
    ctx.globalCompositeOperation = 'source-over';
    ctx.clearRect(0, 0, dom.width, dom.height);
    color = this.clearColor || color;
    if (color && color !== 'transparent') paintBackground(ctx, color, dom.width, dom.height, this.dpr, () => { this.dirty = true; });
    if (back) { ctx.save(); ctx.globalAlpha = this.lastFrameAlpha; ctx.drawImage(back, 0, 0); ctx.restore(); }
  }
}
function paintBackground(ctx: any, color: any, w: number, h: number, dpr: number, retry: () => void) {
  ctx.save();
  let fill = color;
  if (isGradient(color)) fill = canvasGradient(ctx, color, { x: 0, y: 0, width: w, height: h });
  else if (color.image) {
    fill = canvasPattern(ctx, { ...color, scaleX: (color.scaleX || 1) * dpr, scaleY: (color.scaleY || 1) * dpr }, { markRedraw: retry });
    if (!fill) { ctx.restore(); return; }
  }
  ctx.fillStyle = fill;
  ctx.fillRect(0, 0, w, h);
  ctx.restore();
}

export class CanvasPainter {
  type = 'canvas';
  dpr: number;
  private layers = new Map<number, Layer>();
  /** Layers of extensions such as echarts-gl, lowest first; ours lie above them where both share a level. */
  private guests: { zlevel: number, layer: any }[] = [];
  private configs: Record<number, any> = {};
  private domRoot: HTMLElement;
  private single: Layer;
  private background: any;
  private width: number; private height: number;

  constructor(public root: any, private stage: any, private opts: any) {
    this.dpr = opts.devicePixelRatio || (typeof window !== 'undefined' && window.devicePixelRatio) || 1;
    if (root?.nodeName?.toUpperCase() === 'CANVAS' || (root && !root.style && root.getContext)) {
      this.width = opts.width ?? root.width; this.height = opts.height ?? root.height;
      this.single = new Layer('single', this.width, this.height, this.dpr, root);
      this.single.zlevel = 0;
      this.layers.set(0, this.single);
      return;
    }
    this.width = measure(root, 'width', opts); this.height = measure(root, 'height', opts);
    if (root) {
      root.innerHTML = '';
      this.domRoot = document.createElement('div');
      this.domRoot.style.cssText = `position:relative;width:${this.width}px;height:${this.height}px;padding:0;margin:0;border-width:0`;
      root.appendChild(this.domRoot);
    }
  }
  getType() { return 'canvas'; }
  isSingleCanvas() { return !!this.single; }
  getViewportRoot(): any { return this.single ? this.single.dom : this.domRoot; }
  getWidth() { return this.width; }
  getHeight() { return this.height; }
  getLayer(zlevel = 0): Layer {
    if (this.single) return this.single;
    let layer = this.layers.get(zlevel);
    if (!layer) {
      layer = new Layer(zlevel, this.width, this.height, this.dpr);
      layer.zlevel = zlevel;
      if (this.configs[zlevel]) Object.assign(layer, this.configs[zlevel]);
      this.layers.set(zlevel, layer);
      this.place(layer.dom, zlevel + 0.5);
    }
    return layer;
  }
  private place(dom: any, rank: number) {
    if (!this.domRoot) return;
    let above: any = null, best = Infinity;
    const look = (other: any, r: number) => { if (r > rank && r < best) { best = r; above = other; } };
    for (const [z, layer] of this.layers) look(layer.dom, z + 0.5);
    for (const { zlevel, layer } of this.guests) if (!layer.virtual) look(layer.dom, zlevel);
    this.domRoot.insertBefore(dom, above);
  }
  /** Takes in a layer that paints itself: `dom resize(width, height, dpr) refresh(background)`, `renderToCanvas(ctx)` for exports. */
  insertLayer(zlevel: number, layer: any) {
    if (typeof layer?.resize !== 'function' || typeof layer.refresh !== 'function') { logError(`Layer of zlevel ${zlevel} is not valid`); return; }
    if (this.guests.some(guest => guest.zlevel === zlevel)) { logError(`ZLevel ${zlevel} has been used already`); return; }
    if (!layer.virtual) this.place(layer.dom, zlevel);
    this.guests.push({ zlevel, layer });
    this.guests.sort((a, b) => a.zlevel - b.zlevel);
    if (!layer.painter) layer.painter = this;
    for (const own of this.layers.values()) own.dirty = true;
  }
  eachLayer(cb: (layer: any, zlevel: number) => void, context?: any) { this.eachBuiltinLayer(cb, context); this.eachOtherLayer(cb, context); }
  eachBuiltinLayer(cb: (layer: any, zlevel: number) => void, context?: any) { for (const [z, layer] of Array.from(this.layers)) cb.call(context, layer, z); }
  eachOtherLayer(cb: (layer: any, zlevel: number) => void, context?: any) { for (const { zlevel, layer } of this.guests.slice()) cb.call(context, layer, zlevel); }
  getLayers() { return Object.fromEntries(this.layers); }
  configLayer(zlevel: number, config: any) {
    this.configs[zlevel] = { ...this.configs[zlevel], ...config };
    const layer = this.layers.get(zlevel);
    if (layer) { Object.assign(layer, config); layer.dirty = true; }
  }
  delLayer(zlevel: number) {
    this.guests = this.guests.filter(guest => {
      if (guest.zlevel === zlevel && !guest.layer.virtual) guest.layer.dom.parentNode?.removeChild(guest.layer.dom);
      return guest.zlevel !== zlevel;
    });
  }
  setBackgroundColor(color: any) { this.background = color; for (const layer of this.layers.values()) layer.dirty = true; }

  refresh(all?: boolean) {
    const list: any[] = this.stage.storage.getDisplayList(true);
    const groups = new Map<number, any[]>();
    for (const el of list) {
      const z = this.single ? 0 : el.zlevel || 0;
      let group = groups.get(z);
      if (!group) groups.set(z, group = []);
      group.push(el);
    }
    if (!groups.has(0) && this.background && !this.layers.has(0) && !this.guests.length) this.getLayer(0);
    for (const z of groups.keys()) this.getLayer(z);
    const lowest = Math.min(...Array.from(this.layers.keys())), bottom = this.guests.findIndex(guest => !guest.layer.virtual && guest.zlevel <= lowest) === 0;
    // Virtual ones are shown through an image among the elements.
    for (const { layer } of this.guests) if (layer.virtual) { layer.refresh(null); all = true; }
    for (const [z, layer] of this.layers) {
      const next = groups.get(z) || [];
      let dirty = all || layer.dirty || next.length !== layer.list.length || (layer.motionBlur && next.length > 0);
      for (let i = 0; !dirty && i < next.length; i++) dirty = next[i] !== layer.list[i] || !!(next[i].__dirty & 1);
      layer.list = next;
      if (!dirty) continue;
      layer.dirty = false;
      layer.clear(false, z === lowest && !bottom ? this.background : null);
      paintList(layer.ctx, next, layer.dpr, this.width, this.height);
    }
    for (const { layer } of this.guests) if (!layer.virtual) layer.refresh(bottom && layer === this.guests[0].layer ? this.background : null);
    return this;
  }
  resize(width?: any, height?: any) {
    if (width != null) this.opts.width = width;
    if (height != null) this.opts.height = height;
    if (this.single) { this.width = width ?? this.width; this.height = height ?? this.height; this.single.resize(this.width, this.height); return this; }
    const root = this.domRoot;
    if (root) root.style.display = 'none';
    const w = measure(this.root, 'width', this.opts), h = measure(this.root, 'height', this.opts);
    if (root) root.style.display = '';
    const dpr = this.opts.devicePixelRatio || (typeof window !== 'undefined' && window.devicePixelRatio) || 1;
    if (w !== this.width || h !== this.height || dpr !== this.dpr) {
      this.width = w; this.height = h; this.dpr = dpr;
      if (root) { root.style.width = w + 'px'; root.style.height = h + 'px'; }
      for (const layer of this.layers.values()) { layer.dpr = dpr; layer.resize(w, h); }
      for (const { layer } of this.guests) layer.resize(w, h, dpr);
    }
    return this;
  }
  clear() { for (const layer of this.layers.values()) { layer.clear(); layer.dirty = true; } }
  dispose() { if (this.root && !this.single) this.root.innerHTML = ''; this.layers.clear(); this.guests = []; this.root = this.domRoot = null; }
  getRenderedCanvas(opts: any = {}): any {
    const dpr = opts.pixelRatio || this.dpr, canvas = platform.createCanvas();
    canvas.width = Math.round(this.width * dpr); canvas.height = Math.round(this.height * dpr);
    const ctx = canvas.getContext('2d'), color = opts.backgroundColor || this.background;
    if (color && color !== 'transparent') paintBackground(ctx, color, canvas.width, canvas.height, dpr, () => {});
    let list: any[] = this.stage.storage.getDisplayList(true);
    for (const { zlevel, layer } of this.guests) {
      if (layer.virtual) continue;
      paintList(ctx, list.filter(el => (el.zlevel || 0) < zlevel), dpr, this.width, this.height);
      list = list.filter(el => (el.zlevel || 0) >= zlevel);
      layer.renderToCanvas?.(ctx);
    }
    paintList(ctx, list, dpr, this.width, this.height);
    return canvas;
  }
  toDataURL(opts: any = {}) { return this.getRenderedCanvas(opts).toDataURL('image/' + (opts.type === 'jpg' ? 'jpeg' : opts.type || 'png'), opts.quality); }
  pathToImage() { return null as any; }
}

export function measure(root: any, dim: 'width' | 'height', opts: any): number {
  if (opts[dim] != null && opts[dim] !== 'auto') return parseFloat(opts[dim]);
  if (!root || typeof document === 'undefined') return 100;
  const client = dim === 'width' ? root.clientWidth : root.clientHeight;
  const css = document.defaultView.getComputedStyle(root), int = (v: string) => parseInt(v, 10) || 0;
  const size = client || int((css as any)[dim]) || int(root.style[dim]);
  return size - (dim === 'width' ? int(css.paddingLeft) + int(css.paddingRight) : int(css.paddingTop) + int(css.paddingBottom)) || 0;
}
