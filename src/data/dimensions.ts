// Matches data columns with coordinate dimensions, tooltip, label and name roles.
import { extend, isObject, isString, toArray, type Dict } from '../util/util.ts';
import { guessOrdinal, Ordinal, sourceFromSeriesData, Source } from './source.ts';

export interface Dimension {
  name: string; displayName?: string; type?: string; coordDim?: string; coordDimIndex?: number;
  otherDims: Dict<number>; index: number; ordinalMeta?: any; isExtraCoord?: boolean; isCalculationCoord?: boolean; defaultTooltip?: boolean;
}
export const VISUAL_DIMS = ['tooltip', 'label', 'itemName', 'itemId', 'itemGroupId', 'itemChildGroupId', 'seriesName'];

export interface DimensionOptions {
  coordDimensions?: any[]; dimensionsDefine?: any[]; encodeDefine?: Dict; dimensionsCount?: number;
  encodeDefaulter?: (source: Source, dimCount: number) => Dict; generateCoord?: string; generateCoordCount?: number;
}

export function createDimensions(source: any, opt: DimensionOptions = {}): Dimension[] {
  if (!(source instanceof Source)) source = sourceFromSeriesData(source);
  const sys: any[] = (opt.coordDimensions || []).map((d: any) => isString(d) ? { name: d } : d);
  const define: any[] = opt.dimensionsDefine || source.dimensionsDefine || [];
  const ownDefine = define === source.dimensionsDefine;
  const count = Math.max(source.dimensionsDetectedCount || 1, sys.length, define.length, opt.dimensionsCount || 0, ...sys.map(d => d.dimsDef?.length || 0));
  const byName = new Map<string, number>();
  define.forEach((d, i) => { const name = isObject(d) ? d.name : d; if (name != null) byName.set(name + '', i); });

  const dims: Dimension[] = Array.from({ length: count }, (_, i) => {
    const raw = define[i], def = isObject(raw) ? raw : { name: raw };
    const dim: Dimension = { name: undefined, otherDims: {}, index: i };
    if (def.name != null) dim.name = dim.displayName = def.name;
    if (def.type != null) dim.type = def.type;
    if (def.displayName != null) dim.displayName = def.displayName;
    return dim;
  });
  const usedNames = new Set<string>();
  const apply = (dim: Dimension, coordDim: string, at: number) => {
    if (VISUAL_DIMS.includes(coordDim)) dim.otherDims[coordDim] = at;
    else { dim.coordDim = coordDim; dim.coordDimIndex = at; usedNames.add(coordDim); }
  };

  const encode = opt.encodeDefine || opt.encodeDefaulter?.(source, count) || {};
  const resolved = new Map<string, number[] | false>();
  for (const coordDim of Object.keys(encode)) {
    const refs = toArray(encode[coordDim]);
    if (refs.length === 1 && !isString(refs[0]) && (refs[0] as number) < 0) { resolved.set(coordDim, false); continue; }
    const valid: number[] = [];
    refs.forEach((ref: any, at) => {
      const i = isString(ref) ? byName.get(ref) : ref;
      if (i != null && i < count) { valid[at] = i; apply(dims[i], coordDim, at); }
    });
    resolved.set(coordDim, valid);
  }
  let next = 0;
  for (const item of sys) {
    const own = resolved.get(item.name);
    if (own === false) continue;
    let refs = (own || []).filter(i => i != null);
    if (!refs.length) {
      refs = [];
      for (let k = 0; k < (item.dimsDef?.length || 1); k++) {
        while (next < count && dims[next].coordDim != null) next++;
        if (next < count) refs.push(next++);
      }
    }
    refs.forEach((i, at) => {
      const dim = dims[i];
      if (ownDefine && item.type != null) dim.type = item.type;
      if (dim.type == null) dim.type = item.type;
      if (dim.ordinalMeta == null && item.ordinalMeta) dim.ordinalMeta = item.ordinalMeta;
      apply(dim, item.name, at);
      if (dim.name == null && item.dimsDef) {
        const def = isObject(item.dimsDef[at]) ? item.dimsDef[at] : { name: item.dimsDef[at] };
        dim.name = dim.displayName = def.name;
        dim.defaultTooltip = def.defaultTooltip;
      }
      if (item.otherDims) for (const key in item.otherDims) dim.otherDims[key] = dim.otherDims[key] ?? item.otherDims[key];
    });
  }
  const fromZero = opt.generateCoordCount != null, base = opt.generateCoord || 'value';
  let left = opt.generateCoord ? opt.generateCoordCount || 1 : 0;
  for (const dim of dims) {
    if (dim.coordDim == null) {
      let name = base;
      if (fromZero || usedNames.has(name)) { let i = 0; while (usedNames.has(base + i)) i++; name = base + i; }
      usedNames.add(name);
      dim.coordDim = name; dim.coordDimIndex = 0;
      if (!opt.generateCoord || left <= 0) dim.isExtraCoord = true;
      left--;
    }
    if (dim.name == null) dim.name = dim.coordDim;
    if (dim.type == null && (guessOrdinal(source, dim.index) === Ordinal.Must || (dim.isExtraCoord && (dim.otherDims.itemName != null || dim.otherDims.seriesName != null)))) dim.type = 'ordinal';
  }
  const seen = new Map<string, number>();
  for (const dim of dims) {
    const n = seen.get(dim.name) || 0;
    seen.set(dim.name, n + 1);
    if (n > 0) dim.name += n - 1;
  }
  return dims;
}
export const cloneDimension = (dim: Dimension): Dimension => extend({ ...dim }, { otherDims: { ...dim.otherDims } });
