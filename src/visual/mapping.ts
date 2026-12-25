// Turns values into visual properties (colour, opacity, size, symbol), for visual maps, brushes and treemaps.
import { clone, hasOwn, isArray, isNumber, isObject, isString } from '../util/util.ts';
import { linearMap } from '../util/number.ts';
import { fastLerp, modifyAlpha, modifyHSL, pack, packLerp, parse, stringify, UNSET } from '../util/color.ts';
import { COLORS } from '../model/theme.ts';

export interface Piece { index?: number; value?: any; interval?: number[]; close?: number[]; text?: string; visual?: any }
export interface MappingOption {
  type: string;
  mappingMethod?: 'linear' | 'piecewise' | 'category' | 'fixed';
  dataExtent?: number[];
  pieceList?: Piece[];
  categories?: any[];
  /** Categories past the last visual start over. */
  loop?: boolean;
  /** One visual, several, or one for each category by name. */
  visual?: any;
}
type Get = (key: string) => any;
type Put = (key: string, value: any) => void;

/** Types that change one aspect of the colour an item already has. */
const CHANNELS: Record<string, (color: string, value: number) => string> = {
  colorHue: (color, value) => modifyHSL(color, value),
  colorSaturation: (color, value) => modifyHSL(color, null, value),
  colorLightness: (color, value) => modifyHSL(color, null, null, value),
  colorAlpha: (color, value) => modifyAlpha(color, value),
};
export const VISUAL_TYPES = ['color', ...Object.keys(CHANNELS), 'decal', 'opacity', 'liftZ', 'symbol', 'symbolSize'];
export const isVisualType = (type: string) => VISUAL_TYPES.includes(type);
const NO_CATEGORY = -1;

export function findPiece(value: any, pieces: Piece[], closest?: boolean): number {
  let best: number, distance = Infinity;
  const consider = (edge: number, i: number) => {
    const d = Math.abs(edge - value);
    if (d < distance) { distance = d; best = i; }
  };
  for (let i = 0; i < pieces.length; i++) {
    const own = pieces[i].value;
    if (own == null) continue;
    if (own === value || (isString(own) && own === value + '')) return i;
    if (closest) consider(own, i);
  }
  for (let i = 0; i < pieces.length; i++) {
    const { interval, close } = pieces[i];
    if (!interval) continue;
    const [lo, hi] = interval;
    if ((lo === -Infinity || (close[0] ? lo <= value : lo < value)) && ((hi === Infinity && lo !== -Infinity) || (close[1] ? value <= hi : value < hi))) return i;
    if (closest) { consider(lo, i); consider(hi, i); }
  }
  if (closest) return value === Infinity ? pieces.length - 1 : value === -Infinity ? 0 : best;
}

export class VisualMapping {
  readonly type: string;
  readonly option: MappingOption;
  private visuals: any[];
  private colors: number[][];
  private indices: Map<string, number>;
  private special = false;

  constructor(option: MappingOption) {
    const { mappingMethod: method, type, visual } = this.option = { ...option };
    this.type = type;
    this.visuals = isArray(visual) ? visual.slice() : isObject(visual) ? Object.values(visual) : visual != null ? [visual] : [];
    if (method === 'category') { if (option.categories) this.prepareCategories(option.categories); }
    else if (this.visuals.length === 1 && type !== 'color' && type !== 'symbol') this.visuals.push(this.visuals[0]);
    if (type === 'color') this.colors = this.visuals.map(color => parse(color) || [0, 0, 0, 1]);
    if (method === 'piecewise') this.special = option.pieceList.some(piece => piece.visual != null);
  }
  private prepareCategories(names: any[]) {
    const { visual } = this.option, indices = this.indices = new Map(names.map((name, i) => [name + '', i] as [string, number]));
    if (!isArray(visual)) {
      this.visuals = [];
      if (isObject(visual)) for (const name of Object.keys(visual)) this.visuals[indices.get(name) ?? NO_CATEGORY] = (visual as any)[name];
      else this.visuals[NO_CATEGORY] = visual;
    }
    for (let i = names.length - 1; i >= 0; i--) if (this.visuals[i] == null) indices.delete(names[i] + '');
  }

  /** A position between 0 and 1, or the number of the category. */
  normalize(value: any): number {
    const { mappingMethod: method, dataExtent, pieceList } = this.option;
    if (method === 'linear') return linearMap(value, dataExtent, [0, 1], true);
    if (method === 'category') return this.option.categories ? this.indices.get(value + '') ?? NO_CATEGORY : value ?? NO_CATEGORY;
    if (method === 'piecewise') {
      const i = findPiece(value, pieceList, true);
      return i == null ? undefined : linearMap(i, [0, pieceList.length - 1], [0, 1], true);
    }
  }
  valueAt(position: number): any {
    const { visuals, type } = this;
    if (type === 'color') return stringify(fastLerp(position, this.colors), 'rgba');
    if (type === 'symbol') return visuals[Math.round(linearMap(position, [0, 1], [0, visuals.length - 1], true))] || {};
    return linearMap(position, [0, 1], visuals, true);
  }
  map(value: any): any {
    const { type, visuals, option: { mappingMethod: method, pieceList, loop } } = this;
    if (method === 'fixed' || type === 'liftZ') return visuals[0];
    if (method === 'category') {
      const i = this.normalize(value);
      return visuals[loop && i !== NO_CATEGORY ? i % visuals.length : i];
    }
    if (this.special) {
      const own = pieceList[findPiece(value, pieceList)]?.visual?.[type];
      if (own != null) return own;
    }
    return this.valueAt(this.normalize(value));
  }
  /** Whether every result fits in a column: plain colours and numbers. */
  get columnar(): boolean {
    const { type, visuals, special } = this;
    return !special && type in COLUMNS && visuals.every(type === 'color' ? isString : isNumber);
  }
  /** Visuals that are used as they were given, not something between two of them. */
  get fixedVisuals(): any[] { const { mappingMethod: method } = this.option; return method === 'linear' || method === 'piecewise' ? [] : Object.values(this.visuals).filter(visual => visual != null); }
  /** The visual for a value as a number; colours are packed, see `UNSET`. */
  number(value: any): number {
    const { type, option: { mappingMethod: method } } = this;
    if (type !== 'color') return this.map(value) ?? NaN;
    if (method === 'linear' || method === 'piecewise') return packLerp(this.normalize(value), this.colors);
    const color = this.map(value);
    return color == null ? UNSET : pack(color);
  }
  apply(value: any, get: Get, put: Put) {
    const mapped = this.map(value), channel = CHANNELS[this.type];
    if (channel) put('color', channel(get('color'), mapped)); else put(this.type, mapped);
  }
  private alpha: VisualMapping;
  /** Opacity as a change of the colour, for gradients. */
  asAlpha(): VisualMapping { return this.alpha ||= new VisualMapping({ ...this.option, type: 'colorAlpha' }); }
}

/** The mappings of each state; those of the colour itself come first, as others may change it. */
export type Mappings = Record<string, VisualMapping[]>;
export function createMappings(option: any, states: readonly string[], complete: (option: MappingOption, state: string) => void): Mappings {
  const out: Mappings = {};
  for (const state of states) {
    const types = Object.keys(option[state] || {}).filter(isVisualType);
    types.sort((a, b) => (b === 'color' ? 1 : 0) - (a === 'color' ? 1 : 0));
    out[state] = types.map(type => {
      const mapping: MappingOption = { type, visual: clone(option[state][type]) };
      complete(mapping, state);
      return new VisualMapping(mapping);
    });
  }
  return out;
}

/** Visuals are replaced as a whole: when any of `keys` is given, the ones left out are dropped. */
export function replaceVisuals(target: any, source: any, keys: readonly string[]) {
  const given = (key: string) => hasOwn(source, key) && !!source[key] && Object.keys(source[key]).length > 0;
  if (!keys.some(given)) return;
  for (const key of keys) if (given(key)) target[key] = clone(source[key]); else delete target[key];
}

const INACTIVE: Record<string, any[]> = {
  color: [COLORS.transparent], colorHue: [0, 0], colorSaturation: [0, 0], colorLightness: [0, 0], colorAlpha: [0, 0], opacity: [0, 0], symbol: ['none'], symbolSize: [0, 0],
};
const ACTIVE: Record<string, any[]> = {
  color: ['#006edd', '#e0ffff'], colorHue: [0, 360], colorSaturation: [0.3, 1], colorLightness: [0.9, 0.5], colorAlpha: [0.3, 1], opacity: [0.3, 1],
  symbol: ['circle', 'roundRect', 'diamond'], symbolSize: [10, 50],
};
export function defaultVisual(type: string, active: boolean, category?: boolean): any {
  const value = (active ? ACTIVE : INACTIVE)[type];
  return category ? value?.[value.length - 1] : value?.slice();
}

/** Data at least this long gets its visuals in columns, not as an object for every item. */
const LONG = 1000;
const COLUMNS: Record<string, (count: number) => Uint32Array | Float32Array> = {
  color: count => new Uint32Array(count), opacity: count => new Float32Array(count), symbolSize: count => new Float32Array(count), liftZ: count => new Float32Array(count),
};
function encodeColumns(data: any, mappings: Mappings, stateOf: (valueOrIndex: any) => string, dim: string): boolean {
  const lists = Object.values(mappings), count = data.count(), style = data.getVisual('style') || {}, fill = style[data.getVisual('drawType') || 'fill'], size = data.getVisual('symbolSize');
  if (count < LONG || data.hasItemOption || data.ownVisuals().length || !lists.every(list => list.every(mapping => mapping.columnar))) return false;
  const types = Object.keys(COLUMNS).filter(type => lists.some(list => list.some(mapping => mapping.type === type)));
  if (types.includes('color') && !isString(fill) || types.includes('symbolSize') && !isNumber(size)) return false;
  const start: any = { color: isString(fill) ? pack(fill) : UNSET, opacity: style.opacity ?? 1, symbolSize: size, liftZ: 0 }, bulk: any = data.bulk = { ...data.bulk };
  for (const type of types) bulk[type] = bulk[type]?.slice() || COLUMNS[type](count).fill(start[type]);
  if (types.includes('color')) {
    const names = bulk.names = new Map<number, string>(bulk.names || [[start.color, fill]]);
    for (const list of lists) for (const mapping of list) for (const color of mapping.type === 'color' ? mapping.fixedVisuals : []) names.set(pack(color), color);
  }
  for (let i = 0; i < count; i++) {
    const value = dim == null ? i : data.get(dim, i);
    for (const mapping of mappings[stateOf(value)]) bulk[mapping.type][i] = mapping.number(value);
  }
  return true;
}

/** Applies mappings to every item. `dim` names the mapped values; without it, `stateOf` gets row numbers. */
export function encodeItems(data: any, mappings: Mappings, stateOf: (valueOrIndex: any) => string, dim?: string) {
  if (encodeColumns(data, mappings, stateOf, dim)) return;
  const drawType = data.getVisual('drawType') || 'fill', count = data.count(), optional = data.hasItemOption;
  let i = 0;
  const get: Get = key => key === 'color' ? data.getItemVisual(i, 'style')?.[drawType] : key === 'opacity' ? data.getItemVisual(i, 'style')?.opacity : data.getItemVisual(i, key);
  const put: Put = (key, value) => {
    if (key === 'color') {
      data.ensureUniqueItemVisual(i, 'style')[drawType] = value;
      data.setItemVisual(i, 'colorFromPalette', false);
    } else if (key === 'opacity') data.ensureUniqueItemVisual(i, 'style').opacity = value;
    else data.setItemVisual(i, key, value);
  };
  for (; i < count; i++) {
    if (optional && data.getRawDataItem(i)?.visualMap === false) continue;
    const value = dim == null ? i : data.get(dim, i);
    for (const mapping of mappings[stateOf(value)]) mapping.apply(value, get, put);
  }
}
