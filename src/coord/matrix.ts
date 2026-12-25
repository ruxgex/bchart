// The matrix coordinate system: a table with nested row and column headers, whose cells hold
// text, values of a series, or whole charts.
//
// A cell is found by two locators. Along each direction, 0 and up are the rows or columns of the
// body, -1 and down are the levels of the headers beside it, the one next to the body being -1.
import { eqNaN, isArray, isNumber, isObject, isString } from '../util/util.ts';
import { parsePercent } from '../util/number.ts';
import { getLayoutRect, type LayoutRect } from '../util/layout.ts';
import { ComponentModel, registerModel } from '../model/component.ts';
import { Model } from '../model/model.ts';
import { OrdinalMeta } from '../data/ordinal.ts';
import { registerCoordinateSystem } from '../core/registry.ts';
import { attach } from './attach.ts';

const DIMS = ['x', 'y'] as const, SIZES = ['width', 'height'] as const;
type Range = [number, number];
type Box = { x: number; y: number; width: number; height: number };
type Clamp = 'all' | 'body' | 'corner' | null | undefined;
/** ECharts passes numbers for these. */
const CLAMPS: any = { 0: null, 1: 'all', 2: 'body', 3: 'corner' };
const clampOf = (option: any): Clamp => option in CLAMPS ? CLAMPS[option] : option;

export interface Header {
  option: any; ordinal: number; level: number; leaf: boolean;
  /** The first row or column below this header, and how many there are. */
  first: number; span: number;
  rect: Box;
}

/** The headers of the columns (`x`) or rows (`y`). */
export class MatrixDim {
  /** The innermost ones come first, so a row or column has the index of its header. */
  headers: Header[] = [];
  /** Options of every level, outermost first. */
  levels: any[] = [];
  leaves = 0;
  readonly meta: OrdinalMeta;

  constructor(readonly dim: 'x' | 'y', readonly model: any) {
    const length = model.get('length', true), given = model.get('data', true) ?? (length != null ? Array(length).fill(null) : null), levels = model.get('levels', true);
    if (given) this.read(isArray(given) ? given : []);
    else this.levels.push(null);
    this.meta = given ? new OrdinalMeta(this.headers.map(header => header.option.value), false, false) : new OrdinalMeta([], true);
    this.levels = this.levels.map((_, i) => levels?.[i]);
  }
  private read(data: any[]) {
    const columns: Header[][] = [];
    let total = 0;
    const walk = (items: any[], first: number, level: number): number => {
      let sum = 0;
      for (const item of items || []) {
        const option = isString(item) ? { value: item } : isObject(item) && (item.value == null || isString(item.value)) ? item as any : { value: null };
        const header: Header = { option, ordinal: NaN, level, leaf: false, first, span: 1, rect: null };
        total++;
        (columns[first] ||= []).push(header);
        this.levels[level] ??= true;
        header.span = Math.max(1, walk(option.children, first, level + 1));
        sum += header.span;
        first += header.span;
      }
      return sum;
    };
    this.leaves = walk(data, 0, 0);
    while (this.headers.length < total) {
      for (const column of columns) {
        const header = column.pop();
        if (!header) continue;
        header.ordinal = this.headers.length;
        header.leaf = header.ordinal < this.leaves;
        this.headers.push(header);
      }
    }
    this.nameAll();
  }
  /** Headers without a name, or with one that is taken, get one of their own: X0, X1 and so on. */
  private nameAll() {
    const letter = this.dim.toUpperCase(), pattern = new RegExp(`^${letter}([0-9]+)$`), taken = new Set<string>();
    let next = 0;
    for (const { option } of this.headers) {
      const match = option.value?.match(pattern);
      if (match) next = Math.max(next, +match[1] + 1);
    }
    for (const header of this.headers) {
      let { value } = header.option;
      if (value == null || taken.has(value)) header.option = { ...header.option, value: value = `${letter}${next++}` };
      taken.add(value);
    }
  }
  /** Without `data`, the values of series are the headers. */
  collect() {
    if (!this.meta.collecting) return;
    this.headers = this.meta.categories.map((value, i): Header => ({ option: { value: `${value}` }, ordinal: i, level: 0, leaf: true, first: i, span: 1, rect: null }));
    this.leaves = this.headers.length;
  }
  shouldShow() { return !!this.model.getShallow('show', true); }
  header(value: any): Header {
    if (value == null) return undefined;
    return this.headers[isString(value) ? this.meta.getOrdinal(value) : Math.round(value)];
  }
}

/** The options and merged areas of the cells of the body or the corner. */
export class MatrixCells {
  private cells: Map<string, { option?: any; merge?: [Range, Range] }>;
  private merges: { range: [Range, Range]; option: any; moved: boolean }[] = [];
  constructor(private kind: 'body' | 'corner', private option: any, private locate: (coord: any[], clamp: Clamp) => [Range, Range]) {}

  private read() {
    if (this.cells) return this.cells;
    const cells = this.cells = new Map(), { data } = this.option || {};
    const cover = (range: [Range, Range], visit: (cell: any) => void) => {
      for (let y = range[1][0]; y <= range[1][1]; y++) {
        for (let x = range[0][0]; x <= range[0][1]; x++) {
          const key = `${x}|${y}`;
          let cell = cells.get(key);
          if (!cell) cells.set(key, cell = {});
          visit(cell);
        }
      }
    };
    for (const option of isArray(data) ? data : []) {
      if (!isObject(option) || !isArray((option as any).coord)) continue;
      const { coord, coordClamp, mergeCells } = option as any, range = this.locate(coord, coordClamp ? this.kind : null);
      if (range.some(ends => eqNaN(ends[0]) || eqNaN(ends[1]))) continue;
      cover(range, cell => { cell.option = option; });
      if (!mergeCells) continue;
      // Areas that touch become one.
      const [x, y] = [range[0][0], range[1][0]];
      this.merges = this.join(range);
      this.merges.push({ range, option, moved: range[0][0] !== x || range[1][0] !== y });
    }
    for (const { range, option, moved } of this.merges) {
      cover(range, cell => { cell.merge = range; });
      if (moved) cells.get(`${range[0][0]}|${range[1][0]}`).option = option;
    }
    return cells;
  }
  /** Widens `range` by every merged area it touches; returns the untouched ones. */
  private join(range: [Range, Range]) {
    let left = this.merges, before: number;
    do {
      before = left.length;
      left = left.filter(({ range: other }) => {
        if (![0, 1].every(k => range[k][1] >= other[k][0] && range[k][0] <= other[k][1])) return true;
        for (const k of [0, 1]) {
          range[k][0] = Math.min(range[k][0], other[k][0]);
          range[k][1] = Math.max(range[k][1], other[k][1]);
        }
        return false;
      });
    } while (left.length < before);
    return left;
  }
  cell(x: number, y: number) { return this.read().get(`${x}|${y}`); }
  expand(range: [Range, Range]) {
    this.read();
    if (this.merges.length) this.join(range);
  }
}

interface Unit { at: number; size: number }

export class Matrix {
  type = 'matrix';
  static dimensions = ['x', 'y', 'value'];
  static getDimensionsInfo = () => [{ name: 'x', type: 'ordinal' }, { name: 'y', type: 'ordinal' }, { name: 'value' }];
  dimensions = Matrix.dimensions;
  private rect: LayoutRect;
  private dims: [MatrixDim, MatrixDim];
  /** Header levels followed by the body, in both directions. */
  private units: [Unit[], Unit[]];

  constructor(public model: any, api: any) {
    this.dims = [model.getDimensionModel('x').dim, model.getDimensionModel('y').dim];
    for (const dim of this.dims) dim.collect();
    this.rect = getLayoutRect(model.getBoxLayoutParams(), { width: api.getWidth(), height: api.getHeight() });
    this.units = [this.share(0), this.share(1)];
    this.dims.forEach((dim, k) => {
      for (const header of dim.headers) {
        const own = this.span(k, header.first, header.first + header.span - 1), top = header.level - dim.levels.length;
        const across = this.span(1 - k, top, header.leaf ? -1 : top);
        const [x, y] = k === 0 ? [own, across] : [across, own];
        header.rect = { x: x.at, y: y.at, width: x.size, height: y.size };
      }
    });
  }
  /** Gives rows or columns the sizes their options ask for, and shares what is left among the others. */
  private share(k: number): Unit[] {
    const own = this.dims[k], other = this.dims[1 - k], start = this.rect[DIMS[k]], total = this.rect[SIZES[k]], shown = other.shouldShow();
    const wanted = [
      ...other.levels.map(option => shown ? option?.levelSize ?? other.model.get('levelSize') : 0),
      ...own.headers.slice(0, own.leaves).map(({ option }) => option.size),
    ].map(option => Math.max(0, Math.min(option == null ? NaN : parsePercent(option, total), total)));
    let rest = total, open = wanted.length;
    const sizes = wanted.map(size => {
      if (isNaN(size)) return size;
      const real = Math.min(size, rest);
      rest = Math.max(rest - real, 0);
      open--;
      return real;
    });
    const each = open ? rest / open : 0;
    let at = start;
    return sizes.map((given, i) => {
      let size = isNaN(given) ? each : given;
      const last = i === sizes.length - 1;
      if (last && (open || rest < 1)) size = start + total - at;
      const unit = { at, size };
      at += size;
      return unit;
    });
  }
  unit(k: number, locator: number): Unit { return this.units[k][locator + this.dims[1 - k].levels.length]; }
  private span(k: number, from: number, to: number): Unit {
    const a = this.unit(k, from), b = this.unit(k, to);
    return a && b ? { at: a.at, size: b.at + b.size - a.at } : { at: NaN, size: NaN };
  }
  getRect() { return this.rect; }

  dataToPoint(data: any[], option?: any, out: number[] = []): number[] {
    const { rect } = this.dataToLayout(data, option);
    out[0] = rect.x + rect.width / 2;
    out[1] = rect.y + rect.height / 2;
    return out;
  }
  /** The rectangle of a cell, or of the merged area it belongs to. */
  dataToLayout(data: any[], option?: any, out: any = {}): { rect: Box; matrixXYLocatorRange: [Range, Range] } {
    const clamp = clampOf(option?.clamp);
    if (!isArray(data)) return Object.assign(out, { rect: { x: NaN, y: NaN, width: NaN, height: NaN }, matrixXYLocatorRange: [[NaN, NaN], [NaN, NaN]] });
    const range = this.model.locate(data, clamp);
    if (!option?.ignoreMergeCells) {
      if (clamp !== 'corner') this.model.getBody().expand(range);
      if (clamp !== 'body') this.model.getCorner().expand(range);
    }
    const [x, y] = [this.span(0, range[0][0], range[0][1]), this.span(1, range[1][0], range[1][1])];
    return Object.assign(out, { rect: { x: x.at, y: y.at, width: x.size, height: y.size }, matrixXYLocatorRange: range });
  }
  pointToData(point: number[], option?: any, out: number[] = []): number[] {
    const clamp = clampOf(option?.clamp), at = point.slice(0, 2), areas = [0, 1].map(k => this.area(k, at, clamp));
    out[0] = out[1] = NaN;
    for (const k of [0, 1]) {
      // Beside the body, headers are told by their number.
      if (areas[k] !== 'body' || areas[1 - k] !== 'corner') continue;
      const inside = (unit: Unit, coord: number) => unit.at <= coord && coord <= unit.at + unit.size;
      const found = this.dims[k].headers.find(({ rect }) => [0, 1].every(j => inside({ at: rect[DIMS[j]], size: rect[SIZES[j]] }, at[j])));
      if (found) {
        out[k] = found.ordinal;
        out[1 - k] = found.level - this.dims[k].levels.length;
      }
      return out;
    }
    for (const k of [0, 1]) {
      if (!areas[k]) continue;
      const levels = this.dims[1 - k].levels.length, [from, to] = areas[k] === 'corner' ? [0, levels] : [levels, this.units[k].length];
      for (let i = from; i < to; i++) {
        const { at: start, size } = this.units[k][i];
        if (at[k] < start || at[k] > start + size) continue;
        out[k] = i - levels;
        break;
      }
    }
    return out;
  }
  /** Tells the headers from the body in one direction; clamping moves `point` into them. */
  private area(k: number, point: number[], clamp: Clamp): 'body' | 'corner' | null {
    const first = this.unit(k, 0), last = this.unit(k, this.dims[k].leaves - 1), other = this.dims[1 - k], outer = this.unit(k, -other.levels.length), inner = other.shouldShow() ? this.unit(k, -1) : null;
    const into = (a: Unit, b: Unit) => { point[k] = Math.min(b.at + b.size, Math.max(a.at, point[k])); };
    const body = this.dims[k].leaves > 0 ? first : null;
    if (!body && !inner) return null;
    if (clamp === 'body') { if (body) into(body, last); return body ? 'body' : null; }
    if (clamp === 'corner') { if (inner) into(outer, inner); return inner ? 'corner' : null; }
    const border = body ? body.at : inner.at + inner.size, lo = outer ? outer.at : border, hi = body ? last.at + last.size : border;
    if (!clamp && (point[k] < lo || point[k] > hi)) return null;
    point[k] = Math.min(hi, Math.max(lo, point[k]));
    return point[k] >= border ? 'body' : 'corner';
  }
  containPoint(point: number[]) { return this.rect.contain(point[0], point[1]); }

  private meant({ matrixModel, seriesModel }: any) { return (matrixModel?.coordinateSystem || seriesModel?.coordinateSystem) === this; }
  convertToPixel(_ecModel: any, finder: any, value: any, option?: any) { return this.meant(finder) ? this.dataToPoint(value, option) : undefined; }
  convertToLayout(_ecModel: any, finder: any, value: any, option?: any) { return this.meant(finder) ? this.dataToLayout(value, option) : undefined; }
  convertFromPixel(_ecModel: any, finder: any, pixel: number[], option?: any) { return this.meant(finder) ? this.pointToData(pixel, option) : undefined; }
  prepareCustom() {
    const { x, y, width, height } = this.rect;
    return {
      coordSys: { type: 'matrix', x, y, width, height },
      api: { coord: (data: any, option?: any) => this.dataToPoint(data, option), layout: (data: any, option?: any) => this.dataToLayout(data, option) },
    };
  }
  static create(ecModel: any, api: any): Matrix[] {
    const matrices: Matrix[] = [];
    ecModel.eachComponent('matrix', (model: any) => matrices.push(model.coordinateSystem = new Matrix(model, api)));
    ecModel.eachComponent((_type: string, model: any) => { attach(model, 'matrix'); });
    return matrices;
  }
}

class DimensionModel extends Model {
  dim: MatrixDim;
  getOrdinalMeta() { return this.dim.meta; }
}

export class MatrixModel extends ComponentModel {
  static type = 'matrix';
  static layoutMode = 'box';
  private dimModels: Record<'x' | 'y', DimensionModel>;
  private body: MatrixCells;
  private corner: MatrixCells;
  optionUpdated() {
    const make = (name: 'x' | 'y') => {
      const model = new DimensionModel(this.get(name, true) || {});
      model.option.type = 'category';
      model.dim = new MatrixDim(name, model);
      return model;
    };
    this.dimModels = { x: make('x'), y: make('y') };
    const locate = (coord: any[], clamp: Clamp) => this.locate(coord, clamp);
    this.body = new MatrixCells('body', this.getShallow('body'), locate);
    this.corner = new MatrixCells('corner', this.getShallow('corner'), locate);
  }
  getDimensionModel(name: 'x' | 'y') { return this.dimModels[name]; }
  getBody() { return this.body; }
  getCorner() { return this.corner; }

  /** The cells `coord` stands for: a name, a number, or `[from, to]` in each direction. */
  locate(coord: any[], clamp?: Clamp): [Range, Range] {
    return [0, 1].map((k): Range => {
      const own = this.dimModels[DIMS[k]].dim, levels = this.dimModels[DIMS[1 - k]].dim.levels.length, given = isArray(coord[k]) ? coord[k] : [coord[k]];
      const range: Range = [Infinity, -Infinity];
      for (const value of given.length > 1 ? [given[0], given[given.length - 1]] : given) {
        const header = own.header(value), level = !header && isNumber(value) && value < 0 ? Math.round(value) : NaN;
        const from = header ? header.first : level >= -levels ? level : NaN, to = header ? from + header.span - 1 : from;
        // NaN stays NaN from here on.
        range[0] = Math.min(range[0], from);
        range[1] = Math.max(range[1], to);
      }
      if (!given.length) range.fill(NaN);
      if (!clamp) return range;
      let lo = clamp === 'body' ? 0 : -levels, hi = clamp === 'corner' ? -1 : own.leaves - 1;
      if (hi < lo) lo = hi = NaN;
      const within = (value: number, fallback: number) => Math.max(Math.min(eqNaN(value) ? fallback : value, hi), lo);
      return [within(range[0], lo), within(range[1], hi)];
    }) as [Range, Range];
  }
}
registerModel(MatrixModel);
registerCoordinateSystem('matrix', Matrix, true);
