// Text: measuring, wrapping, truncating and rich text layout. Rules follow zrender so
// label sizes, and everything placed around them, come out the same.
import { extend, isString, LRU, normalizeCssArray, retrieve2, retrieve3 } from '../util/util.ts';
import { Displayable, Element, localTransform, percent } from './element.ts';
import { BoundingRect } from './geom.ts';
import { loadImage, Rect, ZImage } from './shapes.ts';

export const DEFAULT_FONT_SIZE = 12;
export const DEFAULT_FONT_FAMILY = 'sans-serif';
export const DEFAULT_FONT = `${DEFAULT_FONT_SIZE}px ${DEFAULT_FONT_FAMILY}`;

let measurer: (text: string, font: string) => { width: number } = null;
let context: any;

function defaultMeasure(text: string, font?: string): { width: number } {
  if (context === undefined) {
    const canvas = platform.createCanvas();
    context = canvas?.getContext?.('2d') || null;
  }
  if (context) {
    const f = font || DEFAULT_FONT;
    if (context.__font !== f) context.__font = context.font = f;
    return context.measureText(text);
  }
  const match = /((?:\d+)?\.?\d*)px/.exec(font || DEFAULT_FONT);
  const size = match && +match[1] || DEFAULT_FONT_SIZE;
  let width = 0;
  if ((font || '').indexOf('mono') >= 0) width = size * text.length;
  else for (let i = 0; i < text.length; i++) width += glyphWidth(text.charCodeAt(i)) * size;
  return { width };
}
/** Widths of the characters from the space on in hundredths of an em, plus 20 (from zrender), for servers without a canvas. */
const WIDTHS = `007LLmW'55;N0500LLLLLLLLLL00NNNLzWW\\\\WQb\\0FWLg\\bWb\\WQ\\WrWWQ000CL5LLFLL0LL**F*gLLLL5F0LF\\FFF5.5N`;
const glyphWidth = (code: number) => code >= 32 && code < 127 ? (WIDTHS.charCodeAt(code - 32) - 20) / 100 : 1;

/** Hooks a host can replace, as `echarts.setPlatformAPI` allows. */
export const platform: any = {
  createCanvas: () => typeof document !== 'undefined' && document.createElement ? document.createElement('canvas')
    : typeof (globalThis as any).OffscreenCanvas !== 'undefined' ? new (globalThis as any).OffscreenCanvas(1, 1) : null,
  measureText: (text: string, font?: string) => (measurer || defaultMeasure)(text, font),
  loadImage: null,
};
export function setPlatformAPI(api: any) {
  for (const key in api) {
    if (key === 'measureText') measurer = api.measureText;
    else if (api[key]) platform[key] = api[key];
  }
  if (api.createCanvas) context = undefined;
  if (api.createCanvas || api.measureText) fonts = new LRU(100);
}

interface FontInfo { font: string; widths: LRU<number>; ascii: number[]; wide: number; letter: number }
let fonts = new LRU<FontInfo>(100);
export function fontInfo(font: string): FontInfo {
  font = font || DEFAULT_FONT;
  let info = fonts.get(font);
  if (!info) fonts.put(font, info = { font, widths: new LRU(800), ascii: null, wide: platform.measureText('国', font).width, letter: platform.measureText('a', font).width });
  return info;
}
export function measureWidth(info: FontInfo, text: string): number {
  let width = info.widths.get(text);
  if (width == null) info.widths.put(text, width = platform.measureText(text, info.font).width);
  return width;
}
function charWidth(info: FontInfo, code: number): number {
  if (code > 127) return info.wide;
  if (!info.ascii) info.ascii = Array.from({ length: 128 }, (_, i) => platform.measureText(String.fromCharCode(i), info.font).width);
  return info.ascii[code];
}
export const getWidth = (text: string, font?: string) => measureWidth(fontInfo(font), text);
export const getLineHeight = (font?: string) => fontInfo(font).wide;
export const adjustTextX = (x: number, w: number, align: string, inverse?: boolean) => align === 'right' ? x + (inverse ? w : -w) : align === 'center' ? x + (inverse ? w / 2 : -w / 2) : x;
export const adjustTextY = (y: number, h: number, align: string, inverse?: boolean) => align === 'middle' ? y + (inverse ? h / 2 : -h / 2) : align === 'bottom' ? y + (inverse ? h : -h) : y;
export function textRect(text: string, font?: string, align?: string, verticalAlign?: string): BoundingRect {
  const lines = ((text ?? '') + '').split('\n'), info = fontInfo(font);
  const h = info.wide;
  let rect: BoundingRect = null;
  for (const line of lines) {
    const lw = measureWidth(info, line);
    const box = new BoundingRect(adjustTextX(0, lw, align), adjustTextY(0, h, verticalAlign), lw, h);
    if (rect) rect.union(box); else rect = box;
  }
  return rect;
}

// ---- truncation and wrapping
interface TruncateOptions { minChar?: number; placeholder?: string; maxIterations?: number }
function prepareTruncate(width: number, font: string, ellipsis: string, options: TruncateOptions = {}) {
  ellipsis = ellipsis ?? '...';
  const info = fontInfo(font), minChar = options.minChar ?? 0;
  const container = Math.max(0, width - 1);
  let content = container;
  for (let i = 0; i < minChar && content >= info.letter; i++) content -= info.letter;
  let ellipsisWidth = measureWidth(info, ellipsis);
  if (ellipsisWidth > content) { ellipsis = ''; ellipsisWidth = 0; }
  return { info, container, content: container - ellipsisWidth, ellipsis, placeholder: options.placeholder ?? '', maxIterations: options.maxIterations ?? 2 };
}
function truncateLine(line: string, o: ReturnType<typeof prepareTruncate>): [string, boolean] {
  if (!o.container) return ['', false];
  let width = measureWidth(o.info, line);
  if (width <= o.container) return [line, false];
  for (let j = 0; ; j++) {
    if (width <= o.content || j >= o.maxIterations) { line += o.ellipsis; break; }
    let keep = 0;
    if (j === 0) { for (let w = 0; keep < line.length && w < o.content; keep++) w += charWidth(o.info, line.charCodeAt(keep)); } else if (width > 0) keep = Math.floor(line.length * o.content / width);
    line = line.substr(0, keep);
    width = measureWidth(o.info, line);
  }
  return [line === '' ? o.placeholder : line, true];
}
export function truncateText(text: any, width: number, font: string, ellipsis?: string, options?: TruncateOptions): string {
  if (!width) return '';
  const prepared = prepareTruncate(width, font, ellipsis, options);
  return (text + '').split('\n').map(line => truncateLine(line, prepared)[0]).join('\n');
}

const isLetter = (code: number) => (code >= 0x20 && code <= 0x24f) || (code >= 0x370 && code <= 0x10ff) || (code >= 0x1200 && code <= 0x13ff) || (code >= 0x1e00 && code <= 0x206f);
const isBreakable = (ch: string) => !isLetter(ch.charCodeAt(0)) || ',&?/;] '.indexOf(ch) >= 0;

function wrapText(text: string, font: string, limit: number, breakAll: boolean, used: number) {
  const info = fontInfo(font), lines: string[] = [], widths: number[] = [];
  let line = '', word = '', wordWidth = 0, width = 0;
  const push = (value: string, w: number) => { lines.push(value); widths.push(w); };
  for (let i = 0; i < text.length; i++) {
    const ch = text.charAt(i);
    if (ch === '\n') {
      if (word) { line += word; width += wordWidth; }
      push(line, width);
      line = word = ''; wordWidth = width = 0;
      continue;
    }
    const w = charWidth(info, ch.charCodeAt(0)), inWord = breakAll ? false : !isBreakable(ch);
    if ((lines.length ? 0 : used) + width + w > limit) {
      if (!width) {
        if (inWord) { push(word, wordWidth); word = ch; wordWidth = w; } else push(ch, w);
      } else if (line || word) {
        if (inWord) {
          if (!line) { line = word; word = ''; wordWidth = 0; width = wordWidth; }
          push(line, width - wordWidth);
          word += ch; wordWidth += w; line = ''; width = wordWidth;
        } else {
          if (word) { line += word; word = ''; wordWidth = 0; }
          push(line, width);
          line = ch; width = w;
        }
      }
      continue;
    }
    width += w;
    if (inWord) { word += ch; wordWidth += w; } else {
      if (word) { line += word; word = ''; wordWidth = 0; }
      line += ch;
    }
  }
  if (word) line += word;
  if (line) push(line, width);
  if (lines.length === 1) width += used;
  return { width, lines, widths };
}

function layoutPlain(text: string, style: any, outerW: number, outerH: number) {
  const { overflow, padding, font } = style;
  const padH = padding ? padding[1] + padding[3] : 0, padV = padding ? padding[0] + padding[2] : 0;
  const natural = getLineHeight(font), lineHeight = retrieve2(style.lineHeight, natural) as number;
  let truncated = false;
  let width = style.width ?? (outerW != null ? outerW - padH : null), height = style.height ?? (outerH != null ? outerH - padV : null);
  let lines: string[] = !text ? [] : width != null && (overflow === 'break' || overflow === 'breakAll') ? wrapText(text, font, width, overflow === 'breakAll', 0).lines : text.split('\n');
  let contentHeight = lines.length * lineHeight;
  if (height == null) height = contentHeight;
  if (contentHeight > height && style.lineOverflow === 'truncate') {
    const count = Math.floor(height / lineHeight);
    truncated = lines.length > count;
    lines = lines.slice(0, count);
    contentHeight = lines.length * lineHeight;
  }
  if (text && overflow === 'truncate' && width != null) {
    const o = prepareTruncate(width, font, style.ellipsis, { minChar: style.truncateMinChar, placeholder: style.placeholder });
    lines = lines.map(line => { const [out, cut] = truncateLine(line, o); truncated = truncated || cut; return out; });
  }
  const info = fontInfo(font);
  let contentWidth = 0;
  for (const line of lines) contentWidth = Math.max(measureWidth(info, line), contentWidth);
  if (width == null) width = contentWidth;
  return { lines, natural, lineHeight, contentWidth, contentHeight, outerWidth: width + padH, outerHeight: height + padV, truncated };
}

interface Token { name: string; text: string; width: number; height: number; innerHeight: number; contentWidth: number; contentHeight: number; lineHeight: number; font: string; align: string; verticalAlign: string; padding: number[]; percentWidth?: string; holder: boolean }
interface Line { tokens: Token[]; width: number; lineHeight: number }
const richOf = (rich: any, name: string) => (name && rich && Object.prototype.hasOwnProperty.call(rich, name) && rich[name]) || {};

function layoutRich(text: string, style: any, outerW: number, outerH: number, topAlign: string) {
  const lines: Line[] = [];
  const padding = style.padding, padH = padding ? padding[1] + padding[3] : 0, padV = padding ? padding[0] + padding[2] : 0;
  const block = { lines, width: 0, height: 0, outerWidth: 0, outerHeight: 0, truncated: false };
  if (!text) return block;
  const topW = style.width ?? (outerW != null ? outerW - padH : null), topH = style.height ?? (outerH != null ? outerH - padV : null);
  const { overflow } = style;
  const wrap = (overflow === 'break' || overflow === 'breakAll') && topW != null ? { width: topW, used: 0, breakAll: overflow === 'breakAll' } : null;

  const push = (value: string, name?: string) => {
    const st = richOf(style.rich, name), font = st.font || style.font, empty = value === '';
    let newLine = false, parts: string[], widths: number[];
    if (wrap) {
      const p = st.padding ? st.padding[1] + st.padding[3] : 0;
      if (st.width != null && st.width !== 'auto') {
        const w = percent(st.width, wrap.width) + p;
        if (lines.length && w + wrap.used > wrap.width) { parts = value.split('\n'); newLine = true; }
        wrap.used = w;
      } else {
        const r = wrapText(value, font, wrap.width, wrap.breakAll, wrap.used);
        wrap.used = r.width + p; widths = r.widths; parts = r.lines;
      }
    }
    parts = parts || value.split('\n');
    const info = fontInfo(font);
    parts.forEach((part, i) => {
      const token = { name, text: part, holder: !part && !empty, width: typeof st.width === 'number' ? st.width : widths ? widths[i] : measureWidth(info, part) } as Token;
      if (!i && !newLine) {
        const tokens = (lines[lines.length - 1] || (lines[0] = { tokens: [], width: 0, lineHeight: 0 })).tokens;
        if (tokens.length === 1 && tokens[0].holder) tokens[0] = token;
        else if (part || !tokens.length || empty) tokens.push(token);
      } else lines.push({ tokens: [token], width: 0, lineHeight: 0 });
    });
  };
  const pattern = /\{([a-zA-Z0-9_]+)\|([^}]*)\}/g;
  let last = 0;
  for (let m = pattern.exec(text); m; m = pattern.exec(text)) {
    if (m.index > last) push(text.substring(last, m.index));
    push(m[2], m[1]);
    last = pattern.lastIndex;
  }
  if (last < text.length) push(text.substring(last));

  let height = 0, width = 0;
  const pending: Token[] = [];
  const finish = (line: Line, w: number, h: number) => { line.width = w; line.lineHeight = h; height += h; width = Math.max(width, w); };
  outer: for (let i = 0; i < lines.length; i++) {
    const line = lines[i];
    let lineHeight = 0, lineWidth = 0;
    for (let j = 0; j < line.tokens.length; j++) {
      const token = line.tokens[j], st = richOf(style.rich, token.name), pad = token.padding = st.padding;
      const pH = pad ? pad[1] + pad[3] : 0, font = token.font = st.font || style.font, info = fontInfo(font);
      token.contentHeight = info.wide;
      token.innerHeight = token.height = retrieve2(st.height, token.contentHeight) as number;
      if (pad) token.height += pad[0] + pad[2];
      token.lineHeight = retrieve3(st.lineHeight, style.lineHeight, token.height) as number;
      token.align = st.align || topAlign;
      token.verticalAlign = st.verticalAlign || 'middle';
      if (style.lineOverflow === 'truncate' && topH != null && height + token.lineHeight > topH) {
        const before = lines.length;
        if (j > 0) { line.tokens = line.tokens.slice(0, j); finish(line, lineWidth, lineHeight); lines.length = i + 1; } else lines.length = i;
        block.truncated = block.truncated || lines.length < before;
        break outer;
      }
      const auto = st.width == null || st.width === 'auto';
      if (isString(st.width) && st.width.endsWith('%')) {
        token.percentWidth = st.width;
        pending.push(token);
        token.contentWidth = measureWidth(info, token.text);
      } else {
        if (auto && st.backgroundColor?.image) {
          const image = loadImage(st.backgroundColor.image);
          if (image?.width) token.width = Math.max(token.width, image.width * token.height / image.height);
        }
        const remain = overflow === 'truncate' && topW != null ? topW - lineWidth : null;
        if (remain != null && remain < token.width) {
          if (!auto || remain < pH) { token.text = ''; token.width = token.contentWidth = 0; } else {
            const [out, cut] = remain - pH ? truncateLine(token.text, prepareTruncate(remain - pH, font, style.ellipsis, { minChar: style.truncateMinChar })) : ['', false];
            token.text = out as string;
            block.truncated = block.truncated || cut as boolean;
            token.width = token.contentWidth = measureWidth(info, token.text);
          }
        } else token.contentWidth = measureWidth(info, token.text);
      }
      token.width += pH;
      lineWidth += token.width;
      lineHeight = Math.max(lineHeight, token.lineHeight);
    }
    finish(line, lineWidth, lineHeight);
  }
  block.width = topW ?? width; block.height = topH ?? height;
  block.outerWidth = block.width + padH; block.outerHeight = block.height + padV;
  for (const token of pending) token.width = parseInt(token.percentWidth, 10) / 100 * block.width;
  return block;
}

/** One run of text in one font; `Text` produces them. */
export class TSpan extends Displayable {
  setBoundingRect(rect: BoundingRect) { this._rect = rect; }
  hasStroke() { const s = this.style; return s.stroke != null && s.stroke !== 'none' && s.lineWidth > 0; }
  hasFill() { const f = this.style.fill; return f != null && f !== 'none'; }
  getBoundingRect() {
    if (this._rect) return this._rect;
    const s = this.style, w = getWidth((s.text ?? '') + '', s.font), h = getLineHeight(s.font);
    return (this._rect = spanRect(s, w, h, this.hasStroke() ? s.lineWidth : 0));
  }
}
(TSpan.prototype as any).type = 'tspan';
function spanRect(s: any, w: number, h: number, lineWidth: number) {
  const rect = new BoundingRect(adjustTextX(s.x || 0, w, s.textAlign), adjustTextY(s.y || 0, h, s.textBaseline), w, h);
  return lineWidth > 0 ? rect.expand(lineWidth / 2) : rect;
}

export const parseFontSize = (size: any): string => isString(size) && /px|rem|em/.test(size) ? size : (size && !isNaN(+size)) || size === 0 ? size + 'px' : DEFAULT_FONT_SIZE + 'px';
export function makeFont(style: any): string {
  if (style.fontSize != null || style.fontFamily || style.fontWeight) {
    return `${style.fontStyle || ''} ${style.fontWeight || ''} ${parseFontSize(style.fontSize)} ${style.fontFamily || DEFAULT_FONT_FAMILY}`.trim();
  }
  return style.textFont || style.font;
}
function normalizeStyle(style: any) {
  if (!style) return;
  style.font = makeFont(style);
  const align = style.align === 'middle' ? 'center' : style.align;
  style.align = align == null || align === 'left' || align === 'right' || align === 'center' ? align : 'left';
  const valign = style.verticalAlign === 'center' ? 'middle' : style.verticalAlign;
  style.verticalAlign = valign == null || valign === 'top' || valign === 'bottom' || valign === 'middle' ? valign : 'top';
  if (style.padding) style.padding = normalizeCssArray(style.padding);
}
const strokeOf = (stroke: any, width?: number) => stroke == null || width <= 0 || stroke === 'transparent' || stroke === 'none' ? null : stroke.image || stroke.colorStops ? '#000' : stroke;
const fillOf = (fill: any) => fill == null || fill === 'none' ? null : fill.image || fill.colorStops ? '#000' : fill;
const padX = (x: number, align: string, p: number[]) => align === 'right' ? x - p[1] : align === 'center' ? x + p[3] / 2 - p[1] / 2 : x + p[3];
const hasBackground = (s: any) => !!(s.backgroundColor || s.lineHeight || (s.borderWidth && s.borderColor));
const has = (s: any, key: string) => s[key] !== undefined;

export class Text extends Displayable {
  _children: any[];
  innerTransformable: any;
  isTruncated: boolean;
  private defaultStyle: any;

  protected _init(props?: any) { this._children = []; this.defaultStyle = { fill: '#000' }; super._init(props); }
  static makeFont = makeFont;
  childrenRef() { return this._children; }
  update() {
    super.update();
    this.layout();
    for (const child of this._children) {
      child.zlevel = this.zlevel; child.z = this.z; child.z2 = this.z2; child.culling = this.culling; child.cursor = this.cursor; child.invisible = this.invisible;
      child.updateTransform();
    }
  }
  updateTransform() {
    const inner = this.innerTransformable;
    if (inner) { inner.updateTransform(); if (inner.transform) this.transform = inner.transform; else this.transform = null; this.invTransform = null; } else super.updateTransform();
  }
  getLocalTransform(m?: number[]) { return this.innerTransformable ? localTransform(this.innerTransformable, m) : super.getLocalTransform(m); }
  needLocalTransform() { return this.innerTransformable ? Element.prototype.needLocalTransform.call(this.innerTransformable) : super.needLocalTransform(); }
  getComputedTransform() {
    if (this.__hostTarget) { this.__hostTarget.getComputedTransform(); this.__hostTarget.updateInnerText(true); }
    if (this.innerTransformable) { this.updateTransform(); return this.transform; }
    return super.getComputedTransform();
  }
  setDefaultTextStyle(style: any) {
    const old = this.defaultStyle;
    style = style || { fill: '#000' };
    const a = old.overflowRect, b = style.overflowRect;
    if (old.fill === style.fill && old.stroke === style.stroke && old.autoStroke === style.autoStroke && old.align === style.align && old.verticalAlign === style.verticalAlign
      && (a === b || (a && b && a.x === b.x && a.y === b.y && a.width === b.width && a.height === b.height))) return;
    this.defaultStyle = style;
    this.__dirty |= 2;
    this._rect = null;
  }
  private layout() {
    if (!(this.__dirty & 2) && this._children.length) return;
    this._children = [];
    normalizeStyle(this.style);
    const rich = this.style.rich;
    if (rich) { for (const key in rich) normalizeStyle(rich[key]); this.layoutRichText(); } else this.layoutPlainText();
    this.__dirty &= ~2;
    this.__dirty |= 1;
  }
  protected mergeState(out: any, source: any) {
    const rich = source.rich;
    extend(out, source);
    if (rich) {
      out.rich = {};
      const base = this._normal?.style?.rich || this.style.rich || {};
      for (const key in base) out.rich[key] = { ...base[key] };
      for (const key in rich) out.rich[key] = extend(out.rich[key] || {}, rich[key]);
    }
  }
  traverse(cb: (el: any) => any, ctx?: any) { cb.call(ctx, this); }
  addSelfToZr(zr: any) { super.addSelfToZr(zr); this.__dirty |= 2; }
  getBoundingRect() {
    this.layout();
    if (!this._rect) {
      let rect: BoundingRect = null;
      for (const child of this._children) { const box = child.getBoundingRect(); if (rect) rect.union(box); else rect = box.clone(); }
      this._rect = rect || new BoundingRect(0, 0, 0, 0);
    }
    return this._rect;
  }
  private child(Ctor: any): any { const c = new Ctor(); c.parent = this; c.__zr = this.__zr; this._children.push(c); return c; }
  /** Where text may go when it has to stay within its host's rectangle. */
  private area(x: number, y: number, align: string, valign: string) {
    const o = this.defaultStyle.overflowRect;
    if (!o) return { x, y, w: null as number, h: null as number };
    const w = o.width * 2, h = o.height * 2, left = adjustTextX(x, w, align), top = adjustTextY(y, h, valign);
    const x0 = Math.max(left, o.x), y0 = Math.max(top, o.y), x1 = Math.max(x0, Math.min(left + w, o.x + o.width)), y1 = Math.max(y0, Math.min(top + h, o.y + o.height));
    return { x: adjustTextX(x0, x1 - x0, align, true), y: adjustTextY(y0, y1 - y0, valign, true), w: x1 - x0, h: y1 - y0 };
  }
  private layoutPlainText() {
    const s = this.style, d = this.defaultStyle, align = s.align || d.align || 'left', valign = s.verticalAlign || d.verticalAlign || 'top';
    const area = this.area(s.x || 0, s.y || 0, align, valign);
    const b = layoutPlain(s.text != null ? s.text + '' : '', s, area.w, area.h);
    this.isTruncated = b.truncated;
    let x = area.x, y = adjustTextY(area.y, b.contentHeight, valign);
    if (hasBackground(s)) this.background(s, s, adjustTextX(area.x, b.outerWidth, align), adjustTextY(area.y, b.outerHeight, valign), b.outerWidth, b.outerHeight);
    y += b.lineHeight / 2;
    if (s.padding) { x = padX(area.x, align, s.padding); if (valign === 'top') y += s.padding[0]; else if (valign === 'bottom') y -= s.padding[2]; }
    let auto = false, lineWidth = 0, defaultStroke = false;
    const fill = fillOf(has(s, 'fill') ? s.fill : (auto = true, d.fill));
    const stroke = strokeOf(has(s, 'stroke') ? s.stroke : !s.backgroundColor && (!d.autoStroke || auto) ? (lineWidth = 2, defaultStroke = true, d.stroke) : null);
    for (const line of b.lines) {
      const el = this.child(TSpan), t: any = el.style;
      t.text = line; t.x = x; t.y = y; t.textAlign = align; t.textBaseline = 'middle'; t.opacity = s.opacity; t.strokeFirst = true; t.font = s.font || DEFAULT_FONT;
      if (s.textShadowBlur > 0) { t.shadowBlur = s.textShadowBlur; t.shadowColor = s.textShadowColor || 'transparent'; t.shadowOffsetX = s.textShadowOffsetX || 0; t.shadowOffsetY = s.textShadowOffsetY || 0; }
      t.fill = fill; t.stroke = stroke;
      if (s.fillOpacity != null) t.fillOpacity = s.fillOpacity;
      if (stroke) { t.lineWidth = s.lineWidth || lineWidth; t.lineDash = s.lineDash; t.lineDashOffset = s.lineDashOffset || 0; }
      el.setBoundingRect(spanRect(t, b.contentWidth, b.natural, stroke && !defaultStroke ? t.lineWidth : 0));
      y += b.lineHeight;
    }
  }
  private layoutRichText() {
    const s = this.style, d = this.defaultStyle, align = s.align || d.align, valign = s.verticalAlign || d.verticalAlign;
    const area = this.area(s.x || 0, s.y || 0, align, valign);
    const b = layoutRich(s.text != null ? s.text + '' : '', s, area.w, area.h, align);
    this.isTruncated = b.truncated;
    const boxX = adjustTextX(area.x, b.outerWidth, align), boxY = adjustTextY(area.y, b.outerHeight, valign);
    const left = boxX + (s.padding ? s.padding[3] : 0), right = left + b.width;
    let top = boxY + (s.padding ? s.padding[0] : 0);
    if (hasBackground(s)) this.background(s, s, boxX, boxY, b.outerWidth, b.outerHeight);
    for (const { tokens, lineHeight, width } of b.lines) {
      let i = 0, j = tokens.length - 1, x0 = left, x1 = right, rest = width;
      for (; i < tokens.length && (!tokens[i].align || tokens[i].align === 'left'); i++) { this.place(tokens[i], lineHeight, top, x0, 'left'); rest -= tokens[i].width; x0 += tokens[i].width; }
      for (; j >= 0 && tokens[j].align === 'right'; j--) { this.place(tokens[j], lineHeight, top, x1, 'right'); rest -= tokens[j].width; x1 -= tokens[j].width; }
      x0 += (b.width - (x0 - left) - (right - x1) - rest) / 2;
      for (; i <= j; i++) { this.place(tokens[i], lineHeight, top, x0 + tokens[i].width / 2, 'center'); x0 += tokens[i].width; }
      top += lineHeight;
    }
  }
  private place(token: Token, lineHeight: number, top: number, x: number, align: string) {
    const s = this.style, d = this.defaultStyle, st = richOf(s.rich, token.name);
    let y = token.verticalAlign === 'top' ? top + token.height / 2 : token.verticalAlign === 'bottom' ? top + lineHeight - token.height / 2 : top + lineHeight / 2;
    if (!token.holder && hasBackground(st)) this.background(st, s, adjustTextX(x, token.width, align), y - token.height / 2, token.width, token.height);
    if (token.padding) { x = padX(x, align, token.padding); y -= token.height / 2 - token.padding[0] - token.innerHeight / 2; }
    const el = this.child(TSpan), t: any = el.style;
    let auto = false, lineWidth = 0, defaultStroke = false;
    const fill = fillOf(has(st, 'fill') ? st.fill : has(s, 'fill') ? s.fill : (auto = true, d.fill));
    const stroke = strokeOf(has(st, 'stroke') ? st.stroke : has(s, 'stroke') ? s.stroke : !st.backgroundColor && !s.backgroundColor && (!d.autoStroke || auto) ? (lineWidth = 2, defaultStroke = true, d.stroke) : null);
    t.text = token.text; t.x = x; t.y = y; t.textAlign = align; t.textBaseline = 'middle'; t.font = token.font || DEFAULT_FONT; t.strokeFirst = true;
    t.opacity = retrieve3(st.opacity, s.opacity, 1);
    if (st.textShadowBlur > 0 || s.textShadowBlur > 0) {
      t.shadowBlur = st.textShadowBlur || s.textShadowBlur || 0; t.shadowColor = st.textShadowColor || s.textShadowColor || 'transparent';
      t.shadowOffsetX = st.textShadowOffsetX || s.textShadowOffsetX || 0; t.shadowOffsetY = st.textShadowOffsetY || s.textShadowOffsetY || 0;
    }
    if (stroke) { t.lineWidth = retrieve3(st.lineWidth, s.lineWidth, lineWidth); t.lineDash = retrieve2(st.lineDash, s.lineDash); t.lineDashOffset = s.lineDashOffset || 0; t.stroke = stroke; }
    t.fill = fill;
    el.setBoundingRect(spanRect(t, token.contentWidth, token.contentHeight, stroke && !defaultStroke ? t.lineWidth : 0));
  }
  private background(s: any, top: any, x: number, y: number, width: number, height: number) {
    const color = s.backgroundColor, image = color?.image, border = s.borderWidth && s.borderColor;
    let rect: any, picture: any;
    if ((color && !image) || s.lineHeight || border) {
      rect = this.child(Rect);
      rect.style.fill = null;
      rect.shape = { x, y, width, height, r: s.borderRadius };
    }
    if (color && !image) { rect.style.fill = color; rect.style.fillOpacity = s.fillOpacity ?? 1; } else if (image) {
      picture = this.child(ZImage);
      picture.onload = () => this.dirtyStyle();
      extend(picture.style, { image, x, y, width, height });
    }
    if (border) {
      extend(rect.style, { lineWidth: s.borderWidth, stroke: s.borderColor, strokeOpacity: s.strokeOpacity ?? 1, lineDash: s.borderDash, lineDashOffset: s.borderDashOffset || 0 });
      rect.strokeContainThreshold = 0;
      if (rect.style.fill != null && rect.style.fill !== 'none') { rect.style.strokeFirst = true; rect.style.lineWidth *= 2; }
    }
    extend((rect || picture).style, { shadowBlur: s.shadowBlur || 0, shadowColor: s.shadowColor || 'transparent', shadowOffsetX: s.shadowOffsetX || 0, shadowOffsetY: s.shadowOffsetY || 0, opacity: retrieve3(s.opacity, top.opacity, 1) });
  }
}
(Text.prototype as any).type = 'text';
