// Visual maps: what is common to the continuous and the piecewise kind.
import { clone, defaults, hasOwn, isArray, isFunction, isObject, isString } from '../../util/util.ts';
import { linearMap } from '../../util/number.ts';
import { getLayoutRect, layoutReference, positionElement } from '../../util/layout.ts';
import { ComponentModel, registerSubTypeDefaulter } from '../../model/component.ts';
import { queryReferring } from '../../model/refer.ts';
import { PRIORITY, registerAction, registerPreprocessor, registerVisual } from '../../core/registry.ts';
import { ComponentView } from '../../core/view.ts';
import { createMappings, defaultVisual, encodeItems, isVisualType, replaceVisuals, type MappingOption, type Mappings } from '../../visual/mapping.ts';
import { background } from '../background.ts';

export type State = 'inRange' | 'outOfRange';
export const STATES: State[] = ['inRange', 'outOfRange'];
const REPLACED = [...STATES, 'target', 'controller', 'color'];
/** Colours along the mapped values, for lines whose colour changes on the way. */
export interface VisualMeta { stops: { value: number; color: string }[]; outerColors: string[]; dimension?: any }
type ColorOf = (value: any, state: State) => string;

const eachOf = (visual: any, change: (value: any) => any): any => {
  if (isArray(visual)) return visual.map(change);
  return isObject(visual) ? Object.fromEntries(Object.entries(visual).map(([key, value]) => [key, change(value)])) : change(visual);
};

export abstract class VisualMapModel extends ComponentModel {
  static type = 'visualMap';
  static dependencies = ['series'];
  static layoutMode = { type: 'box', ignoreSize: true };
  /** Width and height of the bar or of one piece. */
  itemSize: number[];
  /** How items are mapped, and how the component draws itself. */
  targetVisuals: Mappings;
  controllerVisuals: Mappings;
  protected extent: number[];

  optionUpdated(newOption: any, isInit?: boolean) {
    const option: any = this.option;
    if (!isInit) replaceVisuals(option, newOption, REPLACED);
    this.itemSize = [parseFloat(this.get('itemWidth')), parseFloat(this.get('itemHeight'))];
    this.completeSize();
    this.completeVisuals();
    this.extent = [option.min, option.max];
    if (this.extent[0] > this.extent[1]) this.extent.reverse();
  }
  protected completeSize() {}
  protected resetMappings(complete: (option: MappingOption, state: State) => void) {
    const { controller, target } = this.option as any;
    this.controllerVisuals = createMappings(controller, STATES, complete as any);
    this.targetVisuals = createMappings(target, STATES, complete as any);
  }
  abstract getValueState(value: any): State;
  abstract setSelected(selected: any): void;
  abstract getVisualMeta(colorOf: ColorOf): VisualMeta;
  /** Rows of every series whose value the predicate accepts. */
  protected rowsWhere(test: (value: any) => boolean): { seriesId: string; dataIndex: number[] }[] {
    return this.targets().map(series => {
      const data = series.getData(), dim = this.dimensionOf(data), dataIndex: number[] = [];
      for (let i = 0, n = data.count(); i < n; i++) if (test(data.get(dim, i))) dataIndex.push(i);
      return { seriesId: series.id, dataIndex };
    });
  }
  protected itemSymbol(): string { return null; }
  isCategory() { return !!(this.option as any).categories; }
  getExtent() { return this.extent.slice(); }

  targets(): any[] {
    const { ecModel } = this, { seriesTargets, seriesId, seriesIndex } = this.option as any;
    if (seriesTargets) {
      return seriesTargets.map((target: any) => target.seriesIndex != null ? ecModel.getSeriesByIndex(target.seriesIndex)
        : ecModel.getSeries().find((series: any) => series.id === target.seriesId)).filter(Boolean);
    }
    const index = seriesIndex == null && seriesId == null ? 'all' : seriesIndex;
    return queryReferring(ecModel, 'series', { index, id: seriesId }, { useDefault: false, enableAll: true, enableNone: false }).models;
  }
  /** The mapped dimension: the one asked for, or the last one of the data. */
  dimensionOf(data: any): string {
    const { seriesTargets, dimension } = this.option as any, series = data.hostModel;
    const target = seriesTargets?.find((one: any) => one.seriesIndex != null ? one.seriesIndex === series.seriesIndex : one.seriesId === series.id), wanted = target ? target.dimension : dimension;
    if (wanted != null) return data.getDimension(wanted) ?? wanted + ''; // one that does not exist has no values
    const names: string[] = data.dimensions;
    for (let i = names.length - 1; i >= 0; i--) if (!data.getDimensionInfo(names[i]).isCalculationCoord) return names[i];
  }

  formatValueText(value: any, category?: boolean, edges = ['<', '>']): string {
    const { precision, formatter } = this.option as any, pair = isArray(value);
    const fixed = (one: number) => one === -Infinity ? 'min' : one === Infinity ? 'max' : (+one).toFixed(Math.min(precision, 20));
    const text = category ? value : pair ? value.map(fixed) : fixed(value);
    if (isString(formatter)) return formatter.replace('{value}', pair ? text[0] : text).replace('{value2}', pair ? text[1] : text);
    if (isFunction(formatter)) return pair ? formatter(value[0], value[1]) : formatter(value);
    if (!pair) return text;
    return value[0] === -Infinity ? `${edges[0]} ${text[1]}` : value[1] === Infinity ? `${edges[1]} ${text[0]}` : `${text[0]} - ${text[1]}`;
  }

  /** Fills in the visuals that were not given: those out of range are faint, and the controller always has a symbol. */
  protected completeVisuals() {
    const { ecModel, itemSize } = this, option: any = this.option, category = this.isCategory();
    for (const name of ['target', 'controller']) {
      const own = option[name] ||= {};
      for (const state of STATES) {
        if (own[state] && option[state]) defaults(own[state], clone(option[state]));
        else own[state] ??= clone(option[state]);
      }
      own.inRange ||= { color: isArray(option.color) ? option.color.slice().reverse() : ecModel.get('gradientColor') };
    }
    const { target, controller } = option;
    if (!target.outOfRange) {
      const faint: any = target.outOfRange = {};
      for (const type of Object.keys(target.inRange)) {
        if (!isVisualType(type)) continue;
        const value = defaultVisual(type, false, category);
        if (value == null) continue;
        faint[type] = value;
        if (type === 'color' && !hasOwn(faint, 'opacity') && !hasOwn(faint, 'colorAlpha')) faint.opacity = [0, 0];
      }
    }
    const symbol = controller.inRange?.symbol || controller.outOfRange?.symbol, size = controller.inRange?.symbolSize || controller.outOfRange?.symbolSize;
    const usual = this.itemSymbol() || 'roundRect', inactive = this.get('inactiveColor');
    for (const state of STATES) {
      const own = controller[state] ||= { color: category ? inactive : [inactive] };
      own.symbol ??= clone(symbol) || (category ? usual : [usual]);
      own.symbolSize ??= clone(size) || (category ? itemSize[0] : [itemSize[0], itemSize[0]]);
      own.symbol = eachOf(own.symbol, value => value === 'none' ? usual : value);
      let max = -Infinity;
      eachOf(own.symbolSize, value => { if (value > max) max = value; });
      own.symbolSize = eachOf(own.symbolSize, value => linearMap(value, [0, max], [0, itemSize[0]], true));
    }
  }
}

export abstract class VisualMapView extends ComponentView {
  protected model: any;
  protected api: any;
  init(_ecModel: any, api: any) { this.api = api; }
  render(model: any, _ecModel: any, _api: any, payload: any) {
    this.model = model;
    if (model.get('show') === false) this.paint([], null);
    else this.draw(payload);
  }
  protected abstract draw(payload: any): void;

  /** What the component itself shows for a value. `asGradient` folds opacity into colours. */
  protected visualOf(value: any, name: 'color' | 'symbol' | 'symbolSize', state?: State, asGradient = false): any {
    const { model } = this;
    let result = name === 'color' ? model.get('contentColor') : undefined;
    for (let mapping of model.controllerVisuals[state || model.getValueState(value)]) {
      if (asGradient && mapping.type === 'opacity') mapping = mapping.asAlpha();
      if (name === 'color' ? !mapping.type.startsWith('color') : mapping.type !== name) continue;
      mapping.apply(value, () => result, (_: string, next: any) => { result = next; });
    }
    return result;
  }
  protected backdrop() {
    const { group, model } = this, rect = background(group.getBoundingRect(), model);
    rect.z2 = -1;
    return rect;
  }
  protected place() {
    const { group, model } = this;
    positionElement(group, model.getBoxLayoutParams(), layoutReference(model, this.api).rect);
  }
  protected highlight(type: string, items: { seriesId: string; dataIndex: number[] }[]) {
    if (!items.length) return;
    const highlightKey = `visualMap${this.model.componentIndex}`;
    this.api.dispatchAction({ type, batch: items.map(({ seriesId, dataIndex }) => ({ seriesId, dataIndexInside: dataIndex, dataIndex: null, highlightKey })) });
  }
}

/** Labels lie towards the middle of the chart. */
export function itemAlign(model: any, api: any): string {
  const { align, orient, padding } = model.option, k = orient === 'horizontal' ? 1 : 0;
  if (align != null && align !== 'auto') return align;
  const names = [['left', 'right', 'width'], ['top', 'bottom', 'height']], fake = [0, null, 10], params: any = {};
  names[1 - k].forEach((name, i) => { params[name] = fake[i]; });
  names[k].forEach((name, i) => { params[name] = i === 2 ? model.itemSize[0] : model.option[name]; });
  const size = [api.getWidth(), api.getHeight()], rect: any = getLayoutRect(params, { width: size[0], height: size[1] }, padding);
  return names[k][(rect.margin[k ? 0 : 3] || 0) + (k ? rect.y : rect.x) + (k ? rect.height : rect.width) / 2 < size[k] / 2 ? 0 : 1];
}

registerSubTypeDefaulter('visualMap', (option: any) =>
  !option.categories && (!(option.pieces ? option.pieces.length > 0 : option.splitNumber > 0) || option.calculable) ? 'continuous' : 'piecewise');

registerPreprocessor((option: any) => {
  const list = isArray(option?.visualMap) ? option.visualMap : option?.visualMap ? [option.visualMap] : [];
  for (const one of list) {
    if (!one) continue;
    if (hasOwn(one, 'splitList') && !hasOwn(one, 'pieces')) {
      one.pieces = one.splitList;
      delete one.splitList;
    }
    if (!isArray(one.pieces)) continue;
    for (const piece of one.pieces) {
      if (!isObject(piece) as boolean) continue;
      if (hasOwn(piece, 'start') && !hasOwn(piece, 'min')) piece.min = piece.start;
      if (hasOwn(piece, 'end') && !hasOwn(piece, 'max')) piece.max = piece.end;
    }
  }
});

registerAction({ type: 'selectDataRange', event: 'dataRangeSelected', update: 'update' }, (payload: any, ecModel: any) => {
  ecModel.eachComponent({ mainType: 'visualMap', query: payload }, (model: VisualMapModel) => model.setSelected(payload.selected));
});

registerVisual(PRIORITY.VISUAL.COMPONENT, (ecModel: any) => {
  const maps: { model: VisualMapModel; targets: Set<any> }[] = [];
  ecModel.eachComponent('visualMap', (model: VisualMapModel) => maps.push({ model, targets: new Set(model.targets()) }));
  ecModel.eachSeries((series: any) => {
    const data = series.getData(), own = maps.filter(({ targets }) => targets.has(series)), metas: VisualMeta[] = [];
    if (!series.isLarge?.()) {
      for (const { model } of own) encodeItems(data, model.targetVisuals, value => model.getValueState(value), model.dimensionOf(data));
    }
    for (const { model } of own) {
      const base = data.getVisual('style')?.[data.getVisual('drawType')], dimension = model.dimensionOf(data);
      const meta = model.getVisualMeta((value, state) => {
        let color = base;
        for (const mapping of model.targetVisuals[state]) {
          (mapping.type === 'opacity' ? mapping.asAlpha() : mapping).apply(value, () => color, (key, next) => { if (key === 'color') color = next; });
        }
        return color;
      }) || { stops: [], outerColors: [] };
      if (dimension != null) metas.push({ ...meta, dimension });
    }
    data.setVisual('visualMeta', metas);
  });
});
