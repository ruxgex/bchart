// The model every series type builds on: data loading, colours, labels, tooltips and selection.

import { env } from '../util/env.ts';
import { isArray, isFunction, isObject, isString, merge, mixin, type Dict } from '../util/util.ts';
import { formatTpl } from '../util/format.ts';
import { fetchLayoutMode, getLayoutParams, mergeLayoutParam } from '../util/layout.ts';
import { createDimensions, type DimensionOptions } from '../data/dimensions.ts';
import { encodeByAxes, encodeByName, itemValue, createSource, Source, sourceFromSeriesData } from '../data/source.ts';
import { SeriesData } from '../data/series-data.ts';
import { applyTransforms } from '../data/transform.ts';
import { defaultSeriesTooltip, rawValue } from '../component/tooltip-markup.ts';
import { ComponentModel, registerModel } from './component.ts';
import { defaultEmphasis, defaultItemEmphasis } from './compat.ts';
import { PaletteMixin, type Model } from './model.ts';
import { isNameSpecified, queryReferring, SINGLE } from './refer.ts';

/** Option keys that hold user data: assigned as they are instead of being merged or cloned. */
export const DATA_KEYS = new Set(['data', 'nodes', 'links', 'edges', 'source']);

/** Changing only these leaves the parsed data valid. */
const APPEARANCE = new Set([
  'type', 'id', 'name', 'color', 'colorBy', 'z', 'zlevel', 'silent', 'cursor', 'itemStyle', 'lineStyle', 'areaStyle', 'label', 'labelLine', 'labelLayout',
  'emphasis', 'blur', 'select', 'selectedMode', 'selectedMap', 'tooltip', 'markPoint', 'markLine', 'markArea', 'animation', 'animationDuration', 'animationEasing',
  'animationDelay', 'animationDurationUpdate', 'animationEasingUpdate', 'animationDelayUpdate', 'animationThreshold', 'symbol', 'symbolSize',
  'symbolRotate', 'symbolOffset', 'symbolKeepAspect', 'showSymbol', 'showAllSymbol', 'smooth', 'smoothMonotone', 'connectNulls', 'sampling', 'step', 'clip',
  'barWidth', 'barMaxWidth', 'barMinWidth', 'barGap', 'barCategoryGap', 'barMinHeight', 'showBackground', 'backgroundStyle', 'legendHoverLink',
  'zoom', 'center', 'roam', 'scaleLimit', 'endLabel', 'universalTransition', 'realtimeSort', 'large', 'largeThreshold', 'progressive', 'progressiveThreshold',
]);

export class SeriesModel<Opt = any> extends ComponentModel<Opt> {
  seriesIndex = 0;
  legendVisualProvider: any;
  legendIcon: string;
  visualStyleMapper: any;
  selected: Dict<number> = {};
  /** Facts coordinate systems and layouts leave for later stages. */
  private raw: SeriesData;
  private current: SeriesData;

  declare visualStyleAccessPath: string;
  declare visualDrawType: string;
  declare ignoreStyleOnData: boolean;
  declare hasSymbolVisual: boolean;
  declare defaultSymbol: string;

  init(option: any, _parentModel?: Model, ecModel?: any) {
    this.seriesIndex = this.componentIndex;
    this.mergeDefaultAndTheme(option, ecModel);
    this.loadData();
  }

  mergeDefaultAndTheme(option: any, ecModel: any) {
    const layoutMode = fetchLayoutMode(this);
    const position = layoutMode ? getLayoutParams(option) : {};
    merge(option, ecModel.getTheme().get(this.subType));
    merge(option, this.getDefaultOption());
    defaultEmphasis(option, 'label', ['show']);
    defaultItemEmphasis(option.data);
    if (layoutMode) mergeLayoutParam(option, position, layoutMode);
  }

  mergeOption(option: any, ecModel?: any) {
    const heavy: any = {};
    let keepData = !ecModel?.reloadSeries && !!this.raw;
    for (const key in option) {
      if (!APPEARANCE.has(key)) keepData = false;
      if (DATA_KEYS.has(key)) {
        heavy[key] = option[key];
        delete option[key];
      }
    }
    merge(this.option, option, true);
    Object.assign(this.option, heavy);
    if (heavy.data) defaultItemEmphasis(heavy.data);
    const layoutMode = fetchLayoutMode(this);
    if (layoutMode) mergeLayoutParam(this.option, option, layoutMode);
    if (!keepData) this.loadData();
  }

  /** Reads `data` or the dataset into columns. */
  loadData() {
    this.raw = this.current = this.getInitialData(this.option, this.ecModel);
    if (!isNameSpecified(this)) {
      const names = this.raw.mapDimensionsAll('seriesName').map(dim => this.raw.getDimensionInfo(dim).displayName).filter(Boolean);
      this.name = names.join(' ') || this.name;
    }
    if (!(this.option as any).selectedMap && this.raw.hasItemOption) {
      const picked: number[] = [];
      for (let i = 0; i < this.raw.count(); i++) if (this.raw.getRawDataItem(i)?.selected) picked.push(i);
      if (picked.length) this.markSelected(this.raw, picked);
    }
  }
  getInitialData(_option: any, _ecModel: any): SeriesData { return createSeriesData(null, this, { useEncodeDefaulter: true }); }
  appendData(params: { data: any }) {
    this.raw.appendData(params.data);
    // What is read again later has to have them, too.
    const { option } = this as any;
    if (option.data) option.data = this.raw.getSource().data;
  }

  /** Every update starts from the unfiltered data. */
  restoreData() { this.current = this.cloneRawData(this.raw); }
  cloneRawData(raw: SeriesData): SeriesData { return raw.cloneShallow(); }
  getData(dataType?: string): SeriesData { return dataType == null ? this.current : this.current?.getLinkedData(dataType); }
  setData(data: SeriesData) { this.current = data; }
  getAllData() { return this.current ? this.current.getLinkedDataAll() : []; }
  getRawData(): SeriesData { return this.raw; }

  getSource(): Source { return resolveSource(this); }
  getSourceManager() { return { getSource: () => this.getSource() }; }
  getEncode(): any { return this.get('encode', true); }

  getColorBy(): string { return this.get('colorBy') || 'series'; }
  isColorBySeries() { return this.getColorBy() === 'series'; }
  getColorFromPalette(name: string, scope?: any, count?: number): any {
    return PaletteMixin.getColorFromPalette.call(this, name, scope, count) || this.ecModel.getColorFromPalette(name, scope, count);
  }
  clearColorPalette: () => void;

  getBaseAxis(): any { return this.coordinateSystem?.getBaseAxis?.(); }
  coordDimToDataDim(dim: string): string[] { return this.raw.mapDimensionsAll(dim); }
  getProgressive(): any { return this.get('progressive'); }
  getProgressiveThreshold(): number { return this.get('progressiveThreshold'); }
  /** Views of extensions ask it how to draw. */
  get pipelineContext() { return { progressiveRender: false, modDataCount: null as number, large: !!this.get('large') && this.getData().count() >= this.get('largeThreshold') }; }

  /** Rows whose `dim` is closest to `value` on screen. */
  indicesOfNearest(axisDim: string, dim: string, value: number, maxDistance = Infinity): number[] {
    const data = this.getData(), axis = this.coordinateSystem?.getAxis(axisDim);
    if (!axis) return [];
    if (axis.scale.type !== 'log' && !axis.scale.hasBreaks?.()) {
      const [a, b] = axis.scale.getExtent(), [p, q] = axis.getExtent();
      const perUnit = Math.abs((q - p) / (b - a || 1));
      return data.indicesOfNearest(dim, value, maxDistance / (perUnit || 1));
    }
    const target = axis.dataToCoord(value), view = data.column(dim).view;
    let best = Infinity, bestDiff = -1, out: number[] = [];
    for (let i = 0; i < data.count(); i++) {
      const diff = target - axis.dataToCoord(view[data.getRawIndex(i)]), distance = Math.abs(diff);
      if (!(distance <= maxDistance)) continue;
      if (distance < best || (distance === best && diff >= 0 && bestDiff < 0)) {
        best = distance;
        bestDiff = diff;
        out = [];
      }
      if (diff === bestDiff) out.push(i);
    }
    return out;
  }

  // ---- what labels, tooltips and events show
  getRawValue(dataIndex: number, dataType?: string): any { return rawValue(this.getData(dataType), dataIndex); }
  getDataParams(dataIndex: number, dataType?: string): any {
    const data = this.getData(dataType), isSeries = this.mainType === 'series';
    const style = data.getItemVisual(dataIndex, 'style'), output = data.userOutput?.get();
    return {
      componentType: this.mainType,
      componentSubType: this.subType,
      componentIndex: this.componentIndex,
      seriesType: isSeries ? this.subType : null,
      seriesIndex: this.seriesIndex,
      seriesId: isSeries ? this.id : null,
      seriesName: isSeries ? this.name : null,
      name: data.getName(dataIndex),
      dataIndex: data.getRawIndex(dataIndex),
      data: data.getRawDataItem(dataIndex),
      dataType,
      value: this.getRawValue(dataIndex, dataType),
      color: style?.[data.getItemVisual(dataIndex, 'drawType') || 'fill'],
      borderColor: style?.stroke,
      dimensionNames: output ? output.fullDimensions : null,
      encode: output ? output.encode : null,
      $vars: ['seriesName', 'name', 'value'],
    };
  }
  getFormattedLabel(dataIndex: number, status = 'normal', dataType?: string, labelDimIndex?: number, formatter?: any, extend?: { interpolatedValue: any }): string {
    const data = this.getData(dataType);
    if (!formatter) {
      const itemModel = data.getItemModel(dataIndex);
      formatter = itemModel.get(status === 'normal' ? ['label', 'formatter'] : [status, 'label', 'formatter']);
    }
    if (!isFunction(formatter) && !isString(formatter)) return undefined;
    const params = this.getDataParams(dataIndex, dataType);
    if (extend) params.value = extend.interpolatedValue;
    if (labelDimIndex != null && isArray(params.value)) params.value = params.value[labelDimIndex];
    if (isFunction(formatter)) {
      params.status = status;
      params.dimensionIndex = labelDimIndex;
      return formatter(params);
    }
    return formatTpl(formatter, params).replace(/\{@(.+?)\}/g, (_, name: string) => {
      const dim: any = name[0] === '[' && name.endsWith(']') ? +name.slice(1, -1) : name;
      let value = rawValue(data, dataIndex, dim);
      if (extend && isArray(extend.interpolatedValue)) {
        const at = data.getDimensionIndex(dim);
        if (at >= 0) value = extend.interpolatedValue[at];
      }
      return value != null ? `${value}` : '';
    });
  }
  formatTooltip(dataIndex: number, multipleSeries?: boolean, _dataType?: string): any { return defaultSeriesTooltip(this, dataIndex, multipleSeries); }

  isAnimationEnabled(): boolean {
    // Without a screen nobody sees it, unless it is written down as CSS.
    if (this.ecModel?.noAnimation || (env.node && !this.ecModel?.ssr)) return false;
    const enabled = this.getShallow('animation');
    return !!enabled && !(this.getData()?.count() > this.getShallow('animationThreshold'));
  }

  // ---- selection
  private selectionKey(data: SeriesData, i: number) { return data.getName(i) || data.getId(i); }
  private markSelected(data: SeriesData, indices: number[]) {
    const option: any = this.option, mode = option.selectedMode;
    if (!mode || !indices.length) return;
    if (mode === 'series') option.selectedMap = 'all';
    else if (mode === 'multiple') {
      if (!isObject(option.selectedMap)) option.selectedMap = {};
      for (const i of indices) {
        const key = this.selectionKey(data, i);
        option.selectedMap[key] = true;
        this.selected[key] = data.getRawIndex(i);
      }
    } else if (mode === 'single' || mode === true) {
      const last = indices[indices.length - 1], key = this.selectionKey(data, last);
      option.selectedMap = { [key]: true };
      this.selected = { [key]: data.getRawIndex(last) };
    }
  }
  select(indices: number[], dataType?: string) { this.markSelected(this.getData(dataType), indices); }
  unselect(indices: number[], dataType?: string) {
    const option: any = this.option;
    if (!option.selectedMap) return;
    if (option.selectedMode === 'series' || option.selectedMap === 'all') {
      option.selectedMap = {};
      this.selected = {};
      return;
    }
    const data = this.getData(dataType);
    for (const i of indices) {
      const key = this.selectionKey(data, i);
      option.selectedMap[key] = false;
      this.selected[key] = -1;
    }
  }
  toggleSelect(indices: number[], dataType?: string) {
    for (const i of indices) this.isSelected(i, dataType) ? this.unselect([i], dataType) : this.select([i], dataType);
  }
  getSelectedDataIndices(): number[] {
    if ((this.option as any).selectedMap === 'all') return Array.from({ length: this.getData().count() }, (_, i) => this.getData().getRawIndex(i));
    return Object.values(this.selected).filter(i => i >= 0);
  }
  /** The rows of the selected items that are there; those with the same name are selected together. */
  selectedRows(dataType?: string): number[] {
    const data = this.getData(dataType), rows = data.hasNames() ? Array.from({ length: data.count() }, (_, i) => i) : this.getSelectedDataIndices().map(raw => data.indexOfRawIndex(raw));
    return rows.filter(i => i >= 0 && this.isSelected(i, dataType));
  }
  isSelected(dataIndex: number, dataType?: string): boolean {
    const map = (this.option as any).selectedMap;
    if (!map) return false;
    const data = this.getData(dataType);
    return !!(map === 'all' || map[this.selectionKey(data, dataIndex)]) && !data.getItemModel(dataIndex).get(['select', 'disabled']);
  }

  universalTransition: boolean;
  isUniversalTransitionEnabled(): boolean {
    if (this.universalTransition) return true;
    const option = (this.option as any).universalTransition;
    return option === true || !!option?.enabled;
  }

  static registerClass = registerModel;
}
mixin(SeriesModel, PaletteMixin);
Object.assign(SeriesModel.prototype, { type: 'series.__base__', visualStyleAccessPath: 'itemStyle', visualDrawType: 'fill', ignoreStyleOnData: false, hasSymbolVisual: false, defaultSymbol: 'circle' });

// ---- sources

export class DatasetModel extends ComponentModel {
  static type = 'dataset';
  private results: Source[];
  /** The same data read with other layouts or dimension names. */
  private variants = new Map<string, Source>();
  optionUpdated() { this.dirty(); }
  dirty() { this.results = null; this.variants.clear(); }
  mergeOption(option: any) {
    const { source, transform } = option;
    delete option.source;
    delete option.transform;
    super.mergeOption(option);
    if (source !== undefined) (this.option as any).source = source;
    if (transform !== undefined) (this.option as any).transform = transform;
  }
  upstream(): DatasetModel[] {
    if (!this.get('transform', true) && !this.get('fromTransformResult', true)) return [];
    return queryReferring(this.ecModel, 'dataset', { index: this.get('fromDatasetIndex', true), id: this.get('fromDatasetId', true) }, SINGLE).models;
  }
  getSource(index = 0): Source {
    if (!this.results) {
      const upstream = this.upstream(), transform = this.get('transform', true), from = this.get('fromTransformResult', true);
      if (upstream.length) {
        const sources = upstream.map(model => model.getSource(from || 0));
        if (sources.includes(undefined)) throw new Error(`Can not retrieve result by \`fromTransformResult\`: ${from}`);
        this.results = transform ? applyTransforms(transform, sources) : [sources[0]];
      } else {
        this.results = [createSource(this.get('source', true), {
          seriesLayoutBy: this.get('seriesLayoutBy', true), sourceHeader: this.get('sourceHeader', true), dimensions: this.get('dimensions', true),
        })];
      }
    }
    return this.results[index];
  }
  getVariant(meta: any): Source {
    const base = this.getSource(), key = JSON.stringify([meta.seriesLayoutBy, meta.sourceHeader, meta.dimensions]);
    let source = this.variants.get(key);
    if (!source) this.variants.set(key, source = createSource(base.data, meta, base.format));
    return source;
  }
  getSourceManager() { return { getSource: (index?: number) => this.getSource(index) }; }
}

export const datasetOf = (series: ComponentModel): DatasetModel =>
  series.get('data', true) ? null : queryReferring(series.ecModel, 'dataset', { index: series.get('datasetIndex', true), id: series.get('datasetId', true) }, SINGLE).models[0];

/** The rows a series reads: its own `data`, or a dataset seen through its layout options. */
export function resolveSource(series: ComponentModel): Source {
  const dataset = datasetOf(series);
  const own = { seriesLayoutBy: series.get('seriesLayoutBy', true), sourceHeader: series.get('sourceHeader', true), dimensions: series.get('dimensions', true) };
  if (dataset) {
    const base = dataset.getSource(), up = base?.meta || {};
    const meta = { seriesLayoutBy: own.seriesLayoutBy ?? up.seriesLayoutBy, sourceHeader: own.sourceHeader ?? up.sourceHeader, dimensions: own.dimensions ?? up.dimensions };
    if (!base) return sourceFromSeriesData([]);
    return meta.seriesLayoutBy !== up.seriesLayoutBy || !!meta.sourceHeader !== !!up.sourceHeader || own.dimensions ? dataset.getVariant(meta) : base;
  }
  const data = series.get('data', true) || [];
  return createSource(data, own, ArrayBuffer.isView(data) ? 'typedArray' : 'original');
}

// ---- dimensions of series on coordinate systems

export const dimensionType = (axisType: string): string => axisType === 'category' ? 'ordinal' : axisType === 'time' ? 'time' : 'float';

export interface CoordInfo { name: string; dims: string[]; axes: Map<string, any> }
/** Which axes the dimensions of a series belong to. */
export function coordInfo(series: ComponentModel): CoordInfo {
  const name = series.get('coordinateSystem');
  const axes = new Map<string, any>();
  const refer = (type: string) => series.getReferringComponents(type, SINGLE).models[0];
  const need = (model: any, type: string) => {
    if (!model) throw new Error(`${type} "${series.get(`${type}Index`) ?? series.get(`${type}Id`) ?? 0}" not found`);
    return model;
  };
  switch (name) {
    case 'cartesian2d':
      axes.set('x', need(refer('xAxis'), 'xAxis')).set('y', need(refer('yAxis'), 'yAxis'));
      return { name, dims: ['x', 'y'], axes };
    case 'singleAxis':
      axes.set('single', need(refer('singleAxis'), 'singleAxis'));
      return { name, dims: ['single'], axes };
    case 'polar': {
      const polar = need(refer('polar'), 'polar');
      axes.set('radius', polar.findAxisModel('radiusAxis')).set('angle', polar.findAxisModel('angleAxis'));
      return { name, dims: ['radius', 'angle'], axes };
    }
    case 'geo': return { name, dims: ['lng', 'lat'], axes };
    case 'calendar': return { name, dims: ['time', 'value'], axes };
    case 'parallel': {
      const parallel = series.ecModel.getComponent('parallel', series.get('parallelIndex'));
      const dims = parallel.dimensions.slice();
      parallel.parallelAxisIndex.forEach((axisIndex: number, i: number) => axes.set(dims[i], series.ecModel.getComponent('parallelAxis', axisIndex)));
      return { name, dims, axes };
    }
    case 'matrix': {
      const matrix = need(refer('matrix'), 'matrix');
      axes.set('x', matrix.getDimensionModel('x')).set('y', matrix.getDimensionModel('y'));
      return { name, dims: ['x', 'y'], axes };
    }
  }
  return null;
}

/** Shares the columns of a dataset out among the series that read it. */
export const axesDefaulter = (series: any, coordDimensions: any[]) => (source: Source): Dict => {
  const dataset = datasetOf(series);
  return dataset ? encodeByAxes(coordDimensions.map(d => isString(d) ? { name: d } : d), series.ecModel.encodeRecord(`${dataset.uid}_${source.seriesLayoutBy}`)) : {};
};

export const extraCoordDims: Dict<(series: any) => any[]> = {};

export interface SeriesDataOptions { useEncodeDefaulter?: boolean | ((source: Source, count: number) => Dict); generateCoord?: string; createInvertedIndices?: boolean }

/** Builds the data of a series whose dimensions are axes. */
export function createSeriesData(input: any, series: any, options: SeriesDataOptions = {}): SeriesData {
  const own = !!input;
  const source: Source = own ? (input instanceof Source ? input : sourceFromSeriesData(input)) : series.getSource();
  const info = coordInfo(series);
  const extra = !info && extraCoordDims[series.get('coordinateSystem')]?.(series);
  const coordDimensions: any[] = info ? info.dims.map(name => {
    const axis = info.axes.get(name);
    const dim: any = { name };
    if (axis) {
      dim.type = dimensionType(axis.get('type'));
      dim.ordinalMeta = axis.get('type') === 'category' ? axis.getOrdinalMeta() : null;
    } else if (name === 'time') dim.type = 'time';
    return dim;
  }) : extra || ['x', 'y'];
  const defaulter = options.useEncodeDefaulter;
  const encodeDefaulter = isFunction(defaulter) ? defaulter as any : defaulter && !own ? axesDefaulter(series, coordDimensions) : null;
  const dims = createDimensions(source, { coordDimensions, generateCoord: options.generateCoord, encodeDefine: series.getEncode(), encodeDefaulter } as DimensionOptions);

  // The first category axis names the items.
  let category = -1, namesItems = false;
  dims.forEach((dim, i) => {
    if (dim.ordinalMeta && !dim.isExtraCoord && category < 0) category = i;
    if (dim.otherDims.itemName != null) namesItems = true;
  });
  if (!namesItems && category >= 0) dims[category].otherDims.itemName = 0;

  let rowDim = -1;
  if (category >= 0 && source.format === 'original') {
    const sample = (source.data || []).find((item: any) => item != null);
    if (!isArray(itemValue(sample))) rowDim = category;
  }
  const data = new SeriesData(dims, series);
  const stack = stackInfo(series, data.dimensions.map(name => data.getDimensionInfo(name)));
  if (stack) data.setCalculationInfo(stack);
  data.initData(source, null, null, rowDim);
  return data;
}

/** Data for charts without axes, such as pie or funnel. */
export function createSimpleData(series: any, options: any, names?: string[]): SeriesData {
  const dimensionOptions = isArray(options) ? { coordDimensions: options } : options;
  const source = series.getSource();
  const data = new SeriesData(createDimensions(source, { encodeDefine: series.getEncode(), ...dimensionOptions }), series);
  data.initData(source, names);
  return data;
}

/** Data of charts whose items have a name and one value, such as pies. */
export const createNamedData = (series: any): SeriesData =>
  createSimpleData(series, { coordDimensions: ['value'], encodeDefaulter: (source: Source, count: number) => encodeByName(source, count, !!datasetOf(series)) });

/** Decides which dimension is stacked and what it is stacked by. */
export function stackInfo(series: any, dims: any[], { byIndex, stackedCoordDimension: along }: { byIndex?: boolean; stackedCoordDimension?: string } = {}): Dict {
  const additive = (dim: any) => dim.type !== 'ordinal' && dim.type !== 'time';
  // With value axes only, values pile up along y (or the radius).
  const valuesOnly = dims.every(additive);
  const own = dims.filter(dim => !dim.isExtraCoord);
  const by = !byIndex && own.find(dim => dim.ordinalMeta);
  const stacked = series.get('stack') && own.find(dim => additive(dim) && (!valuesOnly || (dim.coordDim !== 'x' && dim.coordDim !== 'angle')) && (!along || dim.coordDim === along));
  return stacked ? {
    stackedDimension: stacked.name,
    stackedByDimension: by ? by.name : undefined,
    isStackedByIndex: !by,
    stackResultDimension: `__\0ecstackresult_${series.id}`,
    stackedOverDimension: `__\0ecstackedover_${series.id}`,
    stackedCoordDim: stacked.coordDim,
  } : null;
}
export const isDimensionStacked = (data: SeriesData, dim: string): boolean => !!dim && dim === data.getCalculationInfo('stackedDimension');
/** The dimension that decides where an item ends: the running total when stacked. */
export const stackedDimension = (data: SeriesData, dim: string): string => isDimensionStacked(data, dim) ? data.getCalculationInfo('stackResultDimension') : dim;

registerModel(DatasetModel);
