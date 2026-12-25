// Turns SVG documents into elements, for maps drawn as SVG.
import { parse, stringify } from '../util/color.ts';
import { hasOwn, isString, type Dict } from '../util/util.ts';
import { matrix } from './geom.ts';
import { Group } from './element.ts';
import { Circle, Ellipse, Line, LinearGradient, Polygon, Polyline, RadialGradient, Rect, ZImage, pathFromString } from './shapes.ts';
import { TSpan, makeFont } from './text.ts';

/** An element whose `name` attribute, or that of a group around it, makes it part of a region. */
export interface NamedElement { name: string; from: NamedElement; tag: string; el: any }
export interface ParsedSVG { root: any; width: number; height: number; viewBox: any; named: NamedElement[] }

const INHERITED: Dict<string> = {
  fill: 'fill', stroke: 'stroke', 'stroke-width': 'lineWidth', opacity: 'opacity', 'fill-opacity': 'fillOpacity', 'stroke-opacity': 'strokeOpacity',
  'stroke-dasharray': 'lineDash', 'stroke-dashoffset': 'lineDashOffset', 'stroke-linecap': 'lineCap', 'stroke-linejoin': 'lineJoin', 'stroke-miterlimit': 'miterLimit',
  'font-family': 'fontFamily', 'font-size': 'fontSize', 'font-style': 'fontStyle', 'font-weight': 'fontWeight', 'text-anchor': 'textAlign',
  visibility: 'visibility', display: 'display',
};
const OWN: Dict<string> = { 'alignment-baseline': 'textBaseline', 'stop-color': 'stopColor', 'stop-opacity': 'stopOpacity' };
const NUMBERS = ['lineWidth', 'opacity', 'fillOpacity', 'strokeOpacity', 'miterLimit', 'fontSize'];
const TEXTS = ['lineDashOffset', 'lineCap', 'lineJoin', 'fontWeight', 'fontFamily', 'fontStyle', 'textAlign'];
const BASELINES: Dict<string> = {
  'before-edge': 'top', 'text-before-edge': 'top', 'after-edge': 'bottom', 'text-after-edge': 'bottom', central: 'middle', mathematical: 'middle',
};

export const numbersIn = (text: string): number[] => (text.match(/-?([0-9]*\.)?[0-9]+([eE]-?[0-9]+)?/g) || []).map(parseFloat);
const DEGREE = Math.PI / 180;

function transformOf(text: string): number[] {
  const steps: { name: string; values: number[] }[] = [];
  text.replace(/,/g, ' ').replace(/(translate|scale|rotate|skewX|skewY|matrix)\(([-\s0-9.eE+]*)\)/g, (_all, name: string, values: string) => { steps.push({ name, values: numbersIn(values) }); return ''; });
  let m = matrix.create();
  for (const { name, values: [a = 0, b, c, d, e, f] } of steps) {
    const angle = a * DEGREE;
    const next = name === 'translate' ? [1, 0, 0, 1, a, b || 0]
      : name === 'scale' ? [a, 0, 0, b ?? a, 0, 0]
      : name === 'skewX' ? [1, 0, Math.tan(angle), 1, 0, 0]
      : name === 'skewY' ? [1, Math.tan(angle), 0, 1, 0, 0]
      : name === 'matrix' ? [a, b, c, d, e, f]
      : [Math.cos(angle), Math.sin(angle), -Math.sin(angle), Math.cos(angle),
        (b || 0) - (b || 0) * Math.cos(angle) + (c || 0) * Math.sin(angle), (c || 0) - (b || 0) * Math.sin(angle) - (c || 0) * Math.cos(angle)];
    m = matrix.mul([], m, next as any);
  }
  return m;
}

const number = (node: any, name: string, fallback = 0): number => { const value = parseFloat(node.getAttribute(name)); return isNaN(value) ? fallback : value; };
const pairs = (text: string): number[][] => { const list = numbersIn(text || ''), out: number[][] = []; for (let i = 0; i + 1 < list.length; i += 2) out.push([list[i], list[i + 1]]); return out; };

/** The `<svg>` element of a document, a string or an element. */
export function parseXML(source: any): any {
  let node = isString(source) ? new DOMParser().parseFromString(source, 'text/xml') : source;
  if (node.nodeType === 9) node = node.firstChild;
  while (node && (node.nodeType !== 1 || node.nodeName.toLowerCase() !== 'svg')) node = node.nextSibling;
  if (!node) throw new Error('Illegal svg');
  return node;
}

class Parser {
  private paints: Dict<any> = {};
  /** Fills that refer to gradients, which may come later in the document. */
  private pending: { el: any; key: string; id: string }[] = [];
  private named: NamedElement[] = [];
  private x = 0;
  private y = 0;

  parse(svg: any): ParsedSVG {
    const root = new Group(), size = (name: string) => { const value = parseFloat(svg.getAttribute(name)); return isNaN(value) ? null : value; };
    this.dress(svg, root, {}, false);
    for (const child of Array.from(svg.childNodes)) this.visit(child, root, null, false, false);
    for (const { el, key, id } of this.pending) el.style[key] = this.paints[id];
    const box = numbersIn(svg.getAttribute('viewBox') || '');
    return {
      root, width: size('width'), height: size('height'), named: this.named,
      viewBox: box.length >= 4 ? { x: box[0], y: box[1], width: box[2], height: box[3] } : null,
    };
  }

  private visit(node: any, parent: any, from: NamedElement, inDefs: boolean, inText: boolean) {
    if (node.nodeType === 3 && inText && parent.isGroup) { this.text(node, parent); return; }
    if (node.nodeType !== 1) return;
    const tag = node.nodeName.toLowerCase();
    let el: any = null, inner = from;
    if (tag === 'defs' || tag === 'switch') el = parent;
    else if (!inDefs && (el = this.element(tag, node))) {
      this.dress(node, el, parent.svgStyle);
      const name = node.getAttribute('name');
      if (name) {
        const item: NamedElement = { name, from: null, tag, el };
        this.named.push(item);
        if (tag === 'g') inner = item;
      } else if (from) this.named.push({ name: from.name, from, tag, el });
      parent.add(el);
    }
    const paint = tag === 'lineargradient' || tag === 'radialgradient' ? this.gradient(tag, node) : null, id = node.getAttribute('id');
    if (paint && id) this.paints[id] = paint;
    if (el?.isGroup) for (const child of Array.from(node.childNodes)) this.visit(child, el, inner, inDefs || tag === 'defs', inText || tag === 'text');
  }

  private element(tag: string, node: any): any {
    const shaped = (Shape: any, names: string[]) => { const shape: any = {}; for (const name of names) shape[name] = number(node, name); return new Shape({ shape, silent: true }); };
    switch (tag) {
      case 'g': return new Group();
      case 'rect': return shaped(Rect, ['x', 'y', 'width', 'height']);
      case 'circle': return shaped(Circle, ['cx', 'cy', 'r']);
      case 'line': return shaped(Line, ['x1', 'y1', 'x2', 'y2']);
      case 'ellipse': return shaped(Ellipse, ['cx', 'cy', 'rx', 'ry']);
      case 'polygon': return new Polygon({ shape: { points: pairs(node.getAttribute('points')) }, silent: true });
      case 'polyline': return new Polyline({ shape: { points: pairs(node.getAttribute('points')) }, silent: true });
      case 'path': return pathFromString(node.getAttribute('d') || '', { silent: true });
      case 'image': return new ZImage({
        style: { image: node.getAttribute('xlink:href') || node.getAttribute('href'), x: number(node, 'x'), y: number(node, 'y'), width: number(node, 'width'), height: number(node, 'height') },
        silent: true,
      });
      case 'text':
        this.x = number(node, 'x') + number(node, 'dx');
        this.y = number(node, 'y') + number(node, 'dy');
        return new Group();
      case 'tspan':
        this.x = number(node, 'x', this.x) + number(node, 'dx');
        this.y = number(node, 'y', this.y) + number(node, 'dy');
        return new Group();
    }
    return null;
  }

  private text(node: any, parent: any) {
    const el: any = new TSpan({ style: { text: node.textContent }, silent: true, x: this.x, y: this.y });
    this.dress(node, el, parent.svgStyle);
    const { style } = el, { textBaseline } = parent.svgOwn || {};
    style.textBaseline = BASELINES[textBaseline] || (textBaseline && textBaseline !== 'auto' && textBaseline !== 'baseline' ? textBaseline : 'alphabetic');
    if (style.textAlign === 'middle') style.textAlign = 'center';
    if (style.fill === undefined) style.fill = '#000';
    // Browsers do not go below a certain font size.
    if (style.fontSize && style.fontSize < 9) { el.scaleX *= style.fontSize / 9; el.scaleY *= style.fontSize / 9; style.fontSize = 9; }
    if (style.fontSize || style.fontFamily) style.font = makeFont({ fontStyle: style.fontStyle || '', fontWeight: style.fontWeight || '', fontSize: style.fontSize || 12, fontFamily: style.fontFamily || 'sans-serif' });
    this.x += el.getBoundingRect().width * (el.scaleX || 1);
    parent.add(el);
  }

  /** Works out transform and style from attributes, inline styles and what is inherited. */
  private dress(node: any, el: any, outer: Dict<string> = {}, attributes = true) {
    const inherited: Dict<string> = { ...outer }, own: Dict<string> = {};
    if (node.nodeType === 1) {
      const transform = node.getAttribute('transform');
      if (transform) el.setLocalTransform(transformOf(transform));
      inlineStyle(node, inherited, own);
      if (attributes) {
        for (const name of Object.keys(INHERITED)) { const value = node.getAttribute(name); if (value != null) inherited[INHERITED[name]] = value; }
        for (const name of Object.keys(OWN)) { const value = node.getAttribute(name); if (value != null) own[OWN[name]] = value; }
      }
    }
    el.svgStyle = inherited;
    el.svgOwn = own;
    const style: any = el.isGroup ? {} : el.style;
    for (const key of ['fill', 'stroke']) {
      const value = inherited[key];
      if (value == null) continue;
      const link = /^url\(\s*#(.*?)\)/.exec(value);
      if (link) { if (!el.isGroup) this.pending.push({ el, key, id: link[1].trim() }); style[key] = undefined; }
      else style[key] = value === 'none' ? null : value;
    }
    for (const key of NUMBERS) if (inherited[key] != null) style[key] = parseFloat(inherited[key]);
    for (const key of TEXTS) if (inherited[key] != null) style[key] = inherited[key];
    if (inherited.lineDash) style.lineDash = numbersIn(inherited.lineDash);
    if (inherited.visibility === 'hidden' || inherited.visibility === 'collapse') el.invisible = true;
    if (inherited.display === 'none') el.ignore = true;
  }

  private gradient(tag: string, node: any): any {
    const whole = (name: string, fallback: string) => parseInt(node.getAttribute(name) || fallback, 10);
    const out: any = tag === 'lineargradient' ? new LinearGradient(whole('x1', '0'), whole('y1', '0'), whole('x2', '10'), whole('y2', '0')) : new RadialGradient(whole('cx', '0'), whole('cy', '0'), whole('r', '0'));
    if (node.getAttribute('gradientUnits') === 'userSpaceOnUse') out.global = true;
    for (const stop of Array.from(node.childNodes) as any[]) {
      if (stop.nodeType !== 1 || stop.nodeName.toLowerCase() !== 'stop') continue;
      const offset = stop.getAttribute('offset') || '0', style: Dict<string> = {};
      inlineStyle(stop, style, style);
      let color = style.stopColor || stop.getAttribute('stop-color') || '#000000';
      const opacity = style.stopOpacity || stop.getAttribute('stop-opacity'), rgba = opacity && parse(color);
      if (rgba) { rgba[3] *= opacity.endsWith('%') ? parseFloat(opacity) / 100 : parseFloat(opacity); color = stringify(rgba, 'rgba'); }
      out.colorStops.push({ offset: offset.endsWith('%') ? parseInt(offset, 10) / 100 : parseFloat(offset), color });
    }
    return out;
  }
}
function inlineStyle(node: any, inherited: Dict<string>, own: Dict<string>) {
  for (const [, name, value] of (node.getAttribute('style') || '').matchAll(/([^\s:;]+)\s*:\s*([^:;]+)/g)) {
    if (hasOwn(INHERITED, name)) inherited[INHERITED[name]] = value;
    if (hasOwn(OWN, name)) own[OWN[name]] = value;
  }
}

export const parseSVG = (source: any): ParsedSVG => new Parser().parse(parseXML(source));
