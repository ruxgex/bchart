// Dataset transforms: the built-in filter and sort, and the registry for external ones.
import { numericToNumber, parseDate } from '../util/number.ts';
import { clone, isArray, isNumber, isObject, isString, toArray, type Dict } from '../util/util.ts';
import { createSource, detectFormat, type Source } from './source.ts';

const PARSERS: Dict<(v: any) => any> = { number: v => parseFloat(v), time: v => +parseDate(v), trim: v => isString(v) ? v.trim() : v };
export function parseValue(value: any, type?: string): any {
  if (type === 'ordinal') return value;
  if (type === 'time' && !isNumber(value) && value != null && value !== '-') value = +parseDate(value);
  return value == null || value === '' ? NaN : Number(value);
}

/** What a transform sees of the dataset it reads. */
class ExternalSource {
  readonly sourceFormat: string;
  private dims: any[];
  constructor(private source: Source) {
    this.sourceFormat = source.format;
    if (source.byRow) throw new Error('`seriesLayoutBy` of upstream dataset can only be "column" in data transform.');
    this.dims = source.dimensionsDefine ? source.dimensionsDefine.map((d, index) => ({ index, name: d.name, displayName: d.displayName }))
      : Array.from({ length: source.dimensionsDetectedCount || 0 }, (_, index) => ({ index }));
  }
  getRawData() { return this.source.data; }
  getRawDataItem(i: number) { return this.source.item(i); }
  cloneRawData() { return this.source.data.map((row: any) => isArray(row) ? row.slice() : { ...row }); }
  count() { return this.source.count(this.dims.length); }
  getDimensionInfo(dim: any) { if (dim == null) return; const named = this.dims.find(d => d.name === dim + ''); return isNumber(dim) || (!isNaN(dim) && !named) ? this.dims[+dim] : named; }
  cloneAllDimensionInfo() { return clone(this.dims); }
  retrieveValue(i: number, dim: number) { return this.retrieveValueFromItem(this.source.item(i), dim); }
  retrieveValueFromItem(item: any, dim: number) { if (item == null) return; return this.source.format === 'objectRows' ? item[this.dims[dim].name] : item[dim]; }
  convertValue(raw: any, info: any) { return parseValue(raw, info?.type); }
}

const registry: Dict = {};
export function registerTransform(transform: any) {
  const [ns, name] = String(transform.type || '').split(':');
  if (!name) throw new Error('Name must include namespace like "ns:regression".');
  registry[ns === 'echarts' || ns === 'bchart' ? name : transform.type] = transform;
}
export function applyTransforms(option: any, sources: Source[]): Source[] {
  const pipe = toArray(option);
  pipe.forEach((step: any, index) => {
    const transform = registry[step.type] || registry[String(step.type).replace(/^(echarts|bchart):/, '')];
    if (!transform) throw new Error(`Can not find transform on type "${step.type}".`);
    const list = sources.map(source => new ExternalSource(source));
    const results = toArray(transform.transform({ upstream: list[0], upstreamList: list, config: clone(step.config) }));
    if (step.print) console.log('[Bchart] transform result', results);
    const first = sources[0];
    sources = results.map((result: any, i) => {
      if (!isObject(result) || !result.data) throw new Error('A transform must return an object with `data`.');
      const format = detectFormat(result.data);
      if (format !== 'arrayRows' && format !== 'objectRows') throw new Error('Transform result data should be array rows or object rows.');
      if (first && i === 0 && !result.dimensions) {
        const data = first.startIndex ? first.data.slice(0, first.startIndex).concat(result.data) : result.data;
        return createSource(data, { seriesLayoutBy: 'column', sourceHeader: first.startIndex, dimensions: first.meta.dimensions });
      }
      return createSource(result.data, { seriesLayoutBy: 'column', sourceHeader: 0, dimensions: result.dimensions });
    });
    if (index < pipe.length - 1) sources = sources.slice(0, 1);
  });
  return sources;
}

// ---- conditions, shared by the filter transform and media-like options
const ALIAS: Dict<string> = { value: 'eq', '<': 'lt', '<=': 'lte', '>': 'gt', '>=': 'gte', '=': 'eq', '!=': 'ne', '<>': 'ne' };
const number = (v: any) => isNumber(v) ? v : numericToNumber(v);
const equal = (a: any, b: any) => a === b || (typeof a !== typeof b && (isNumber(a) || isNumber(b)) && numericToNumber(a) === numericToNumber(b));
const OPS: Dict<(a: any, b: any) => boolean> = {
  lt: (a, b) => number(a) < number(b), lte: (a, b) => number(a) <= number(b), gt: (a, b) => number(a) > number(b), gte: (a, b) => number(a) >= number(b),
  eq: equal, ne: (a, b) => !equal(a, b),
  reg: (a, b) => isString(a) || isNumber(a) ? (b instanceof RegExp ? b : new RegExp(b)).test(a + '') : false,
};
export function compileCondition(expr: any, prepare: (expr: any) => (item: any) => any): (item: any) => boolean {
  if (expr === true || expr === false) return () => expr;
  if (!isObject(expr) || isArray(expr)) throw new Error('Illegal filter config.');
  if (expr.and || expr.or) {
    const list = toArray(expr.and || expr.or).map(sub => compileCondition(sub, prepare));
    if (!list.length) throw new Error('"and"/"or" condition should be an array with at least one item.');
    return expr.and ? item => list.every(test => test(item)) : item => list.some(test => test(item));
  }
  if (expr.not) { const test = compileCondition(expr.not, prepare); return item => !test(item); }
  const get = prepare(expr), parser = expr.parser ? PARSERS[expr.parser] : null, tests: ((v: any) => boolean)[] = [];
  for (const key of Object.keys(expr)) {
    const op = OPS[ALIAS[key] || key];
    if (op) { const raw = expr[key], ref = parser && !(raw instanceof RegExp) ? parser(raw) : raw; tests.push(v => op(v, ref)); }
  }
  if (!tests.length) throw new Error('Relation condition must have at least one operator.');
  return item => { let v = get(item); if (parser) v = parser(v); return tests.every(test => test(v)); };
}

/** Orders numbers by value and puts what is not a number at `edge`; `sign` is 1 for ascending. */
export function compareForSort(a: any, b: any, sign: number, edge = sign < 0 ? -Infinity : Infinity): number {
  let p: any = number(a), q: any = number(b);
  const pn = isNaN(p), qn = isNaN(q);
  if (pn) p = edge;
  if (qn) q = edge;
  if (pn && qn) { const ps = isString(a), qs = isString(b); if (ps) p = qs ? a : 0; if (qs) q = ps ? b : 0; }
  return p < q ? -sign : p > q ? sign : 0;
}

registerTransform({
  type: 'echarts:filter',
  transform({ upstream, config }: any) {
    const test = compileCondition(config, expr => {
      const info = upstream.getDimensionInfo(expr.dimension);
      if (!info) throw new Error(`Can not find dimension info via: ${expr.dimension}.`);
      return item => upstream.retrieveValueFromItem(item, info.index);
    });
    const data: any[] = [];
    for (let i = 0, n = upstream.count(); i < n; i++) { const item = upstream.getRawDataItem(i); if (test(item)) data.push(item); }
    return { data };
  },
});
registerTransform({
  type: 'echarts:sort',
  transform({ upstream, config }: any) {
    const keys = toArray(config).map((c: any) => {
      const info = upstream.getDimensionInfo(c.dimension);
      if (!info) throw new Error(`Can not find dimension info via: ${c.dimension}.`);
      if (c.order !== 'asc' && c.order !== 'desc') throw new Error('Sort transform config must have "order" specified.');
      const edge = (c.incomparable || (c.order === 'desc' ? 'min' : 'max')) === 'min' ? -Infinity : Infinity;
      return { index: info.index, parser: PARSERS[c.parser], sign: c.order === 'desc' ? -1 : 1, edge };
    });
    if (!keys.length) throw new Error('Empty `config` in sort transform.');
    const data = Array.from({ length: upstream.count() }, (_, i) => upstream.getRawDataItem(i));
    data.sort((x, y) => {
      for (const key of keys) {
        let a = upstream.retrieveValueFromItem(x, key.index), b = upstream.retrieveValueFromItem(y, key.index);
        if (key.parser) { a = key.parser(a); b = key.parser(b); }
        const order = compareForSort(a, b, key.sign, key.edge);
        if (order) return order;
      }
      return 0;
    });
    return { data };
  },
});
