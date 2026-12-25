// Colours, styles and symbols of series and their items.
import { isFunction } from '../util/util.ts';
import { ITEM_STYLE_MAP, LINE_STYLE_MAP, makeStyleMapper, Model } from '../model/model.ts';
import { PRIORITY, registerVisual } from '../core/registry.ts';

const MAPPERS: any = { itemStyle: makeStyleMapper(ITEM_STYLE_MAP, true), lineStyle: makeStyleMapper(LINE_STYLE_MAP, true) };
const mapperOf = (series: any) => series.visualStyleMapper || MAPPERS[series.visualStyleAccessPath] || MAPPERS.itemStyle;
const SYMBOL_KEYS = ['symbol', 'symbolSize', 'symbolRotate', 'symbolOffset'];

/** The style every item starts from, coloured from the palette if the option has no colour. */
function seriesStyle(series: any, ecModel: any) {
  const data = series.getData(), path = series.visualStyleAccessPath || 'itemStyle', key = series.visualDrawType || 'fill';
  const model = series.getModel(path), style = mapperOf(series)(model), decal = model.getShallow('decal');
  if (decal) data.setVisual('decal', decal);
  const callback = isFunction(style[key]) ? style[key] : null;
  if (!style[key] || callback || style.fill === 'auto' || style.stroke === 'auto') {
    const color = series.getColorFromPalette(series.name, null, ecModel.getSeriesCount());
    if (!style[key]) {
      style[key] = color;
      data.setVisual('colorFromPalette', true);
    }
    for (const paint of ['fill', 'stroke']) if (style[paint] === 'auto' || isFunction(style[paint])) style[paint] = color;
  }
  data.setVisual('style', style);
  data.setVisual('drawType', key);
  if (callback && !ecModel.isSeriesFiltered(series)) {
    data.setVisual('colorFromPalette', false);
    for (let i = 0; i < data.count(); i++) data.setItemVisual(i, 'style', { ...style, [key]: callback(series.getDataParams(i)) });
  }
}

function itemStyles(series: any) {
  const data = series.getData();
  if (series.ignoreStyleOnData || !data.hasItemOption) return;
  const path = series.visualStyleAccessPath || 'itemStyle', mapper = mapperOf(series), key = data.getVisual('drawType'), model = new Model();
  for (let i = 0; i < data.count(); i++) {
    const own = data.getRawDataItem(i)?.[path];
    if (!own) continue;
    model.option = own;
    const style = mapper(model);
    Object.assign(data.ensureUniqueItemVisual(i, 'style'), style);
    if (own.decal) data.setItemVisual(i, 'decal', own.decal);
    if (key in style) data.setItemVisual(i, 'colorFromPalette', false);
  }
}

/** `colorBy: 'data'`: every item has a colour of its own, which it keeps while others are hidden. */
function itemPalette(ecModel: any) {
  const scopes = new Map<string, any>();
  ecModel.eachSeries((series: any) => {
    if (series.isColorBySeries()) return;
    const group = `${series.type}-${series.getColorBy()}`;
    if (!scopes.has(group)) scopes.set(group, {});
    const scope = scopes.get(group), all = series.getRawData(), data = series.getData(), key = series.visualDrawType || 'fill';
    const count = all.count();
    for (let raw = 0; raw < count; raw++) {
      const i = data.indexOfRawIndex(raw);
      if (!data.getItemVisual(i, 'colorFromPalette')) continue;
      const color = series.getColorFromPalette(all.getName(raw) || `${raw}`, scope, count);
      if (i >= 0) data.ensureUniqueItemVisual(i, 'style')[key] = color;
    }
  });
}

function symbols(series: any, ecModel: any) {
  const data = series.getData();
  if (series.legendIcon) data.setVisual('legendIcon', series.legendIcon);
  if (!series.hasSymbolVisual) return;
  const plain: any = {}, callbacks: [string, Function][] = [];
  for (const key of SYMBOL_KEYS) {
    const value = series.get(key);
    if (isFunction(value)) callbacks.push([key, value]); else plain[key] = value;
  }
  plain.symbol = plain.symbol || series.defaultSymbol;
  data.setVisual({ legendIcon: series.legendIcon || plain.symbol, symbolKeepAspect: series.get('symbolKeepAspect'), ...plain });
  if (!callbacks.length || ecModel.isSeriesFiltered(series)) return;
  for (let i = 0; i < data.count(); i++) {
    const value = series.getRawValue(i), params = series.getDataParams(i);
    for (const [key, callback] of callbacks) data.setItemVisual(i, key, callback(value, params));
  }
}
function itemSymbols(series: any) {
  const data = series.getData();
  if (!series.hasSymbolVisual || !data.hasItemOption) return;
  for (let i = 0; i < data.count(); i++) {
    const own = data.getRawDataItem(i);
    if (!own || typeof own !== 'object') continue;
    for (const key of SYMBOL_KEYS) if (own[key] != null) data.setItemVisual(i, key, own[key]);
    if (own.symbolKeepAspect != null) data.setItemVisual(i, 'symbolKeepAspect', own.symbolKeepAspect);
  }
}

registerVisual(PRIORITY.VISUAL.GLOBAL, (ecModel: any) => {
  ecModel.eachRawSeries((series: any) => seriesStyle(series, ecModel));
  ecModel.eachRawSeries((series: any) => symbols(series, ecModel));
});
/** What an item says about itself wins over what its category, a visual map or the palette says. */
registerVisual(PRIORITY.VISUAL.CHART_DATA_CUSTOM, (ecModel: any) => {
  ecModel.eachSeries(itemStyles);
  itemPalette(ecModel);
  ecModel.eachSeries(itemSymbols);
});
