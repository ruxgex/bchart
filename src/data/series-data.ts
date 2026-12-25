// Columnar storage for one series. Numeric columns are Float64Arrays, parsed the first time
// they are read; long ones live in wasm memory so the core works on them without copying.
import { Model } from '../model/model.ts';
import { unpack } from '../util/color.ts';
import { grow } from '../util/grow.ts';
import { each, isArray, isFunction, isNumber, isObject, isString, type Dict } from '../util/util.ts';
import { Buf, core, scratch } from '../wasm/core.ts';
import { DataDiffer } from './differ.ts';
import { cloneDimension, type Dimension, VISUAL_DIMS } from './dimensions.ts';
import { isItemOption, itemValue, sourceFromSeriesData, Source } from './source.ts';
import { parseValue } from './transform.ts';

/** From this many rows on, columns are allocated in wasm memory. */
export const LARGE = 4096;

const inRange = (view: ArrayLike<number>, from: number, to: number, above: number): [number, number] => {
  let lo = Infinity, hi = -Infinity;
  for (let i = from; i < to; i++) {
    const x = +view[i];
    if (!(x > above)) continue;
    if (x < lo) lo = x;
    if (x > hi) hi = x;
  }
  return [lo, hi];
};

export class Column {
  buf: Buf<'f64'>;
  private local: Float64Array;
  /** Strings of an ordinal dimension that no axis owns. */
  values: any[];
  private again: () => Column;
  /** The one with the same rows and more. */
  private longer: Column;
  /** So many rows from the start on are known to be in order, or not to be. */
  private order = { rows: 0, sorted: true };
  /** The extents above some limits, of so many rows from the start on. */
  private extents = new Map<number, { rows: number; lo: number; hi: number }>();

  constructor(readonly length: number, from?: Column) {
    if (from?.buf) this.buf = from.buf.extended(length);
    else if (length >= LARGE && core()) {
      this.buf = new Buf('f64', length);
      if (from) this.buf.view.set(from.view);
    } else this.local = from ? grow(from.view, length) : new Float64Array(length);
    if (!from) return;
    this.order = { ...from.order };
    from.extents.forEach((extent, above) => { this.extents.set(above, { ...extent }); });
  }
  static of(values: any[]) {
    const column: Column = Object.create(Column.prototype);
    return Object.assign(column, { length: values.length, values, order: { rows: 0, sorted: false }, extents: new Map() });
  }
  /** A column that begins with the rows of this one; the others have to be written. */
  extended(length: number): Column { return this.longer = new Column(length, this); }

  get view(): any { return this.values || (this.buf ? this.buf.view : this.local ||= this.reread()); }
  private reread(): Float64Array {
    let column: Column = this;
    while (!column.buf && !column.local && column.longer) column = column.longer;
    return (column === this ? this.again() : column).view.slice(0, this.length);
  }
  /** The column in wasm memory, copied there if it was too short to start in it. */
  wasm(): Buf<'f64'> { if (!this.buf) { this.buf = Buf.from('f64', this.view); this.local = null; } return this.buf; }
  /** Leaves wasm memory. The values stay readable: `again` reads them anew when somebody asks, without it they are copied. */
  release(again?: () => Column) {
    if (!this.buf) return;
    if (again) this.again = again; else if (!this.longer) this.local = this.buf.view.slice();
    this.buf.free();
    this.buf = null;
  }

  /** The rows are the numbers from 0 on. */
  isCount() { this.order = { rows: this.length, sorted: true }; return this; }
  isSorted(): boolean {
    const { order, length, buf } = this;
    if (order.sorted && order.rows < length) {
      let from = Math.max(order.rows, 1);
      if (buf) order.sorted = !!core().bc_is_sorted(buf.ptr + (from - 1) * 8, length - from + 1);
      else for (const { view } = this; order.sorted && from < length; from++) order.sorted = view[from] >= view[from - 1];
      order.rows = length;
    }
    return order.sorted;
  }
  /** Smallest and largest value above a limit; rows whose extent is known are not looked at again. */
  extent(above: number): [number, number] {
    let known = this.extents.get(above);
    if (!known) this.extents.set(above, known = { rows: 0, lo: Infinity, hi: -Infinity });
    if (known.rows < this.length) {
      const [lo, hi] = this.extentOf(known.rows, this.length, above);
      if (lo < known.lo) known.lo = lo;
      if (hi > known.hi) known.hi = hi;
      known.rows = this.length;
    }
    return [known.lo, known.hi];
  }
  extentOf(from: number, to: number, above: number): [number, number] {
    if (to - from < LARGE || !core() || this.values) return inRange(this.view, from, to, above);
    const { ptr } = this.wasm();
    return scratch(alloc => {
      const out = alloc('f64', 2);
      core().bc_extent(ptr + from * 8, to - from, above, out.ptr, 2);
      return [out.view[0], out.view[1]];
    });
  }
}

/** What all copies of some data share: they have the same rows, or begin with them. */
interface Stem {
  rows: number;
  /** Everything that has been read from the source. */
  columns: Map<string, Column>;
  /** Where the rows are on screen. */
  places?: Places;
}
/** Positions of the first rows, for as long as `key`, which describes how they come about, stays the same. */
export interface Places { readonly key: string; points: Float32Array }

/** One value per row, for series too long to hold an object per item. */
export interface BulkVisuals {
  color?: Uint32Array; opacity?: Float32Array; symbolSize?: Float32Array; liftZ?: Float32Array;
  /** How colours were written that were not computed. */
  names?: Map<number, string>;
}

const columnKey = (dim: Dimension) => `${dim.index}|${dim.type}|${dim.name}`;

let uid = 0;
export const EMPTY_ID = 'e\0\0';

export class SeriesData {
  type = 'list';
  uid = ++uid;
  dimensions: string[];
  hasItemOption = true;
  graph: any; tree: any;
  private dimList: Dimension[];
  private dimMap = new Map<string, Dimension>();
  private encodes: Dict<string[]> = {};
  private cols = new Map<string, Column>();
  private stem: Stem;
  /** Columns that longer ones have replaced. */
  private past: Column[] = [];
  private source: Source;
  private dimCount = 0;
  private valueGetter: any;
  /** Index of the dimension that holds the row number: the category of plain values. */
  private rowDim = -1;
  private names: string[] = []; private ids: string[] = [];
  /** Ids by row of the source, filled when they are first asked for. */
  private made: string[] = null;
  private total = 0;
  private from = 0;
  private n = 0;
  private picked: Uint32Array = null;
  private calc: Dict = {};
  private visual: Dict = {}; private itemVisuals: any[] = []; private layout: Dict = {}; private itemLayouts: any[] = []; private graphicEls: any[] = [];
  private extents = new Map<string, [number, number]>();
  private inverted = new Map<string, Map<number, number>>();
  private blank: Model;
  private linked: Dict<SeriesData> = null; dataType: string;
  /** Knows how the linked data relate: a graph or a tree. */
  private struct: { key: 'graph' | 'tree'; of: any } = null;
  userOutput: any;

  constructor(dims: (string | Partial<Dimension>)[], public hostModel: any) {
    this.dimList = dims.map((d, i) => isString(d) ? { name: d, otherDims: {}, index: i } as Dimension : cloneDimension({ index: i, otherDims: {}, ...d } as Dimension));
    for (const dim of this.dimList) if (dim.coordDim == null) { dim.coordDim = dim.name; dim.coordDimIndex = 0; }
    this.describe();
  }
  private describe() {
    this.dimensions = this.dimList.map(d => d.name);
    this.dimMap = new Map(this.dimList.map(d => [d.name, d]));
    const encode: Dict<string[]> = (this.encodes = {}), user: Dict<number[]> = {};
    const list = (key: string, target: Dict<any[]> = encode) => target[key] || (target[key] = []);
    let label: string[] = [], tooltip: string[] = [];
    for (const dim of this.dimList) {
      if (dim.coordDim) {
        list(dim.coordDim)[dim.coordDimIndex || 0] = dim.name;
        if (!dim.isExtraCoord) {
          if (dim.type !== 'ordinal' && dim.type !== 'time') label[0] = dim.name;
          list(dim.coordDim, user)[dim.coordDimIndex || 0] = dim.index;
        }
        if (dim.defaultTooltip) tooltip.push(dim.name);
      }
      for (const role of VISUAL_DIMS) if (dim.otherDims[role] != null && (dim.otherDims as any)[role] !== false) list(role)[dim.otherDims[role]] = dim.name;
    }
    if (encode.label?.length) label = encode.label.slice();
    if (encode.tooltip?.length) tooltip = encode.tooltip.slice(); else if (!tooltip.length) tooltip = label.slice();
    encode.defaultedLabel = label; encode.defaultedTooltip = tooltip;
    this.userOutput = { encode: user, get: () => ({ fullDimensions: this.dimList.filter(d => !d.isCalculationCoord).map(d => d.name), encode: user }) };
  }

  // ---- loading
  initData(data: any, names?: string[], valueGetter?: (item: any, dim: string, index: number, dimIndex: number) => any, rowDim = -1) {
    const source = data instanceof Source ? data : sourceFromSeriesData(data || []);
    this.source = source;
    this.valueGetter = valueGetter;
    this.rowDim = rowDim;
    this.dimCount = this.dimList.filter(d => !d.isCalculationCoord).length;
    this.names = names ? names.slice() : [];
    this.ids = [];
    this.stem = { rows: 0, columns: new Map() };
    this.hasItemOption = false;
    this.readRows(source.count(this.dimCount));
  }
  /** Adds rows after the existing ones. On average this takes time in proportion to what is added. */
  appendData(rows: any) {
    const { stem, total } = this, source = this.source.extended(rows, total, this.dimCount), count = source.count(this.dimCount);
    if (count === total) return;
    this.source = source;
    for (const [name, column] of stem.columns) {
      this.past.push(column);
      stem.columns.set(name, this.parse(this.dimMap.get(name), column, count));
    }
    this.readRows(count);
  }
  /** Whether this copy has all the rows of the original, or has had them before more were added. */
  get isWhole() { return !this.picked && !this.from && this.n === this.total && !this.linked && !this.dimList.some(dim => dim.isCalculationCoord); }
  /** Takes over rows added to the data this is a copy of, and keeps what is known about the others. */
  follow(raw: SeriesData) {
    const { source, total, names, ids, hasItemOption, stem } = raw;
    Object.assign(this, { source, total, names, ids, hasItemOption, n: total, made: null, cols: new Map(stem.columns) });
    this.extents.clear();
    this.inverted.clear();
  }
  /** Takes over rows that the source has got. */
  private readRows(total: number) {
    const { source, stem } = this, from = stem.rows, items = source.data;
    this.total = this.n = stem.rows = total;
    this.from = 0;
    this.picked = this.made = this.bulk = null;
    this.itemVisuals = [];
    this.itemLayouts = [];
    this.extents.clear();
    this.inverted.clear();
    this.cols = new Map(stem.columns);
    if (source.format === 'original') for (let i = from; i < total && !this.hasItemOption; i++) this.hasItemOption = isItemOption(items[i]);
    // An axis without `data` learns its categories from the series, so those columns cannot wait.
    for (const dim of this.dimList) if (dim.ordinalMeta?.collecting) this.column(dim.name);
    if (!this.hasItemOption) return;
    for (let i = from; i < total; i++) {
      const item = items[i];
      if (!isItemOption(item)) continue;
      if (item.name != null && this.names[i] == null) this.names[i] = item.name + '';
      if (item.id != null) this.ids[i] = item.id + '';
    }
  }

  /** Reads a dimension from the source, but no longer the rows that are in `known`. */
  private parse(dim: Dimension, known?: Column, n = this.total): Column {
    const { source, dimCount, valueGetter } = this, k = dim.index, name = dim.name, type = dim.type, meta = dim.ordinalMeta, from = known ? known.length : 0;
    if (k === this.rowDim) {
      const column = known ? known.extended(n) : new Column(n), out = column.view as Float64Array;
      for (let i = from; i < n; i++) out[i] = meta?.collecting ? meta.parseAndCollect(i) : i;
      return column.isCount();
    }
    const key = columnKey(dim), sharable = this.isSharable(dim);
    if (sharable && !known && source.columns[key]?.length === n) return source.columns[key];
    let column: Column;
    if (type === 'ordinal' && !meta) {
      const values = known ? known.values.slice() : [];
      for (let i = from; i < n; i++) values.push(valueGetter ? valueGetter.call(this, source.item(i, dimCount), name, i, k) : source.value(i, k, name, dimCount));
      column = Column.of(values);
    } else {
      column = known ? known.extended(n) : new Column(n);
      const out = column.view as Float64Array, { data, startIndex: start, format } = source, plain = !meta && !valueGetter && type !== 'time';
      const toNumber = (v: any) => typeof v === 'number' ? v : v == null || v === '' ? NaN : Number(v);
      if (plain && format === 'typedArray') {
        if (dimCount === 1) out.set(data.subarray(from, n), from);
        else for (let i = from, j = from * dimCount + k; i < n; i++, j += dimCount) out[i] = data[j];
      } else if (plain && format === 'original') {
        const at = source.indexed ? k - 1 : k;
        for (let i = from; i < n; i++) {
          let v = data[i];
          if (typeof v !== 'number') { if (!isArray(v)) v = itemValue(v); if (isArray(v)) v = v[at]; }
          out[i] = toNumber(v);
        }
      } else if (plain && format === 'arrayRows' && !source.byRow) for (let i = from; i < n; i++) out[i] = toNumber(data[i + start]?.[k]);
      else for (let i = from; i < n; i++) {
        const raw = valueGetter ? valueGetter.call(this, source.item(i, dimCount), name, i, k) : source.value(i, k, name, dimCount);
        out[i] = toNumber(meta ? meta.parseAndCollect(raw) ?? NaN : parseValue(raw, type));
      }
    }
    if (sharable) source.columns[key] = column;
    return column;
  }
  /** Whether a column holds just what the source says, the same for everybody who reads it. */
  private isSharable(dim: Dimension) { return !dim.isCalculationCoord && dim.index !== this.rowDim && !dim.ordinalMeta && !this.valueGetter; }
  /** Raw column, before filtering. Read `.view` again after anything that may allocate in wasm. */
  column(dim: any): Column {
    const name = this.getDimension(dim);
    let column = this.cols.get(name);
    if (!column) {
      const info = this.dimMap.get(name), { rows, columns } = this.stem || {} as Stem;
      if (!info || info.isCalculationCoord) return null;
      // Copies of the same data read it once.
      const same = rows === this.total;
      column = same && columns.get(name) || this.parse(info);
      if (same) columns.set(name, column);
      this.cols.set(name, column);
    }
    return column;
  }
  setColumn(name: string, column: Column, info?: Partial<Dimension>) {
    if (!this.dimMap.has(name)) { this.dimList = this.dimList.concat({ name, otherDims: {}, index: this.dimList.length, coordDimIndex: this.dimList.length, ...info } as Dimension); this.describe(); }
    this.cols.set(name, column);
    this.extents.delete(name);
  }
  /** Everything this data may still need. */
  *columns(): Iterable<Column> {
    yield* this.cols.values();
    if (this.stem?.rows === this.total) yield* this.stem.columns.values();
  }
  /** Gives the memory of long columns back to the core, for data that has been replaced. Those in `kept` belong to others, too. */
  release(kept?: Set<Column>) {
    const { columns } = this.source;
    this.releasePast(kept);
    for (const list of [this.cols, this.stem.columns]) {
      for (const [name, column] of list) {
        if (!column.buf || kept?.has(column)) continue;
        const dim = this.dimMap.get(name), shared = columns[columnKey(dim)] === column;
        if (shared) delete columns[columnKey(dim)];
        column.release(shared && this.isSharable(dim) ? () => this.parse(dim) : null);
      }
    }
  }
  /** The same for columns that have got longer since. */
  releasePast(kept?: Set<Column>) {
    for (const column of this.past) if (!kept?.has(column)) column.release();
    this.past = [];
  }
  private ownColumn(name: string): Column { const c = new Column(this.total); this.setColumn(name, c); return c; }

  // ---- dimensions
  getDimension(dim: any): string { if (isNumber(dim) || (dim != null && !isNaN(dim) && !this.dimMap.has(dim))) return this.dimList.find(d => d.index === +dim && !d.isCalculationCoord)?.name ?? this.dimensions[+dim]; return dim; }
  getDimensionInfo(dim: any): any { return this.dimMap.get(this.getDimension(dim)); }
  getDimensionIndex(dim: any): number { const info = this.dimMap.get(dim); return info ? info.index : isNumber(dim) ? dim : -1; }
  mapDimension(role: string, at = 0): string { return this.encodes[role]?.[at]; }
  mapDimensionsAll(role: string): string[] { return (this.encodes[role] || []).slice(); }
  getDimensionsOnCoord(): string[] { return this.dimList.filter(d => !d.isExtraCoord).map(d => d.name); }
  getStore() { return this; }
  get sourceDimCount() { return this.dimCount; }
  getSource() { return this.source; }

  // ---- reading
  count() { return this.n; }
  get rawTotal() { return this.total; }
  getRawIndex(i: number): number { return i < 0 || i >= this.n ? -1 : this.picked ? this.picked[i] : this.from + i; }
  /** Set when the visible rows are one unbroken stretch, which lets kernels run without an index list. */
  get contiguous(): number { return this.picked ? -1 : this.from; }
  get rows(): Uint32Array { return this.picked; }
  /**
   * Positions of all rows, of which only those are worked out that are new: `fill` writes them from the given row on.
   * Without a `key`, or when rows are filtered out, nothing is remembered. The list must not be changed.
   */
  placesOf(key: string, fill: (points: Float32Array, from: number) => void): Places {
    const { n, stem } = this;
    if (!key || this.picked || this.from || n !== stem.rows) {
      const points = new Float32Array(n * 2);
      fill(points, 0);
      return { key: null, points };
    }
    let { places } = stem, from = 0;
    if (places?.key !== key) places = stem.places = { key, points: new Float32Array(n * 2) };
    else if ((from = places.points.length / 2) < n) places.points = grow(places.points, n * 2);
    if (from < n) fill(places.points, from);
    return places;
  }
  get(dim: any, i: number): any {
    if (!(i >= 0 && i < this.n)) return NaN;
    const c = this.cols.get(dim) || this.column(dim);
    return c ? c.view[this.picked ? this.picked[i] : this.from + i] : NaN;
  }
  getByRawIndex(dim: any, raw: number): any { const c = this.column(dim); return c && raw >= 0 && raw < this.total ? c.view[raw] : NaN; }
  getValues(dims: any, i?: number): any[] { if (!isArray(dims)) { i = dims; dims = this.dimensions.filter(d => this.column(d)); } return dims.map((d: any) => this.get(d, i)); }
  hasValue(i: number): boolean { return this.getDimensionsOnCoord().every(d => { const v = this.get(d, i); return isString(v) || !isNaN(v); }); }
  getName(i: number): string { return this.nameAt(this.getRawIndex(i)); }
  /** Whether any item may have a name. */
  hasNames(): boolean { return !!this.names.length || !!this.encodes.itemName?.length; }
  private nameAt(raw: number): string {
    const own = this.names[raw];
    if (own != null) return own;
    const v = this.role('itemName', raw);
    return v == null ? '' : v;
  }
  private role(role: string, raw: number): string {
    const dim = this.encodes[role]?.[0];
    if (dim == null) return null;
    const v = this.getByRawIndex(dim, raw), meta = this.dimMap.get(dim).ordinalMeta;
    const text = meta ? meta.categories[v] : v;
    return text == null || (typeof text === 'number' && isNaN(text)) ? null : text + '';
  }
  /** The item's own id, else its name (with a number when it comes again), else its place. */
  getId(i: number): string { return this.idAt(this.getRawIndex(i)); }
  private idAt(raw: number): string { return (this.made || (this.made = this.makeIds()))[raw] ?? EMPTY_ID + raw; }
  private makeIds(): string[] {
    const out = this.ids.slice(), { total, names } = this, dim = this.encodes.itemName?.[0], meta = dim == null ? null : this.dimMap.get(dim).ordinalMeta;
    if (this.encodes.itemId) { for (let raw = 0; raw < total; raw++) out[raw] ??= this.role('itemId', raw); return out; }
    if (this.source.format === 'typedArray' || dim == null && !names.length) return out;
    if (meta && !names.length && meta.isUnique()) {
      const { view } = this.column(dim), { categories } = meta, used = new Uint32Array(categories.length);
      for (let raw = 0; raw < total; raw++) {
        const at = view[raw], name = categories[at];
        if (out[raw] == null && name != null) out[raw] = used[at]++ ? name + '__ec__' + used[at] : name + '';
      }
      return out;
    }
    const used = new Map<string, number>();
    for (let raw = 0; raw < total; raw++) {
      const name = out[raw] == null ? names[raw] ?? this.role('itemName', raw) : null;
      if (name == null) continue;
      const times = (used.get(name) || 0) + 1;
      used.set(name, times);
      out[raw] = times > 1 ? name + '__ec__' + times : name;
    }
    return out;
  }
  hasOwnId(i: number) { const raw = this.getRawIndex(i); return this.ids[raw] != null || this.role('itemId', raw) != null; }
  getGroupId(i: number): any { const raw = this.getRawIndex(i), item = this.hasItemOption ? this.getRawDataItem(i) : null; return item?.groupId ?? this.role('itemGroupId', raw); }
  getChildGroupId(i: number): any { const raw = this.getRawIndex(i), item = this.hasItemOption ? this.getRawDataItem(i) : null; return item?.childGroupId ?? this.role('itemChildGroupId', raw); }
  /** What identifies the rows across updates: their ids, each one different. */
  keys(): string[] {
    const out: string[] = new Array(this.n), seen = new Map<string, number>();
    for (let i = 0; i < this.n; i++) {
      const id = this.getId(i), used = seen.get(id) || 0;
      seen.set(id, used + 1);
      out[i] = used ? id + '\0' + used : id;
    }
    return out;
  }
  /** Compares with the data of an earlier update. */
  diff(before?: SeriesData): DataDiffer { return new DataDiffer(before ? before.keys() : [], this.keys()); }
  getRawDataItem(i: number): any { return this.source.item(this.getRawIndex(i), this.dimCount); }
  /** Whether the option has settings for item `i`: any at all, or one of `keys`. */
  hasOwn(i: number, keys?: readonly string[]): boolean {
    const item = this.hasItemOption ? this.source.data[this.getRawIndex(i)] : null;
    return isItemOption(item) && (!keys || keys.some(key => item[key] != null));
  }
  getItemModel(i: number): any {
    const { source } = this, item = source.data[this.getRawIndex(i)];
    // Extensions find the row itself in `option` when it is an array.
    if (this.hasItemOption ? isItemOption(item) : isArray(item) && source.format === 'original') return new Model(item, this.hostModel, this.hostModel?.ecModel);
    return this.blank || (this.blank = new Model({}, this.hostModel, this.hostModel?.ecModel));
  }
  indexOfRawIndex(raw: number): number {
    if (raw < 0 || raw >= this.total) return -1;
    if (!this.picked) return raw >= this.from && raw < this.from + this.n ? raw - this.from : -1;
    let lo = 0, hi = this.n - 1;
    while (lo <= hi) { const mid = (lo + hi) >> 1; if (this.picked[mid] < raw) lo = mid + 1; else if (this.picked[mid] > raw) hi = mid - 1; else return mid; }
    return -1;
  }
  indexOfName(name: string): number { for (let i = 0; i < this.n; i++) if (this.getName(i) === name) return i; return -1; }
  /** Raw row whose `dim` equals `value`; used to look rows up by category. */
  rawIndexOf(dim: string, value: number): number {
    let index = this.inverted.get(dim);
    if (!index) {
      const view = this.column(dim)?.view;
      index = new Map();
      if (view) for (let i = 0; i < this.total; i++) if (!isNaN(view[i])) index.set(view[i], i);
      this.inverted.set(dim, index);
    }
    return index.get(value) ?? -1;
  }
  indicesOfNearest(dim: string, value: number, maxDistance = Infinity): number[] {
    const view = this.column(dim)?.view, out: number[] = [];
    if (!view) return out;
    let best = Infinity, bestDiff = -1;
    if (this.n > 512 && this.isSorted(dim)) {
      let lo = 0, hi = this.n - 1;
      while (lo < hi) { const mid = (lo + hi) >> 1; if (view[this.getRawIndex(mid)] < value) lo = mid + 1; else hi = mid; }
      let at = lo;
      if (lo > 0 && Math.abs(view[this.getRawIndex(lo - 1)] - value) <= Math.abs(view[this.getRawIndex(lo)] - value)) at = lo - 1;
      const found = view[this.getRawIndex(at)];
      if (!(Math.abs(found - value) <= maxDistance)) return out;
      while (at > 0 && view[this.getRawIndex(at - 1)] === found) at--;
      for (; at < this.n && view[this.getRawIndex(at)] === found && out.length < 100; at++) out.push(at);
      return out;
    }
    for (let i = 0; i < this.n; i++) {
      const diff = value - view[this.picked ? this.picked[i] : this.from + i], dist = Math.abs(diff);
      if (dist <= maxDistance && (dist < best || (dist === best && diff >= 0 && bestDiff < 0))) { best = dist; bestDiff = diff; out.length = 0; }
      if (dist <= maxDistance && diff === bestDiff) out.push(i);
    }
    return out;
  }
  isSorted(dim: string): boolean { return !!this.column(dim)?.isSorted(); }

  // ---- extents
  /** `filter`: only values above this number count, or ECharts' `{ g, ge, l, le }`. */
  getDataExtent(dim: any, filter?: any): [number, number] {
    if (filter?.ge != null || filter?.l != null || filter?.le != null) {
      const { g = -Infinity, ge = -Infinity, l = Infinity, le = Infinity } = filter, out: [number, number] = [Infinity, -Infinity];
      this.each(dim, (x: any) => { if (x > g && x >= ge && x < l && x <= le) { if (x < out[0]) out[0] = x; if (x > out[1]) out[1] = x; } });
      return out;
    }
    const above: number = typeof filter === 'number' ? filter : filter?.g ?? -Infinity;
    const name = this.getDimension(dim), key = above === -Infinity ? name : name + '>' + above;
    const cached = this.extents.get(key);
    if (cached) return cached.slice() as any;
    const { from, n, picked } = this, column = this.column(name);
    let out: [number, number] = [Infinity, -Infinity];
    if (column && n) {
      if (!picked) out = !from && n === column.length && this.stem?.columns.get(name) === column ? column.extent(above) : column.extentOf(from, from + n, above);
      else if (n >= LARGE && core() && !column.values) {
        const buf = column.wasm();
        scratch(alloc => {
          const res = alloc('f64', 2), rows = alloc('u32', picked);
          core().bc_extent_at(buf.ptr, buf.len, rows.ptr, rows.len, above, res.ptr, 2);
          out = [res.view[0], res.view[1]];
        });
      } else {
        const { view } = column;
        out = inRange(Array.from(picked, raw => view[raw]), 0, n, above);
      }
    }
    this.extents.set(key, out);
    return out.slice() as any;
  }
  getApproximateExtent(dim: any): [number, number] { return this.calc['approx:' + this.getDimension(dim)] || this.getDataExtent(dim); }
  setApproximateExtent(extent: number[], dim: any) { this.calc['approx:' + this.getDimension(dim)] = extent.slice(); }
  getSum(dim: any): number { let sum = 0; for (let i = 0; i < this.n; i++) { const v = this.get(dim, i); if (!isNaN(v)) sum += v; } return sum; }
  getMedian(dim: any): number {
    const list: number[] = [];
    for (let i = 0; i < this.n; i++) { const v = this.get(dim, i); if (!isNaN(v)) list.push(v); }
    list.sort((a, b) => a - b);
    const n = list.length;
    return !n ? 0 : n % 2 ? list[(n - 1) / 2] : (list[n / 2] + list[n / 2 - 1]) / 2;
  }

  // ---- walking
  private spread(dims: any, cb: any, ctx: any): [string[], Function, any] {
    if (isFunction(dims)) return [[], dims, cb];
    return [(isArray(dims) ? dims : [dims]).map((d: any) => this.getDimension(d)), cb, ctx];
  }
  each(dims: any, cb?: any, ctx?: any) {
    const [names, fn, self] = this.spread(dims, cb, ctx), context = self || this;
    if (names.length === 0) for (let i = 0; i < this.n; i++) fn.call(context, i);
    else if (names.length === 1) for (let i = 0; i < this.n; i++) fn.call(context, this.get(names[0], i), i);
    else if (names.length === 2) for (let i = 0; i < this.n; i++) fn.call(context, this.get(names[0], i), this.get(names[1], i), i);
    else for (let i = 0; i < this.n; i++) fn.call(context, ...names.map(d => this.get(d, i)), i);
  }
  mapArray(dims: any, cb?: any, ctx?: any): any[] {
    const [names, fn, self] = this.spread(dims, cb, ctx), out: any[] = [];
    this.each(names.length ? names : function (this: any, ...a: any[]) { out.push(fn.apply(self || this, a)); }, names.length ? function (this: any, ...a: any[]) { out.push(fn.apply(self || this, a)); } : undefined);
    return out;
  }
  map(dims: any, cb: any, ctx?: any): SeriesData { const out = this.cloneShallow(); out.modify(dims, cb, ctx); return out; }
  modify(dims: any, cb: any, ctx?: any) {
    const names = (isArray(dims) ? dims : [dims]).map((d: any) => this.getDimension(d));
    const read = names.map((d: string) => this.column(d)), write = names.map((d: string, i: number) => { const c = new Column(this.total); if (read[i]) c.view.set(read[i].view); return c; });
    for (let i = 0; i < this.n; i++) {
      const raw = this.getRawIndex(i);
      const result = cb.call(ctx || this, ...read.map((c: Column) => c ? c.view[raw] : NaN), i);
      if (result == null) continue;
      if (isArray(result)) result.forEach((v: number, k: number) => { write[k].view[raw] = v; }); else write[0].view[raw] = result;
    }
    names.forEach((d: string, i: number) => { this.cols.set(d, write[i]); this.extents.delete(d); });
  }

  // ---- filtering
  private setRows(rows: Uint32Array | number[], count = rows.length) {
    let run = true;
    for (let i = 1; i < count; i++) if (rows[i] !== rows[i - 1] + 1) { run = false; break; }
    if (run) { this.picked = null; this.from = count ? rows[0] : 0; } else this.picked = rows instanceof Uint32Array ? rows.slice(0, count) : Uint32Array.from(rows);
    this.n = count;
    this.rowsChanged();
  }
  private rowsChanged() {
    this.extents.clear();
    this.itemVisuals = []; this.bulk = null; this.itemLayouts = [];
    if (this.isMain) this.struct.of.update();
  }
  filterSelf(dims: any, cb?: any, ctx?: any): this {
    const [names, fn, self] = this.spread(dims, cb, ctx), keep: number[] = [];
    for (let i = 0; i < this.n; i++) if (names.length ? fn.call(self || this, ...names.map(d => this.get(d, i)), i) : fn.call(self || this, i)) keep.push(this.getRawIndex(i));
    if (keep.length < this.n) this.setRows(keep);
    return this;
  }
  /** Keeps rows whose values fall in every range. Rows without a value are kept, as gaps. */
  selectRange(ranges: Dict<[number, number]>): this {
    for (const dim of Object.keys(ranges)) {
      const [lo, hi] = ranges[dim], c = this.column(dim);
      if (!c || !this.n) continue;
      if (!this.picked && this.isSorted(dim)) {
        const v = c.view, bound = (x: number, after: boolean) => { let a = this.from, b = this.from + this.n; while (a < b) { const mid = (a + b) >> 1; if (after ? v[mid] <= x : v[mid] < x) a = mid + 1; else b = mid; } return a; };
        const a = bound(lo, false), b = bound(hi, true);
        if (b - a !== this.n) { this.from = a; this.n = Math.max(0, b - a); this.rowsChanged(); }
        continue;
      }
      if (this.n >= LARGE && c.buf) {
        scratch(alloc => {
          const { from, picked } = this, idx = picked && alloc('u32', picked), out = alloc('u32', this.n);
          const n = (idx ? core().bc_select_range_at(c.buf.ptr, c.buf.len, idx.ptr, idx.len, lo, hi, 1, out.ptr, out.len)
            : core().bc_select_range(c.buf.ptr + from * 8, this.n, lo, hi, 1, out.ptr, out.len)) >>> 0, rows = out.view;
          if (!picked && from) for (let i = 0; i < n; i++) rows[i] += from;
          this.setRows(rows, n);
        });
        continue;
      }
      const keep: number[] = [], v = c.view;
      for (let i = 0; i < this.n; i++) { const raw = this.getRawIndex(i), x = v[raw]; if ((x >= lo && x <= hi) || isNaN(x)) keep.push(raw); }
      if (keep.length < this.n) this.setRows(keep);
    }
    return this;
  }
  /** Keeps only the given raw rows. */
  pickRows(rows: number[] | Uint32Array): this { this.setRows(rows as any); return this; }

  cloneShallow(): SeriesData {
    const out: SeriesData = Object.create(SeriesData.prototype);
    Object.assign(out, this);
    // What extensions remember about this data (ECharts' `makeInner`) is not true of the copy.
    for (const key of Object.keys(out)) if (key.startsWith('__ec_inner_')) delete (out as any)[key];
    out.uid = ++uid;
    out.cols = new Map(this.cols);
    // Columns parsed later on a clone are shared back through the source.
    out.visual = { ...this.visual }; out.itemVisuals = this.itemVisuals.map(v => v && { ...v }); out.layout = { ...this.layout }; out.itemLayouts = this.itemLayouts.slice(); out.graphicEls = [];
    out.extents = new Map(this.extents); out.calc = { ...this.calc }; out.linked = null; out.past = []; out.inverted = new Map(this.inverted); out.batch = out.elementMaker = null;
    if (this.isMain) {
      const { key, of } = this.struct, group: Dict<SeriesData> = {};
      for (const type of Object.keys(this.linked)) group[type] = this.linked[type] === this ? out : this.linked[type].cloneShallow();
      out.link(group, key, of);
    }
    return out;
  }
  /** Extensions that link data themselves wrap these. */
  readonly TRANSFERABLE_METHODS = ['cloneShallow', 'downSample', 'minmaxDownSample', 'lttbDownSample', 'map'];
  readonly CHANGABLE_METHODS = ['filterSelf', 'selectRange'];
  /** Passes what a method returns through `inject`, on this data and its clones. */
  wrapMethod(name: string, inject: (result: any, ...args: any[]) => any) {
    const original = (this as any)[name];
    if (isFunction(original)) (this as any)[name] = function (this: any, ...args: any[]) { return inject.call(this, original.apply(this, args), ...args); };
  }

  // ---- facts other stages leave behind
  getCalculationInfo(key: string): any { return this.calc[key]; }
  setCalculationInfo(key: any, value?: any) { if (isObject(key)) Object.assign(this.calc, key); else this.calc[key] = value; }
  ensureCalculationDimension(name: string, info: Partial<Dimension>): Column { return this.cols.get(name) || (this.setColumn(name, new Column(this.total), { isCalculationCoord: true, isExtraCoord: true, ...info }), this.cols.get(name)); }
  ownCalculation(name: string) { return this.ownColumn(name); }

  getVisual(key: string): any { return this.visual[key]; }
  setVisual(key: any, value?: any) { if (isObject(key)) Object.assign(this.visual, key); else this.visual[key] = value; }
  /** Visuals of all items at once, for long data: colours as `0xAABBGGRR` (see `UNSET`), the others as numbers. Those of single items win. */
  bulk: BulkVisuals = null;
  getItemVisual(i: number, key: string): any {
    const own = this.itemVisuals[i]?.[key], { bulk, visual } = this;
    if (own != null) return own;
    if (bulk) {
      if (key === 'style' && (bulk.color || bulk.opacity)) {
        const style = { ...visual.style };
        if (bulk.color) style[visual.drawType || 'fill'] = bulk.names?.get(bulk.color[i]) ?? unpack(bulk.color[i]);
        if (bulk.opacity) style.opacity = bulk.opacity[i];
        return style;
      }
      if ((key === 'symbolSize' || key === 'liftZ') && bulk[key]) return bulk[key][i];
      if (key === 'colorFromPalette' && bulk.color) return false;
    }
    return visual[key];
  }
  hasItemVisual() { return this.itemVisuals.length > 0 || !!this.bulk; }
  /** What single items were given, by row; empty where there is nothing. */
  ownVisuals(): any[] { return this.itemVisuals; }
  ensureUniqueItemVisual(i: number, key: string): any {
    const own = this.itemVisuals[i] || (this.itemVisuals[i] = {});
    let v = own[key];
    if (v == null) { v = this.getItemVisual(i, key); v = isArray(v) ? v.slice() : isObject(v) ? { ...v } : v; own[key] = v; }
    return v;
  }
  setItemVisual(i: number, key: any, value?: any) { const own = this.itemVisuals[i] || (this.itemVisuals[i] = {}); if (isObject(key)) Object.assign(own, key); else own[key] = value; }
  clearAllVisual() { this.visual = {}; this.itemVisuals = []; this.bulk = null; }
  setLayout(key: any, value?: any) { if (isObject(key)) Object.assign(this.layout, key); else this.layout[key] = value; }
  getLayout(key?: string): any { return key == null ? this.layout : this.layout[key]; }
  getItemLayout(i: number): any {
    const own = this.itemLayouts[i], { points } = this.layout;
    return own === undefined && points && i * 2 < points.length ? [points[i * 2], points[i * 2 + 1]] : own;
  }
  setItemLayout(i: number, layout: any, merge?: boolean) { this.itemLayouts[i] = merge ? Object.assign(this.itemLayouts[i] || {}, layout) : layout; }
  clearItemLayouts() { this.itemLayouts.length = 0; }
  setItemGraphicEl(i: number, el: any) {
    if (el) {
      const ec = el.ec || (el.ec = {});
      ec.dataIndex = i; ec.dataType = this.dataType; ec.seriesIndex = this.hostModel?.seriesIndex; ec.ssrType = 'chart';
      if (el.isGroup) el.traverse((c: any) => { const own = c.ec || (c.ec = {}); own.dataIndex = i; own.dataType = this.dataType; own.seriesIndex = this.hostModel?.seriesIndex; });
    }
    this.graphicEls[i] = el;
  }
  /** For series that draw all items as one: the element that does so, and what makes one for a single item. */
  batch: any;
  elementMaker: (i: number) => any;
  /** `make` asks for an element even if the item is drawn together with others. */
  getItemGraphicEl(i: number, make?: boolean): any { return this.graphicEls[i] || (make && this.elementMaker && i >= 0 && i < this.n ? this.elementMaker(i) : undefined); }
  eachItemGraphicEl(cb: (el: any, i: number) => void, ctx?: any) { each(this.graphicEls, (el: any, i: number) => { if (el) cb.call(ctx, el, i); }); }

  // ---- nodes and edges of one series refer to each other
  /** Ties the data of a series together; this one is the main one, whose filtering the others follow. */
  link(group: Dict<SeriesData>, key: 'graph' | 'tree', of: any): this {
    for (const type of Object.keys(group)) {
      const data = group[type];
      data.dataType = type;
      data.linked = group;
      data.struct = { key, of };
      data[key] = of;
      of[type === 'edge' ? 'edgeData' : 'data'] = data;
    }
    of.update();
    return this;
  }
  private get isMain() { return !!this.linked && this.dataType !== 'edge'; }
  getLinkedData(type?: string): SeriesData { return this.linked ? this.linked[type ?? (this.linked.main ? 'main' : 'node')] : type == null || type === 'main' ? this : undefined; }
  getLinkedDataAll() { return this.linked ? Object.keys(this.linked).map(type => ({ data: this.linked[type], type })) : [{ data: this, type: undefined }]; }
}
