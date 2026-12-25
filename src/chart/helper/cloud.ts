// The markers of long scatter, line and similar series, drawn by the core as one: see crowd.ts.
import { isString } from '../../util/util.ts';
import { pack, premultiply } from '../../util/color.ts';
import { enableHover } from '../../core/states.ts';
import { BoundingRect } from '../../render/geom.ts';
import { PHASES, spritesOf, type Sprites } from '../../render/pixels.ts';
import { createSymbol, isBuiltinSymbol, parseSymbol, symbolSizeOf } from '../../render/symbol.ts';
import { core, scratch } from '../../wasm/core.ts';
import { Crowd, drawn, filled, hasPixels, isCrowd, looksOf, type Frame } from './crowd.ts';
import { buildSymbol, createMarker, dressMarker, growth, symbolScope, symbolScopes, type SymbolOptions, type SymbolScope } from './symbols.ts';

/** Bigger pictures of a marker, in pixels, are left to the canvas. */
const LARGEST = 96;
/** ECharts draws the markers of large series as squares below this size. */
const SQUARE = 4;

/** What makes a marker, besides its style. */
const MARK = ['symbol', 'symbolSize', 'symbolRotate', 'symbolOffset', 'symbolKeepAspect'];

export class Cloud extends Crowd {
  declare shape: { scale: number; lift: number };
  /** Sizes of the markers, if they differ. */
  private sizes: Float32Array;
  private scopeOf: (i: number) => SymbolScope;
  private options: SymbolOptions;
  private hidden: (i: number, x: number, y: number) => boolean;
  private markers = new Map<string, any>();
  private sheets = new Map<string, Sprites>();

  getDefaultShape() { return { scale: 1, lift: 0 }; }

  /**
   * Takes the visible items of `data`; false if there are none. `mute` is what ECharts calls large: markers of one colour that overlap look like one.
   * `old` is the cloud on screen, on whose work this one goes on if it has only got more items.
   */
  load(data: any, points: ArrayLike<number>, options: SymbolOptions, mute: boolean, old?: Crowd): boolean {
    const { clip, ignore } = options, own = data.ownVisuals();
    // A plain rectangle is tested faster here.
    const box = clip instanceof BoundingRect ? clip : null, left = box?.x, right = box?.x + box?.width, top = box?.y, bottom = box?.y + box?.height;
    this.hidden = (i, x, y) => (box ? x < left || x > right || y < top || y > bottom : clip && !clip.contain(x, y)) || own[i]?.symbol === 'none' || ignore?.(i);
    this.options = options;
    this.mute = mute;
    if (old instanceof Cloud && this.adds(data, old)) {
      this.before = old;
      this.sheets = old.sheets;
    }
    if (data.getVisual('symbol') === 'none' || !this.settle(data, points, this.hidden)) return false;
    this.survey();
    this.dress();
    return true;
  }
  /** Whether `data` has the same rows as an earlier cloud, at the same places and with the same look, and maybe more. */
  private adds(data: any, old: Cloud): boolean {
    const { mute, options: { clip, ignore, innerColor } } = this, before = old.options, places = data.getLayout('places');
    const sameClip = clip === before.clip || (clip instanceof BoundingRect && before.clip instanceof BoundingRect && (['x', 'y', 'width', 'height'] as const).every(key => clip[key] === (before.clip as any)[key]));
    return !!places?.key && places === old.data.getLayout('places') && sameClip && !ignore && !before.ignore && mute === old.mute && innerColor === before.innerColor
      && !data.hasItemVisual() && !old.data.hasItemVisual() && MARK.every(key => `${data.getVisual(key)}` === `${old.data.getVisual(key)}`);
  }
  /** Finds out how the markers differ from each other. */
  private survey() {
    const { data } = this, { bulk } = data, n = data.count(), base = data.getVisual('style') || {}, [bw, bh] = symbolSizeOf(data.getVisual('symbolSize'));
    let sizes: Float32Array = bulk?.symbolSize || null, lifts: Float32Array = bulk?.liftZ || null, shared = true, w = bw, h = bh;
    if (sizes) for (const size of sizes) if (size > w) w = h = size;
    this.looks = looksOf(data, (visual, i) => {
      const { symbolSize, symbolOffset, liftZ, z2 } = visual;
      let odd = visual.symbol != null || visual.symbolRotate != null || symbolOffset != null || visual.symbolKeepAspect != null;
      if (symbolSize != null) {
        const [sw, sh] = symbolSizeOf(symbolSize);
        w = Math.max(w, sw);
        h = Math.max(h, sh);
        if (sw !== sh || bw !== bh) odd = true;
        if (shared) {
          shared = false;
          sizes = sizes ? sizes.slice() : filled(new Float32Array(n), bw);
        }
        sizes[i] = sw;
      }
      if (symbolOffset != null) {
        const [dx, dy] = symbolSizeOf(symbolOffset);
        w += Math.abs(dx);
        h += Math.abs(dy);
      }
      if (liftZ || z2 != null) (lifts ||= new Float32Array(n))[i] = (z2 ?? 100) - 100 + (liftZ || 0);
      return odd;
    });
    this.sizes = sizes;
    if (lifts?.some(lift => lift !== lifts[0])) this.order = Uint32Array.from(lifts.keys()).sort((a, b) => lifts[a] - lifts[b] || a - b);
    const blur = base.shadowBlur || 0;
    // Pins and arrows stick out of their box by up to its size.
    const reach = Math.hypot(w, h) + (base.lineWidth || 2) + (blur ? blur * 2 : 0) + Math.max(Math.abs(base.shadowOffsetX || 0), Math.abs(base.shadowOffsetY || 0)) + 1;
    this.reach = [reach, reach];
  }
  /** Takes on the look the markers have in common. */
  private dress() {
    const { data } = this, marker = this.marker(), scope = symbolScope(data.hostModel), [width] = symbolSizeOf(data.getVisual('symbolSize'));
    dressMarker(marker, key => data.getVisual(key), 0, 0, this.options.innerColor);
    this.wear(marker.style);
    if (this.mute) {
      if (width < SQUARE) for (const key of ['stroke', 'shadowBlur', 'shadowColor']) this.style[key] = null;
      return;
    }
    this.buildStates = () => {
      const { emphasis, blur, select } = scope.styles();
      this.states.emphasis = { style: { ...emphasis }, shape: { scale: growth(scope.scale, marker.scaleY), lift: 1 } } as any;
      this.states.blur = { style: { ...blur } } as any;
      this.states.select = { style: { ...select } } as any;
    };
    enableHover(this, scope.focus, scope.blurScope, scope.disabled);
  }
  /** An element to draw or test markers with; without a row it looks like all of them. */
  private marker(i?: number): any {
    const { data, markers } = this, get = (key: string) => i == null ? data.getVisual(key) : data.getItemVisual(i, key);
    const square = this.mute && symbolSizeOf(get('symbolSize'))[0] < SQUARE, type = square ? 'rect' : get('symbol') || 'circle', key = `${type}|${get('symbolKeepAspect')}`;
    let el = markers.get(key);
    if (!el) markers.set(key, el = square ? createSymbol('rect', -1, -1, 2, 2) : createMarker(get));
    return el;
  }

  // ---- drawing
  protected restart() { this.sheets.clear(); }
  protected spread(): [number, number] { const { reach: [rx, ry] } = this, scale = this.shape.scale * Math.max(1, this.unit); return [rx * scale, ry * scale]; }
  /** What the size of a marker is multiplied by on the canvas. */
  private get unit(): number { return (this.options.scale ?? 1) * this.stretch; }
  /** Moves the markers, which are otherwise the same as before; `scale` is that of the options. */
  place(points: ArrayLike<number>, scale?: number) {
    this.settle(this.data, points, this.hidden);
    this.moved();
    this.resize(scale);
  }
  resize(scale: number) {
    this.options.scale = scale;
    this.dirtyShape();
  }
  protected blends(mode: string) { return mode === 'lighter' && this.isUniform() && this.isFlat(); }
  protected isUniform() { return !this.sizes && super.isUniform(); }
  protected isUnion() { return this.mute && this.isUniform() && symbolSizeOf(this.data.getVisual('symbolSize'))[0] >= SQUARE; }

  protected draw(rows: Uint32Array, region: Frame) {
    const { looks, sizes, style } = this, uniform = this.isUniform(), flat = this.isFlat();
    if (!rows) rows = this.order;
    if (this.isUnion()) {
      // The insides of all markers are one shape, and so are their outlines.
      const parts = ['fill', 'stroke'].filter(part => isString(style[part]) && drawn(style[part]) && (part === 'fill' || style.lineWidth !== 0));
      parts.forEach((part, k) => {
        const color = pack(style[part]), sprites = this.sheet(part, { [part]: '#000', lineWidth: style.lineWidth, strokeNoScale: true });
        this.splat(this.layer(k, (color >>> 24) / 255), rows, region, sprites, color | 0xff000000, 1);
      });
      this.layers.length = parts.length;
      return;
    }
    this.layers.length = Math.min(this.layers.length, 1);
    const ctx = this.layer(), mask = { fill: '#000' };
    if (core() && !looks.odd) {
      if (uniform) {
        const sprites = flat ? this.sheet('mask', mask) : this.sheet('look', style);
        if (sprites) {
          if (flat) this.splat(ctx, rows, region, sprites, pack(style.fill), style.opacity ?? 1);
          else this.stamp(ctx, rows, region, sprites);
          return;
        }
      } else if (flat && !sizes) {
        const sprites = this.sheet('mask', mask);
        if (sprites) {
          this.tint(ctx, rows, region, sprites);
          return;
        }
      } else if (flat && this.isRound()) {
        this.discs(ctx, rows, region);
        return;
      }
    }
    this.sketch(rows, region);
  }
  private isRound() {
    const { data } = this, [w, h] = symbolSizeOf(data.getVisual('symbolSize'));
    return parseSymbol(data.getVisual('symbol')).name === 'circle' && w === h && !data.getVisual('symbolOffset');
  }
  /** Pictures of the marker all items share. */
  private sheet(name: string, style: any): Sprites {
    let sprites = this.sheets.get(name);
    if (sprites === undefined) {
      const { data } = this, scale = this.shape.scale * this.unit, marker = this.marker();
      dressMarker(marker, key => data.getVisual(key), 0, 0);
      marker.useStyle(style);
      marker.scaleX *= scale;
      marker.scaleY *= scale;
      sprites = spritesOf(marker, this.dpr, LARGEST);
      this.sheets.set(name, sprites);
    }
    return sprites;
  }
  /** One colour: the order does not matter, so the core adds up how much of it there is. */
  private splat(ctx: any, rows: Uint32Array, region: Frame, { size, pixels: look }: Sprites, color: number, opacity: number) {
    const { width, height } = region, lighter = this.style.blend === 'lighter' ? 1 : 0, across = width + size * 2, down = height + size * 2;
    scratch(alloc => {
      const field = alloc('i16', across * down), pixels = alloc('u32', width * height), mask = alloc('u8', look.length), sprite = alloc('i16', look.length), xy = this.spots(alloc, rows, region), alpha = mask.view;
      for (let i = 0; i < look.length; i++) alpha[i] = look[i] >>> 24;
      field.view.fill(0);
      core().bc_splat_increments(mask.ptr, mask.len, (color >>> 24) / 255 * opacity, lighter, sprite.ptr, sprite.len);
      core().bc_splat_points(field.ptr, field.len, across, down, size, xy.ptr, xy.len, sprite.ptr, sprite.len, size);
      core().bc_splat_resolve(field.ptr, field.len, across, size, color & 0xffffff, lighter, width, height, pixels.ptr, pixels.len);
      this.put(ctx, region, pixels);
    });
  }
  /** One look, whatever it is. */
  private stamp(ctx: any, rows: Uint32Array, region: Frame, { size, pixels: look }: Sprites) {
    const { width, height } = region;
    scratch(alloc => {
      const pixels = alloc('u32', width * height), sprite = alloc('u32', look.length), xy = this.spots(alloc, rows, region), ink = sprite.view;
      for (let i = 0; i < look.length; i++) ink[i] = premultiply(look[i]);
      pixels.view.fill(0);
      core().bc_stamp(pixels.ptr, pixels.len, width, height, xy.ptr, xy.len, sprite.ptr, sprite.len, size, PHASES);
      core().bc_unpremultiply(pixels.ptr, pixels.len);
      this.put(ctx, region, pixels);
    });
  }
  /** One shape and size in many colours. */
  private tint(ctx: any, rows: Uint32Array, region: Frame, { size, pixels: look }: Sprites) {
    const { width, height } = region;
    scratch(alloc => {
      const pixels = alloc('u32', width * height), mask = alloc('u8', look.length), xy = this.spots(alloc, rows, region), colors = this.paints(alloc, rows), alpha = mask.view;
      for (let i = 0; i < look.length; i++) alpha[i] = look[i] >>> 24;
      pixels.view.fill(0);
      core().bc_stamp_tinted(pixels.ptr, pixels.len, width, height, xy.ptr, xy.len, colors.ptr, colors.len, mask.ptr, mask.len, size, PHASES);
      core().bc_unpremultiply(pixels.ptr, pixels.len);
      this.put(ctx, region, pixels);
    });
  }
  /** Circles of many sizes. */
  private discs(ctx: any, rows: Uint32Array, region: Frame) {
    const { sizes } = this, { width, height } = region, half = this.dpr * this.shape.scale * this.unit / 2;
    scratch(alloc => {
      const pixels = alloc('u32', width * height), xy = this.spots(alloc, rows, region), colors = this.paints(alloc, rows), n = xy.len / 2, geometry = alloc('f32', n * 3), from = xy.view, to = geometry.view;
      for (let k = 0; k < n; k++) {
        to[k * 3] = from[k * 2];
        to[k * 3 + 1] = from[k * 2 + 1];
        to[k * 3 + 2] = sizes[rows ? rows[k] : k] * half;
      }
      pixels.view.fill(0);
      core().bc_discs(pixels.ptr, pixels.len, width, height, geometry.ptr, geometry.len, colors.ptr, colors.len);
      core().bc_unpremultiply(pixels.ptr, pixels.len);
      this.put(ctx, region, pixels);
    });
  }
  protected *each(rows: Uint32Array, x: number, y: number): Iterable<any> {
    const { scale } = this.shape;
    for (const el of super.each(rows, x, y)) {
      if (scale !== 1) {
        el.scaleX *= scale;
        el.scaleY *= scale;
        el.updateTransform();
      }
      yield el;
    }
  }
  protected dressed(i: number, x: number, y: number): any {
    const el = this.marker(i), { unit } = this;
    dressMarker(el, key => this.data.getItemVisual(i, key), x, y, this.options.innerColor);
    if (unit !== 1) for (const [at, middle] of [['x', x], ['y', y]] as const) el[at] = middle + (el[at] - middle) * unit;
    el.scaleX *= unit;
    el.scaleY *= unit;
    el.updateTransform();
    return el;
  }
  /** One path with all markers, for renderers without pixels. */
  buildPath(ctx: any) {
    const { data, points } = this, [w, h] = symbolSizeOf(data.getVisual('symbolSize')), el = this.marker(), { shape } = el;
    for (let i = 0; i < points.length; i += 2) {
      if (points[i] !== points[i]) continue;
      Object.assign(shape, { x: points[i] - w / 2, y: points[i + 1] - h / 2, width: w, height: h });
      el.buildPath(ctx, shape);
    }
    Object.assign(shape, { x: -1, y: -1, width: 2, height: 2 });
  }

  // ---- single markers
  protected find(x: number, y: number): number {
    if (!this.mute) return super.find(x, y);
    const [w, h] = symbolSizeOf(this.data.getVisual('symbolSize')).map(size => Math.max(size * this.unit, 4) / 2), rows = this.near(x - w, y - h, x + w, y + h);
    return rows.length ? rows[rows.length - 1] : -1;
  }
  protected build(i: number, x: number, y: number): any {
    const { data, options } = this, el = options.make ? options.make(i) : buildSymbol(data, i, x, y, (this.scopeOf ||= symbolScopes(data))(i), { ...options, still: true });
    options.made?.(el);
    return el;
  }
}
Object.assign(Cloud.prototype, { type: 'cloud' });

/** The markers of a long series as one element, none if nothing is on screen, or null if they had better be elements of their own. */
export function buildCloud(series: any, points: ArrayLike<number>, options: SymbolOptions, api: any, old?: Crowd): Cloud[] {
  const data = series.getData(), large = !!series.get('large') && data.count() >= series.get('largeThreshold'), { name } = parseSymbol(data.getVisual('symbol'));
  // Without pixels it can only be one path.
  const fits = large ? hasPixels(api) || (isBuiltinSymbol(name) && !data.hasItemVisual()) : isCrowd(series, api);
  if (!fits || name.startsWith('image://')) return null;
  const cloud = new Cloud({ z2: 100 });
  return cloud.load(data, points, options, large, old) ? [cloud.represent(series)] : [];
}
