// SVG painter: builds a light node tree from the display list, then prints it (server) or
// patches the DOM with it (browser).
import { each, encodeCSS, encodeHTML, isGradient, isPattern, isString } from '../util/util.ts';
import { parse } from '../util/color.ts';
import { lineDash, measure, TEXT_MITER } from './canvas.ts';
import { DEFAULT_FONT_FAMILY, DEFAULT_FONT_SIZE, getLineHeight, platform } from './text.ts';
import { isIdentity, isPlaced } from './geom.ts';
import { PathProxy } from './path.ts';
import { loadImage } from './shapes.ts';
import { animateWithCSS, hoverWithCSS, rounded, Sheet } from './svg-css.ts';

const NS = 'http://www.w3.org/2000/svg', XLINK = 'http://www.w3.org/1999/xlink';
export interface VNode { tag: string; key: string; attrs: Record<string, any>; children: VNode[]; text?: string; dom?: any }
const h = (tag: string, key: string, attrs: Record<string, any> = {}, children: VNode[] = [], text?: string): VNode => ({ tag, key, attrs, children, text });
const n3 = (v: number) => rounded(v, 1e3), n4 = (v: number) => rounded(v, 1e4), n5 = (v: number) => rounded(v, 1e5);

/** `sheet` takes animations and hover styles when the result is a text; `known` adds which item an element belongs to. */
interface Scope { id: any; defs: Map<string, VNode>; ids: Map<any, string>; next: number; animate?: Sheet; hover?: Sheet; known?: boolean }

function color(value: string): { color: string; opacity: number } {
  const c = parse(value);
  if (!c) return { color: value, opacity: 1 };
  return c[3] < 1 ? { color: `rgb(${c[0]},${c[1]},${c[2]})`, opacity: n4(c[3]) } : { color: value, opacity: 1 };
}
function define(scope: Scope, source: any, make: (id: string) => VNode): string {
  let id = scope.ids.get(source);
  if (!id) { id = `zr${scope.id}-d${scope.next++}`; scope.ids.set(source, id); scope.defs.set(id, make(id)); }
  return `url(#${id})`;
}
function gradientRef(g: any, el: any, scope: Scope): string {
  const rect = el.getBoundingRect(), flat = !rect.width || !rect.height;
  const global = g.global || flat;
  const key = JSON.stringify([g.type, g.x, g.y, g.x2, g.y2, g.r, g.global, g.colorStops, global && !g.global ? [rect.x, rect.y, rect.width, rect.height] : 0]);
  return define(scope, key, id => {
    const units: any = { id, gradientUnits: global ? 'userSpaceOnUse' : 'objectBoundingBox' };
    const X = (v: number) => global && !g.global ? v * rect.width + rect.x : v, Y = (v: number) => global && !g.global ? v * rect.height + rect.y : v;
    if (g.type === 'radial') Object.assign(units, { cx: X(g.x ?? 0.5), cy: Y(g.y ?? 0.5), r: g.r ?? 0.5 });
    else Object.assign(units, { x1: X(g.x ?? 0), y1: Y(g.y ?? 0), x2: X(g.x2 ?? 1), y2: Y(g.y2 ?? 0) });
    return h(g.type === 'radial' ? 'radialGradient' : 'linearGradient', id, units, g.colorStops.map((s: any, i: number) => {
      const c = color(s.color);
      return h('stop', 's' + i, { offset: n4(s.offset) * 100 + '%', 'stop-color': c.color, ...(c.opacity < 1 && { 'stop-opacity': c.opacity }) });
    }));
  });
}
function patternRef(p: any, scope: Scope): string {
  const source = isString(p.image) ? p.image : p.image?.src || p.image?.toDataURL?.() || '';
  const children: VNode[] = p.svgElements ? p.svgElements.flatMap((el: any) => { el.update(); return elementToNodes(el, scope); }) : p.svgElement ? [p.svgElement] : null;
  if (!source && !children) return 'none';
  const w = p.svgWidth || p.imageWidth || p.image?.width || 0, height = p.svgHeight || p.imageHeight || p.image?.height || 0;
  return define(scope, p, id => h('pattern', id, {
    id, width: w || 1, height: height || 1, patternUnits: w ? 'userSpaceOnUse' : 'objectBoundingBox',
    patternTransform: `translate(${p.x || 0},${p.y || 0}) rotate(${(p.rotation || 0) * 180 / Math.PI}) scale(${p.scaleX || 1},${p.scaleY || 1})`,
  }, children || [h('image', 'i', { href: source, 'xlink:href': source, width: w, height })]));
}
function paint(attrs: any, prop: 'fill' | 'stroke', value: any, el: any, scope: Scope, opacity: number) {
  if (value == null || value === 'none') { attrs[prop] = 'none'; return; }
  if (isGradient(value)) attrs[prop] = gradientRef(value, el, scope);
  else if (isPattern(value)) attrs[prop] = patternRef(value, scope);
  else { const c = color(value); attrs[prop] = c.color; opacity *= c.opacity; }
  if (opacity < 1) attrs[prop + '-opacity'] = n4(opacity);
}
function strokeAttrs(attrs: any, el: any, scope: Scope) {
  const s = el.style;
  if (!el.hasStroke()) { attrs.stroke = undefined; return; }
  const scale = s.strokeNoScale && el.getLineScale ? el.getLineScale() || 1 : 1;
  paint(attrs, 'stroke', s.stroke, el, scope, (s.opacity ?? 1) * (s.strokeOpacity ?? 1));
  const width = n4((s.lineWidth ?? 1) / scale);
  if (width !== 1) attrs['stroke-width'] = width;
  if (s.strokeFirst) attrs['paint-order'] = 'stroke';
  const dash = lineDash(s, scale);
  if (dash) { attrs['stroke-dasharray'] = dash.map(n4).join(','); if (s.lineDashOffset) attrs['stroke-dashoffset'] = n4(s.lineDashOffset / scale); }
  if (s.lineCap && s.lineCap !== 'butt') attrs['stroke-linecap'] = s.lineCap;
  if (s.lineJoin && s.lineJoin !== 'miter') attrs['stroke-linejoin'] = s.lineJoin;
  const miterLimit = s.miterLimit || (el.type === 'tspan' ? TEXT_MITER : 10);
  if (miterLimit !== 10) attrs['stroke-miterlimit'] = miterLimit;
}
/** The attributes that follow from the style, which can be another one than the element has. */
function styleAttrs(el: any, scope: Scope, style = el.style): any {
  const attrs: any = {}, opacity = style.opacity ?? 1, own = el.style;
  if (el.type === 'image') { if (opacity < 1) attrs.opacity = n4(opacity); return attrs; }
  el.style = style;
  try {
    paint(attrs, 'fill', el.hasFill() ? el.type === 'tspan' ? style.fill : el.getFill() : 'none', el, scope, opacity * (style.fillOpacity ?? 1));
    if (el.type !== 'tspan' || el.hasStroke()) strokeAttrs(attrs, el, scope);
  } finally { el.style = own; }
  return attrs;
}
/** What a chart drawn on a server says about its items, for `hydrate` in the browser. */
let dataOf = (el: any): any => el.ec?.dataIndex == null ? undefined : { series_index: el.ec.seriesIndex, data_index: el.ec.dataIndex, ssr_type: el.ec.ssrType || 'chart' };
export const getElementSSRData = (el: any) => dataOf(el);
/** The getter returns an object or a map, whose entries become `ecmeta_…` attributes. */
export const registerSSRDataGetter = (getter: (el: any) => any) => { dataOf = getter; };

/** What only matters where no script draws the chart. */
function extras(el: any, attrs: any, scope: Scope) {
  const look = (style: any) => styleAttrs(el, scope, style);
  if (scope.known) {
    let item: any, silent = false;
    for (let node = el; node; node = node.parent) {
      item ??= dataOf(node);
      silent ||= node.silent;
    }
    if (item) {
      const put = (value: any, key: string) => { if (value != null) attrs[`ecmeta_${key}`.toLowerCase()] = value; };
      if (item.each) item.each(put); else each(item, put);
      if (silent) attrs.ecmeta_silent = 'true';
    }
    if (attrs.fill === 'none') attrs['pointer-events'] = 'visible';
  }
  if (scope.animate) animateWithCSS(el, attrs, scope.animate, look);
  if (scope.hover && el.buildPath) hoverWithCSS(el, attrs, scope.hover, look);
}
const transformAttr = (m: number[]) => isIdentity(m) ? undefined
  : m[0] === 1 && !m[1] && !m[2] && m[3] === 1 ? `translate(${n3(m[4])} ${n3(m[5])})` : `matrix(${n4(m[0])},${n4(m[1])},${n4(m[2])},${n4(m[3])},${n3(m[4])},${n3(m[5])})`;
function common(el: any, attrs: any, scope: Scope) {
  const s = el.style, t = transformAttr(el.transform);
  if (t) attrs.transform = t;
  if (s.shadowBlur || s.shadowOffsetX || s.shadowOffsetY) {
    const [sx, sy] = el.getGlobalScale(), c = color(s.shadowColor || '#000');
    const key = ['shadow', s.shadowBlur, s.shadowOffsetX, s.shadowOffsetY, s.shadowColor, sx, sy].join();
    attrs.filter = define(scope, key, id => h('filter', id, { id, x: '-100%', y: '-100%', width: '300%', height: '300%' }, [
      h('feDropShadow', 'd', { dx: n4((s.shadowOffsetX || 0) / (sx || 1)), dy: n4((s.shadowOffsetY || 0) / (sy || 1)), stdDeviation: `${n4((s.shadowBlur || 0) / 2 / (sx || 1))} ${n4((s.shadowBlur || 0) / 2 / (sy || 1))}`, 'flood-color': c.color, 'flood-opacity': c.opacity }),
    ]));
  }
  if (s.blend && s.blend !== 'source-over' && s.blend !== 'lighter') attrs.style = (attrs.style || '') + `mix-blend-mode:${s.blend};`;
}

function pathNode(el: any, scope: Scope, key: string): VNode[] {
  const s = el.style, attrs: any = {}, hasFill = el.hasFill(), hasStroke = el.hasStroke();
  if (!hasFill && !hasStroke && !s.decal) return [];
  const path: PathProxy = el.getPath(), partial = s.strokePercent != null && s.strokePercent < 1;
  let d: string;
  if (partial) { const p = new PathProxy(); path.setScale(el.getLineScale()).rebuildPath(p, s.strokePercent); d = p.toSVG(); } else d = path.toSVG();
  if (!d) return [];
  attrs.d = d;
  Object.assign(attrs, styleAttrs(el, scope));
  common(el, attrs, scope);
  extras(el, attrs, scope);
  const nodes = [h('path', key, attrs)];
  if (s.decal && hasFill) nodes.push(h('path', key + 'd', { d, transform: attrs.transform, fill: patternRef(s.decal, scope), 'fill-opacity': attrs['fill-opacity'], 'pointer-events': scope.hover && 'none' }));
  return nodes;
}
function fontCss(s: any): string {
  const m = /^\s*(?:(italic|oblique|normal)\s+)?(?:(normal|bold|bolder|lighter|\d{3})\s+)?([\d.]+(?:px|em|rem|pt|%))(?:\/\S+)?\s+(.+)$/.exec(s.font || '');
  const style = m?.[1], weight = m?.[2], size = m?.[3] || DEFAULT_FONT_SIZE + 'px', family = m?.[4] || DEFAULT_FONT_FAMILY;
  return `font-size:${encodeCSS(size)};font-family:${encodeCSS(family)};` + (style && style !== 'normal' ? `font-style:${style};` : '') + (weight && weight !== 'normal' ? `font-weight:${weight};` : '');
}
function textNode(el: any, scope: Scope, key: string): VNode[] {
  const s = el.style, { textBaseline: baseline = 'alphabetic', textAlign: align } = s, text = s.text == null ? '' : s.text + '', x = s.x || 0, y = s.y || 0;
  if (!text || !Number.isFinite(x + y)) return [];
  // The edges of a line of text differ from one program to the next, its middle does not.
  const attrs: any = { 'dominant-baseline': baseline === 'alphabetic' ? undefined : 'central', 'text-anchor': align === 'center' ? 'middle' : align === 'right' || align === 'end' ? 'end' : 'start', style: fontCss(s) };
  if (/^\s|\s$|\s{2}/.test(text)) attrs['xml:space'] = 'preserve';
  attrs.x = n5(x); attrs.y = n5(baseline === 'top' ? y + getLineHeight(s.font) / 2 : baseline === 'bottom' ? y - getLineHeight(s.font) / 2 : y);
  Object.assign(attrs, styleAttrs(el, scope));
  common(el, attrs, scope);
  extras(el, attrs, scope);
  return [h('text', key, attrs, [], text)];
}
function imageNode(el: any, scope: Scope, key: string): VNode[] {
  const s = el.style, image = s.image;
  const href = isString(image) ? image : image?.src || image?.toDataURL?.();
  if (!href || !Number.isFinite((s.x || 0) + (s.y || 0) + el.getWidth() + el.getHeight())) return [];
  const attrs: any = { href, 'xlink:href': href, width: n3(el.getWidth()), height: n3(el.getHeight()) };
  if (!attrs.width || !attrs.height) { if (isString(image)) loadImage(image, img => { el.__image = img; el._rect = null; el.markRedraw(); }); }
  if (s.x) attrs.x = n3(s.x);
  if (s.y) attrs.y = n3(s.y);
  attrs.preserveAspectRatio = 'none';
  Object.assign(attrs, styleAttrs(el, scope));
  common(el, attrs, scope);
  extras(el, attrs, scope);
  return [h('image', key, attrs)];
}
export function elementToNodes(el: any, scope: Scope): VNode[] {
  const key = 'e' + el.id;
  if (el.svgNodes) return el.svgNodes((child: any) => elementToNodes(child, scope));
  return el.type === 'image' ? imageNode(el, scope, key) : el.type === 'tspan' ? textNode(el, scope, key) : el.buildPath ? pathNode(el, scope, key) : [];
}

function stringify({ tag, attrs, children, text }: VNode): string {
  let open = tag;
  for (const key in attrs) { const v = attrs[key]; if (v != null && v !== false) open += ` ${key}="${typeof v === 'number' ? v : encodeHTML(v)}"`; }
  // Style sheets come ready for use.
  return `<${open}>${tag === 'style' ? text : encodeHTML(text)}${children.map(child => `\n${stringify(child)}`).join('')}${children.length ? '\n' : ''}</${tag}>`;
}
function create(node: VNode): any {
  const dom = document.createElementNS(NS, node.tag);
  node.dom = dom;
  setAttrs(dom, {}, node.attrs);
  if (node.text != null) dom.textContent = node.text;
  for (const c of node.children) dom.appendChild(create(c));
  return dom;
}
function setAttrs(dom: any, old: any, next: any) {
  for (const key in next) {
    const v = next[key];
    if (v === old[key]) continue;
    if (v == null || v === false) dom.removeAttribute(key);
    else if (key === 'xlink:href') dom.setAttributeNS(XLINK, key, v);
    else if (key === 'xml:space') dom.setAttributeNS('http://www.w3.org/XML/1998/namespace', key, v);
    else if (key === 'style') dom.style.cssText = v;
    else dom.setAttribute(key, v);
  }
  for (const key in old) if (!(key in next)) dom.removeAttribute(key);
}
function patch(old: VNode, next: VNode) {
  const dom = (next.dom = old.dom);
  setAttrs(dom, old.attrs, next.attrs);
  if (next.text !== old.text) dom.textContent = next.text ?? '';
  const byKey = new Map(old.children.map(c => [c.key, c]));
  let cursor: any = dom.firstChild;
  for (const child of next.children) {
    const match = byKey.get(child.key);
    let node: any;
    if (match && match.tag === child.tag) { byKey.delete(child.key); patch(match, child); node = child.dom; } else node = create(child);
    if (node === cursor) cursor = cursor.nextSibling; else dom.insertBefore(node, cursor);
  }
  for (const gone of byKey.values()) if (gone.dom?.parentNode === dom) dom.removeChild(gone.dom);
}

export class SVGPainter {
  type = 'svg';
  root: any;
  private container: any; private svg: any; private old: VNode; private background: any; private width: number; private height: number;
  constructor(root: any, private stage: any, private opts: any, private id: any) {
    this.root = root;
    this.width = measure(root, 'width', opts); this.height = measure(root, 'height', opts);
    if (root && !opts.ssr) {
      root.innerHTML = '';
      this.container = document.createElement('div');
      this.container.style.cssText = `position:relative;overflow:hidden;width:${this.width}px;height:${this.height}px`;
      this.old = h('svg', 'root', {});
      this.svg = create(this.old);
      setAttrs(this.svg, {}, { xmlns: NS, 'xmlns:xlink': XLINK });
      this.container.appendChild(this.svg);
      root.appendChild(this.container);
    }
  }
  getType() { return 'svg'; }
  isSingleCanvas() { return false; }
  getViewportRoot() { return this.container; }
  getSvgDom() { return this.svg; }
  getWidth() { return this.width; }
  getHeight() { return this.height; }
  setBackgroundColor(color: any) { this.background = color; }
  configLayer() {}
  getLayer(): any { return null; }
  getLayers() { return {}; }

  renderToVNode(opts: any = {}): VNode {
    const list = this.stage.storage.getDisplayList(true), sheet = opts.animation || opts.emphasis ? new Sheet(opts.id ?? this.id) : null, children: VNode[] = [];
    const scope: Scope = { id: opts.id ?? this.id, defs: new Map(), ids: new Map(), next: 0, animate: opts.animation && sheet, hover: opts.emphasis && sheet, known: !!this.opts.ssr };
    const bg = this.background;
    if (bg && bg !== 'none' && bg !== 'transparent') {
      const attrs: any = { width: this.width, height: this.height, x: 0, y: 0 };
      paint(attrs, 'fill', bg, { getBoundingRect: () => ({ x: 0, y: 0, width: this.width, height: this.height }) }, scope, 1);
      children.push(h('rect', 'bg', attrs));
    }
    // Consecutive elements under the same clip share one group.
    let clips: any[] = null, target = children;
    for (const el of list) {
      const hidden = el.style.opacity === 0 || (el.transform && !el.transform[0] && !el.transform[3]);
      if (el.invisible || !isPlaced(el.transform) || hidden && !(scope.animate && el.animators.length)) { el.__dirty &= ~1; continue; }
      const own: any[] = el.__clipPaths;
      if (!(own === clips || (!own?.length && !clips?.length) || (own && clips && own.length === clips.length && own.every((c, i) => c === clips[i])))) {
        clips = own;
        target = children;
        (own || []).forEach((clip, i) => {
          const attrs: any = { d: clip.getPath().toSVG(), transform: transformAttr(clip.transform) };
          if (scope.animate) {
            // Clips that would be gone in the end are so large that they do nothing.
            if (clip.passing) attrs.d = 'M-1e5 -1e5l2e5 0l0 2e5l-2e5 0Z';
            animateWithCSS(clip, attrs, scope.animate, () => ({}), clip.passing ? 'backwards' : 'both');
          }
          const ref = define(scope, 'clip' + JSON.stringify(attrs), id => h('clipPath', id, { id }, [h('path', 'p', attrs)]));
          const group = h('g', `c${clip.id}-${i}-${target.length}`, { 'clip-path': ref });
          target.push(group);
          target = group.children;
        });
      }
      target.push(...elementToNodes(el, scope));
      el.__dirty &= ~1;
    }
    const defs = scope.defs.size ? [h('defs', 'defs', {}, Array.from(scope.defs.values()))] : [], css = sheet?.toString();
    if (css) children.push(h('style', 'style', {}, [], css));
    // Canvases cut off sharp corners later than SVG does by default.
    const attrs: any = { width: this.width, height: this.height, xmlns: NS, 'xmlns:xlink': XLINK, version: '1.1', baseProfile: 'full', 'stroke-miterlimit': 10 };
    if (opts.useViewBox) attrs.viewBox = `0 0 ${this.width} ${this.height}`;
    return h('svg', 'root', attrs, defs.concat(children));
  }
  refresh() {
    if (!this.svg) { this.stage.storage.getDisplayList(true); return this; }
    const next = this.renderToVNode();
    patch(this.old, next);
    this.old = next;
    return this;
  }
  /** The names in it come from its content, so the same chart always gives the same text. */
  renderToString(opts: any = {}) {
    const text = stringify(this.renderToVNode({ id: '\u0001', animation: opts.cssAnimation ?? true, emphasis: opts.cssEmphasis ?? true, useViewBox: opts.useViewBox ?? true }));
    let hash = 0x811c9dc5;
    for (let i = 0; i < text.length; i++) hash = Math.imul(hash ^ text.charCodeAt(i), 0x01000193);
    return text.split('zr\u0001').join(`zr${(hash >>> 0).toString(36)}`);
  }
  resize(width?: any, height?: any) {
    if (width != null) this.opts.width = width;
    if (height != null) this.opts.height = height;
    if (this.container) this.container.style.display = 'none';
    this.width = measure(this.root, 'width', this.opts); this.height = measure(this.root, 'height', this.opts);
    if (this.container) { this.container.style.display = ''; this.container.style.width = this.width + 'px'; this.container.style.height = this.height + 'px'; }
    return this;
  }
  clear() { if (this.svg) { const next = h('svg', 'root', this.old.attrs); patch(this.old, next); this.old = next; } }
  dispose() { if (this.root) this.root.innerHTML = ''; this.svg = this.container = this.root = null; }
  /** A picture cannot be hovered. */
  toDataURL(opts: any = {}) { return 'data:image/svg+xml;charset=UTF-8,' + encodeURIComponent(this.renderToString({ cssEmphasis: false, ...opts })); }
  getRenderedCanvas() { return platform.createCanvas(); }
}
