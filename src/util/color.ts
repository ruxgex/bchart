// CSS colour parsing and manipulation. API follows `echarts.color`.
import { LRU, isGradient, isString } from './util.ts';

export type RGBA = number[];

// name:rrggbb pairs of the CSS colour keywords.
const KEYWORDS = 'aliceblue:f0f8ff,antiquewhite:faebd7,aqua:0ff,aquamarine:7fffd4,azure:f0ffff,beige:f5f5dc,bisque:ffe4c4,black:000,blanchedalmond:ffebcd,blue:00f,blueviolet:8a2be2,brown:a52a2a,burlywood:deb887,cadetblue:5f9ea0,chartreuse:7fff00,chocolate:d2691e,coral:ff7f50,cornflowerblue:6495ed,cornsilk:fff8dc,crimson:dc143c,cyan:0ff,darkblue:00008b,darkcyan:008b8b,darkgoldenrod:b8860b,darkgray:a9a9a9,darkgreen:006400,darkgrey:a9a9a9,darkkhaki:bdb76b,darkmagenta:8b008b,darkolivegreen:556b2f,darkorange:ff8c00,darkorchid:9932cc,darkred:8b0000,darksalmon:e9967a,darkseagreen:8fbc8f,darkslateblue:483d8b,darkslategray:2f4f4f,darkslategrey:2f4f4f,darkturquoise:00ced1,darkviolet:9400d3,deeppink:ff1493,deepskyblue:00bfff,dimgray:696969,dimgrey:696969,dodgerblue:1e90ff,firebrick:b22222,floralwhite:fffaf0,forestgreen:228b22,fuchsia:f0f,gainsboro:dcdcdc,ghostwhite:f8f8ff,gold:ffd700,goldenrod:daa520,gray:808080,green:008000,greenyellow:adff2f,grey:808080,honeydew:f0fff0,hotpink:ff69b4,indianred:cd5c5c,indigo:4b0082,ivory:fffff0,khaki:f0e68c,lavender:e6e6fa,lavenderblush:fff0f5,lawngreen:7cfc00,lemonchiffon:fffacd,lightblue:add8e6,lightcoral:f08080,lightcyan:e0ffff,lightgoldenrodyellow:fafad2,lightgray:d3d3d3,lightgreen:90ee90,lightgrey:d3d3d3,lightpink:ffb6c1,lightsalmon:ffa07a,lightseagreen:20b2aa,lightskyblue:87cefa,lightslategray:789,lightslategrey:789,lightsteelblue:b0c4de,lightyellow:ffffe0,lime:0f0,limegreen:32cd32,linen:faf0e6,magenta:f0f,maroon:800000,mediumaquamarine:66cdaa,mediumblue:0000cd,mediumorchid:ba55d3,mediumpurple:9370db,mediumseagreen:3cb371,mediumslateblue:7b68ee,mediumspringgreen:00fa9a,mediumturquoise:48d1cc,mediumvioletred:c71585,midnightblue:191970,mintcream:f5fffa,mistyrose:ffe4e1,moccasin:ffe4b5,navajowhite:ffdead,navy:000080,oldlace:fdf5e6,olive:808000,olivedrab:6b8e23,orange:ffa500,orangered:ff4500,orchid:da70d6,palegoldenrod:eee8aa,palegreen:98fb98,paleturquoise:afeeee,palevioletred:db7093,papayawhip:ffefd5,peachpuff:ffdab9,peru:cd853f,pink:ffc0cb,plum:dda0dd,powderblue:b0e0e6,purple:800080,red:f00,rosybrown:bc8f8f,royalblue:4169e1,saddlebrown:8b4513,salmon:fa8072,sandybrown:f4a460,seagreen:2e8b57,seashell:fff5ee,sienna:a0522d,silver:c0c0c0,skyblue:87ceeb,slateblue:6a5acd,slategray:708090,slategrey:708090,snow:fffafa,springgreen:00ff7f,steelblue:4682b4,tan:d2b48c,teal:008080,thistle:d8bfd8,tomato:ff6347,turquoise:40e0d0,violet:ee82ee,wheat:f5deb3,white:fff,whitesmoke:f5f5f5,yellow:ff0,yellowgreen:9acd32';
let table: Record<string, string>;
function keyword(name: string): string {
  if (!table) {
    table = {};
    for (const entry of KEYWORDS.split(',')) {
      const at = entry.indexOf(':');
      table[entry.slice(0, at)] = '#' + entry.slice(at + 1);
    }
  }
  return Object.prototype.hasOwnProperty.call(table, name) ? table[name] : undefined;
}

const byte = (v: number) => { v = Math.round(v); return v < 0 ? 0 : v > 255 ? 255 : v; };
const unit = (v: number) => v < 0 ? 0 : v > 1 ? 1 : v;
/** One part of `rgb(…)`: a number or a percentage. */
const cssByte = (v: string) => v.length && v.endsWith('%') ? byte(parseFloat(v) / 100 * 255) : byte(parseInt(v, 10));
const cssUnit = (v: any) => isString(v) && v.endsWith('%') ? unit(parseFloat(v) / 100) : unit(parseFloat(v));
export { cssByte as parseCssInt, cssUnit as parseCssFloat };
const lerpNumber = (a: number, b: number, t: number) => a + (b - a) * t;

const cache = new LRU<RGBA>(200);

/** Returns `[r, g, b, a]`, or undefined for text that is not a colour. */
export function parse(source: any, out: RGBA = []): RGBA {
  if (!source) return;
  const text = source + '';
  let rgba = cache.get(text);
  if (rgba === undefined) cache.put(text, rgba = parseColor(text) || null);
  if (!rgba) return;
  out[0] = rgba[0]; out[1] = rgba[1]; out[2] = rgba[2]; out[3] = rgba[3];
  return out;
}

function parseColor(source: string): RGBA {
  let text = source.replace(/ /g, '').toLowerCase();
  if (text === 'transparent') return [0, 0, 0, 0];
  text = keyword(text) || text;
  if (text[0] === '#') {
    const n = text.length;
    if (!/^#[0-9a-f]+$/.test(text)) return;
    const hex = (from: number, size: number) => { const v = parseInt(text.substr(from, size), 16); return size === 1 ? v * 17 : v; };
    if (n === 4 || n === 5) return [hex(1, 1), hex(2, 1), hex(3, 1), n === 5 ? hex(4, 1) / 255 : 1];
    if (n === 7 || n === 9) return [hex(1, 2), hex(3, 2), hex(5, 2), n === 9 ? hex(7, 2) / 255 : 1];
    return;
  }
  const open = text.indexOf('(');
  if (open < 0 || text[text.length - 1] !== ')') return;
  const args = text.slice(open + 1, -1).split(/[,/]/);
  const name = text.slice(0, open);
  if (args.length < 3) return;
  const alpha = args.length > 3 ? cssUnit(args[3]) : 1;
  if (name === 'rgb' || name === 'rgba') return [cssByte(args[0]), cssByte(args[1]), cssByte(args[2]), alpha];
  if (name === 'hsl' || name === 'hsla') return hslaToRgba([parseFloat(args[0]), cssUnit(args[1]), cssUnit(args[2]), alpha]);
}

function hslaToRgba(hsla: number[]): RGBA {
  const h = ((hsla[0] % 360) + 360) % 360 / 360, s = hsla[1], l = hsla[2];
  const m2 = l <= 0.5 ? l * (s + 1) : l + s - l * s, m1 = l * 2 - m2;
  const channel = (t: number) => {
    t = t < 0 ? t + 1 : t > 1 ? t - 1 : t;
    return byte(255 * (t * 6 < 1 ? m1 + (m2 - m1) * t * 6 : t * 2 < 1 ? m2 : t * 3 < 2 ? m1 + (m2 - m1) * (2 / 3 - t) * 6 : m1));
  };
  return [channel(h + 1 / 3), channel(h), channel(h - 1 / 3), hsla[3] ?? 1];
}
function rgbaToHsla(rgba: RGBA): number[] {
  const r = rgba[0] / 255, g = rgba[1] / 255, b = rgba[2] / 255;
  const min = Math.min(r, g, b), max = Math.max(r, g, b), delta = max - min, l = (max + min) / 2;
  let h = 0, s = 0;
  if (delta) {
    s = l < 0.5 ? delta / (max + min) : delta / (2 - max - min);
    const d = (c: number) => ((max - c) / 6 + delta / 2) / delta;
    h = r === max ? d(b) - d(g) : g === max ? 1 / 3 + d(r) - d(b) : 2 / 3 + d(g) - d(r);
    h = h < 0 ? h + 1 : h > 1 ? h - 1 : h;
  }
  return [h * 360, s, l, rgba[3]];
}

export function stringify(color: ArrayLike<number>, type: string): string {
  if (!color?.length) return;
  const base = `${color[0]},${color[1]},${color[2]}`;
  return type === 'rgba' || type === 'hsva' || type === 'hsla' ? `${type}(${base},${color[3]})` : `${type}(${base})`;
}

/** Negative levels brighten by a factor, positive levels move towards white. */
export function lift(color: string, level: number): string {
  const c = parse(color);
  if (!c) return;
  for (let i = 0; i < 3; i++) c[i] = Math.max(0, Math.min(255, (level < 0 ? c[i] * (1 - level) : (255 - c[i]) * level + c[i]) | 0));
  return stringify(c, 'rgba');
}
export function toHex(color: string): string {
  const c = parse(color);
  return c && ((1 << 24) + (c[0] << 16) + (c[1] << 8) + +c[2]).toString(16).slice(1);
}
export function fastLerp(t: number, colors: number[][], out: number[] = []): number[] {
  if (!colors?.length || !(t >= 0 && t <= 1)) return;
  const at = t * (colors.length - 1);
  const a = colors[Math.floor(at)], b = colors[Math.ceil(at)], dv = at - Math.floor(at);
  out[0] = byte(lerpNumber(a[0], b[0], dv));
  out[1] = byte(lerpNumber(a[1], b[1], dv));
  out[2] = byte(lerpNumber(a[2], b[2], dv));
  out[3] = unit(lerpNumber(a[3], b[3], dv));
  return out;
}
export const fastMapToColor = fastLerp;
export function lerp(t: number, colors: string[], full?: boolean): any {
  if (!colors?.length || !(t >= 0 && t <= 1)) return;
  const at = t * (colors.length - 1);
  const color = stringify(fastLerp(t, colors.map(c => parse(c) || [0, 0, 0, 1])), 'rgba');
  return full ? { color, leftIndex: Math.floor(at), rightIndex: Math.ceil(at), value: at } : color;
}
export const mapToColor = lerp;
type Channel = number | string | ((value: number) => number);
export function modifyHSL(color: string, h?: Channel, s?: Channel, l?: Channel): string {
  const c = parse(color);
  if (!c) return;
  const hsla = rgbaToHsla(c);
  const pick = (channel: Channel, current: number) => typeof channel === 'function' ? channel(current) : channel;
  if (h != null) hsla[0] = Math.max(0, Math.min(360, Math.round(+pick(h, hsla[0]))));
  if (s != null) hsla[1] = cssUnit(pick(s, hsla[1]));
  if (l != null) hsla[2] = cssUnit(pick(l, hsla[2]));
  return stringify(hslaToRgba(hsla), 'rgba');
}
export function modifyAlpha(color: string, alpha?: number): string {
  const c = parse(color);
  if (!c || alpha == null) return;
  c[3] = unit(alpha);
  return stringify(c, 'rgba');
}
export function lum(color: string, backgroundLum: number): number {
  const c = parse(color);
  return c ? (0.299 * c[0] + 0.587 * c[1] + 0.114 * c[2]) * c[3] / 255 + (1 - c[3]) * backgroundLum : 0;
}
export const random = () => stringify([0, 0, 0].map(() => Math.round(Math.random() * 255)), 'rgb');

const lifted = new LRU<string>(100);
export function liftColor(color: any): any {
  if (isString(color)) {
    let out = lifted.get(color);
    if (!out) lifted.put(color, out = lift(color, -0.1) || color);
    return out;
  }
  if (isGradient(color)) {
    return { ...color, colorStops: color.colorStops.map((stop: any) => ({ offset: stop.offset, color: lift(stop.color, -0.1) || stop.color })) };
  }
  return color;
}

/** Packs a colour as the rasterizer's straight-alpha 0xAABBGGRR word. */
export function pack(color: string, alpha = 1): number {
  const c = parse(color) || [0, 0, 0, 0];
  return ((byte(c[3] * alpha * 255) << 24) | (c[2] << 16) | (c[1] << 8) | c[0]) >>> 0;
}
/** Same, premultiplied: what the RGBA rasterizer blends. */
export function packPremultiplied(color: string, alpha = 1): number {
  const c = parse(color) || [0, 0, 0, 0];
  const a = c[3] * alpha;
  return ((byte(a * 255) << 24) | (byte(c[2] * a) << 16) | (byte(c[1] * a) << 8) | byte(c[0] * a)) >>> 0;
}
/** Stands for "no colour" among packed ones; it is invisible as well. */
export const UNSET = 0x00010203;
/** [[fastLerp]], packed. */
export function packLerp(t: number, colors: number[][]): number {
  if (!colors?.length || !(t >= 0 && t <= 1)) return UNSET;
  const at = t * (colors.length - 1), low = Math.floor(at), a = colors[low], b = colors[Math.ceil(at)], d = at - low;
  return ((byte(lerpNumber(a[3], b[3], d) * 255) << 24) | (byte(lerpNumber(a[2], b[2], d)) << 16) | (byte(lerpNumber(a[1], b[1], d)) << 8) | byte(lerpNumber(a[0], b[0], d))) >>> 0;
}
export const unpack = (color: number): string => color === UNSET ? undefined : `rgba(${color & 255},${color >>> 8 & 255},${color >>> 16 & 255},${(color >>> 24) / 255})`;
/** A packed colour with an opacity on top. */
export const fade = (color: number, opacity: number): number => ((byte((color >>> 24) * opacity) << 24) | (color & 0xffffff)) >>> 0;
/** Straight alpha to premultiplied, with an opacity on top. */
export function premultiply(color: number, opacity = 1): number {
  const a = (color >>> 24) * opacity / 255;
  return ((byte(a * 255) << 24) | (byte((color >>> 16 & 255) * a) << 16) | (byte((color >>> 8 & 255) * a) << 8) | byte((color & 255) * a)) >>> 0;
}
