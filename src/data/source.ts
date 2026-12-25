// Turns every accepted data shape into a Source: rows, objects, columns, series items or
// typed arrays, plus what is known about their dimensions.
import { grow } from '../util/grow.ts';
import { clone, isArray, isArrayLike, isNumber, isObject, isString, isTypedArray, type Dict } from '../util/util.ts';

export type SourceFormat = 'original' | 'arrayRows' | 'objectRows' | 'keyedColumns' | 'typedArray' | 'unknown';
export interface SourceDim { name: string; displayName?: string; type?: string }
export interface SourceMeta { seriesLayoutBy?: string; sourceHeader?: any; dimensions?: any[] }

/** The value of a series data item, which may be wrapped: `{ value, name, itemStyle }`. */
export const itemValue = (item: any): any => item != null && typeof item === 'object' && !isArray(item) && !(item instanceof Date) && !isTypedArray(item) ? item.value : item;
export const isItemOption = (item: any): boolean => item != null && typeof item === 'object' && !isArray(item) && !(item instanceof Date) && !isTypedArray(item);

export const Ordinal = { Must: 1, Might: 2, Not: 3 };

export class Source {
  data: any; format: SourceFormat; byRow: boolean; seriesLayoutBy: string;
  dimensionsDefine: SourceDim[]; startIndex: number; dimensionsDetectedCount: number; meta: SourceMeta;
  /** The first dimension is the position of the row, which the rows themselves leave out. */
  indexed: boolean;
  /** Parsed columns shared by every series that reads this source. */
  columns: Dict = {};
  /** `data` was made here, not by the user, so that more can be added to it. */
  private own: boolean;
  constructor(fields: Partial<Source>) {
    this.data = fields.data || (fields.format === 'keyedColumns' ? {} : []);
    this.format = fields.format || 'unknown';
    this.seriesLayoutBy = fields.seriesLayoutBy || 'column';
    this.byRow = this.seriesLayoutBy === 'row';
    this.startIndex = fields.startIndex || 0;
    this.dimensionsDetectedCount = fields.dimensionsDetectedCount;
    this.meta = fields.meta || {};
    this.dimensionsDefine = fields.dimensionsDefine;
    this.indexed = !!fields.indexed;
    this.dimensionsDefine?.forEach((dim, i) => { if (dim.type == null && guessOrdinal(this, i) === Ordinal.Must) dim.type = 'ordinal'; });
  }
  get sourceFormat() { return this.format; }
  count(dimCount: number): number {
    const { data } = this;
    if (this.format === 'arrayRows') return this.byRow ? (data[0] ? Math.max(0, data[0].length - this.startIndex) : 0) : Math.max(0, data.length - this.startIndex);
    if (this.format === 'keyedColumns') { const name = this.dimensionsDefine?.[0]?.name, column = name != null ? data[name] : null; return column ? column.length : 0; }
    if (this.format === 'typedArray') return Math.floor(data.length / (dimCount || 1));
    return data.length || 0;
  }
  /** The same with more rows at the end, given the number of rows there are. What the user has given stays as it is. */
  extended(rows: any, count: number, dimCount: number): Source {
    const { data, format, own } = this, typed = isTypedArray(rows);
    let { format: next } = this, merged: any;
    const longer = (list: any[], more: ArrayLike<any>) => {
      const out = own && list.length === count + this.startIndex ? list : Array.prototype.slice.call(list, 0, count + this.startIndex);
      for (let i = 0; i < more.length; i++) out.push(more[i]);
      return out;
    };
    if (format === 'keyedColumns') {
      merged = { ...data };
      for (const key of Object.keys(rows)) merged[key] = longer(data[key] || [], rows[key]);
    } else if (this.byRow) throw new Error('Do not support appendData when set seriesLayoutBy: "row".');
    else if (format !== 'typedArray' && !(typed && !count)) merged = longer(data, rows);
    else {
      const more = typed ? rows : flatten(rows, dimCount), size = count * dimCount;
      merged = format === 'typedArray' ? grow(data.length === size ? data : data.subarray(0, size), size + more.length) : new more.constructor(more.length);
      merged.set(more, size);
      next = 'typedArray';
    }
    const out = new Source({ ...this, data: merged, format: next, columns: undefined } as any);
    out.own = true;
    return out;
  }
  /** One row as the user wrote it. */
  item(index: number, dimCount?: number): any {
    const { data, dimensionsDefine: dims } = this;
    switch (this.format) {
      case 'arrayRows': return this.byRow ? data.map((row: any) => row ? row[index + this.startIndex] : null) : data[index + this.startIndex];
      case 'keyedColumns': return dims.map(dim => data[dim.name]?.[index] ?? null);
      case 'typedArray': return Array.from(data.subarray(index * dimCount, (index + 1) * dimCount));
      default: return this.indexed ? withIndex(data[index], index) : data[index];
    }
  }
  /** A cell; `name` is needed for objects and columns. */
  value(index: number, dim: number, name?: string, dimCount?: number): any {
    const { data } = this;
    switch (this.format) {
      case 'arrayRows': return this.byRow ? data[dim]?.[index + this.startIndex] : data[index + this.startIndex]?.[dim];
      case 'objectRows': return data[index]?.[name];
      case 'keyedColumns': return data[name]?.[index];
      case 'typedArray': return data[index * dimCount + dim];
      default: {
        if (this.indexed && --dim < 0) return index;
        const v = itemValue(data[index]);
        return isArray(v) || isTypedArray(v) ? (v as any)[dim] : v;
      }
    }
  }
}
/** Rows one value after the other. */
const flatten = (rows: any[], dimCount: number): Float64Array => {
  const out = new Float64Array(rows.length * dimCount);
  rows.forEach((row, i) => { const value = itemValue(row); for (let k = 0; k < dimCount; k++) out[i * dimCount + k] = (isArrayLike(value) ? (value as any)[k] : k ? NaN : value) ?? NaN; });
  return out;
};
const withIndex = (item: any, index: number): any => {
  const value = itemValue(item);
  if (!isArray(value)) return item;
  return value === item ? [index, ...value] : { ...item, value: [index, ...value] };
};
/** The same rows, with their position as an additional first dimension. */
export const indexedSource = (source: Source): Source =>
  new Source({ ...source, columns: undefined, indexed: true, dimensionsDetectedCount: source.dimensionsDetectedCount && source.dimensionsDetectedCount + 1 } as any);

export function detectFormat(data: any): SourceFormat {
  if (isTypedArray(data)) return 'typedArray';
  if (isArray(data)) {
    if (!data.length) return 'arrayRows';
    for (const item of data) { if (item == null) continue; return isArray(item) || isTypedArray(item) ? 'arrayRows' : isObject(item) ? 'objectRows' : 'unknown'; }
  } else if (isObject(data)) for (const key in data) if (isArrayLike(data[key])) return 'keyedColumns';
  return 'unknown';
}

export function createSource(data: any, meta: SourceMeta = {}, format?: SourceFormat): Source {
  format = format || detectFormat(data);
  const { seriesLayoutBy, sourceHeader } = meta;
  let define: any[] = meta.dimensions, startIndex: number, detected: number;
  const travel = (cb: (v: any, i: number) => void, limit: number) => {
    const n = seriesLayoutBy === 'row' ? data.length : (data[0] || []).length;
    for (let i = 0; i < n && i < limit; i++) cb(seriesLayoutBy === 'row' ? (data[i] ? data[i][0] : null) : data[0][i], i);
  };
  if (data) {
    if (format === 'arrayRows') {
      if (sourceHeader === 'auto' || sourceHeader == null) travel(v => { if (v != null && v !== '-') { if (isString(v)) { if (startIndex == null) startIndex = 1; } else startIndex = 0; } }, 10);
      else startIndex = isNumber(sourceHeader) ? sourceHeader : sourceHeader ? 1 : 0;
      if (!define && startIndex === 1) { define = []; travel((v, i) => { define[i] = v != null ? v + '' : ''; }, Infinity); }
      detected = define ? define.length : seriesLayoutBy === 'row' ? data.length : data[0] ? data[0].length : null;
    } else if (format === 'objectRows') {
      if (!define) { const seen = new Set<string>(); for (const row of data) if (row) for (const key of Object.keys(row)) seen.add(key); if (seen.size) define = Array.from(seen); }
    } else if (format === 'keyedColumns') define = define || Object.keys(data);
    else if (format === 'original') { const first = itemValue(data[0]); detected = (isArray(first) || isTypedArray(first)) && (first as any).length || 1; }
  }
  return new Source({ data, format, seriesLayoutBy, dimensionsDefine: normalizeDimensions(define), startIndex, dimensionsDetectedCount: detected, meta: clone(meta) } as any);
}
export const sourceFromSeriesData = (data: any) => new Source({ data, format: isTypedArray(data) ? 'typedArray' : 'original' } as any);

function normalizeDimensions(define: any[]): SourceDim[] {
  if (!define) return;
  const seen = new Map<string, number>();
  return Array.from(define, raw => {
    const { name, displayName, type } = isObject(raw) ? raw : { name: raw } as any;
    const dim: SourceDim = { name, displayName, type };
    if (name == null) return dim;
    dim.name = name + '';
    dim.displayName = displayName ?? dim.name;
    const count = seen.get(dim.name);
    if (count) { seen.set(dim.name, count + 1); dim.name += '-' + count; } else seen.set(dim.name, 1);
    return dim;
  });
}

export function guessOrdinal(source: Source, dimIndex: number): number {
  const { data, format } = source, def = source.dimensionsDefine?.[dimIndex];
  if (isTypedArray(data)) return Ordinal.Not;
  if (def?.type != null) return def.type === 'ordinal' ? Ordinal.Must : Ordinal.Not;
  if ((format === 'objectRows' || format === 'keyedColumns') && !def?.name) return Ordinal.Not;
  if (format === 'keyedColumns' && (!data[def.name] || isTypedArray(data[def.name]))) return Ordinal.Not;
  const n = format === 'keyedColumns' ? data[def.name].length : format === 'arrayRows' && source.byRow ? (data[dimIndex] || []).length : data.length;
  for (let i = 0; i < n && i < 5; i++) {
    if (format === 'original' && !isArray(itemValue(data[i]))) return Ordinal.Not;
    const v = source.value(i, dimIndex, def?.name);
    if (v != null && isFinite(Number(v)) && v !== '') return isString(v) ? Ordinal.Might : Ordinal.Not;
    if (isString(v) && v !== '-') return Ordinal.Must;
  }
  return Ordinal.Not;
}

/** Picks the name and value columns for charts such as pie, where neither is an axis. */
export function encodeByName(source: Source, dimCount: number, fromDataset: boolean): Dict<number[]> {
  if (!fromDataset) return {};
  let nameDim: number;
  if (source.format === 'objectRows' || source.format === 'keyedColumns') { const i = source.dimensionsDefine.findIndex(d => d.name === 'name'); if (i >= 0) nameDim = i; }
  const a: any = {}, b: any = {}, guesses: number[] = [];
  let found: any;
  for (let i = 0; i < Math.min(5, dimCount) && !found; i++) {
    const guess = guessOrdinal(source, i), numeric = guess === Ordinal.Not;
    guesses.push(guess);
    if (numeric && a.v == null && i !== nameDim) a.v = i;
    if (a.n == null || a.n === a.v || (!numeric && guesses[a.n] === Ordinal.Not)) a.n = i;
    if (a.v != null && a.n != null && guesses[a.n] !== Ordinal.Not) found = a;
    if (!numeric) {
      if (guess === Ordinal.Might && b.v == null && i !== nameDim) b.v = i;
      if (b.n == null || b.n === b.v) b.n = i;
    }
  }
  found = found || (a.v != null && a.n != null ? a : b.v != null && b.n != null ? b : null);
  if (!found) return {};
  const name = nameDim ?? found.n;
  return { value: [found.v], itemName: [name], seriesName: [name] };
}

/** Default columns for series on axes: the first column is the category, later series take later columns. */
export function encodeByAxes(coordDims: any[], record: { category: number; value: number }): Dict<number[]> {
  const encode: Dict<number[]> = {}, itemName: number[] = [], seriesName: number[] = [];
  const size = (dim: any) => dim.dimsDef ? dim.dimsDef.length : 1;
  const base = coordDims.findIndex(dim => dim.type === 'ordinal');
  if (record.category < 0) record.category = base >= 0 ? size(coordDims[base]) : 1;
  coordDims.forEach((dim, i) => {
    const list: number[] = (encode[dim.name] = []), n = size(dim);
    const push = (from: number, ...targets: number[][]) => { for (let k = 0; k < n; k++) for (const t of targets) t.push(from + k); };
    if (base < 0) { push(record.value, list, seriesName); record.value += n; } else if (base === i) push(0, list, itemName);
    else { push(record.category, list, seriesName); record.category += n; }
  });
  if (itemName.length) encode.itemName = itemName;
  if (seriesName.length) encode.seriesName = seriesName;
  return encode;
}
