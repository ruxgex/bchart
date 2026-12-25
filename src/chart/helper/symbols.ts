// One marker element per item, as used by scatter, line, radar and graph series.
import { Group } from '../../render/element.ts';
import { createSymbol, symbolOffsetOf, symbolSizeOf } from '../../render/symbol.ts';
import { ecData, enableHover } from '../../core/states.ts';
import { defaultLabel, labelModels, setLabel, type LabelModels } from '../../label/style.ts';
import { sharing } from './sharing.ts';

export interface SymbolScope {
  labels: LabelModels;
  focus: any; blurScope: string; disabled: boolean; cursor: string; scale: any;
  /** Styles of the emphasis, blur and select states; worked out when first needed. */
  styles: () => { emphasis: any; blur: any; select: any };
}
export interface SymbolOptions {
  ignore?: (i: number) => boolean;
  clip?: { contain(x: number, y: number): boolean };
  /** What hollow markers are filled with. */
  innerColor?: any;
  /** Labels show the item's name rather than its value. */
  useNameLabel?: boolean;
  /** Appears at once instead of growing. */
  still?: boolean;
  /** Called with every element that is made for a marker of a long series. */
  made?: (el: any) => void;
  /** Makes the element for a marker of a long series, if it is not just the marker. */
  make?: (i: number) => any;
  /** For markers of a long series in a group with a transform: what they are scaled by before that. */
  scale?: number;
}

/** What the markers of a series, or of one item, have in common. */
export function symbolScope(model: any): SymbolScope {
  const emphasis = model.getModel('emphasis');
  let styles: any;
  return {
    labels: labelModels(model),
    focus: emphasis.get('focus'), blurScope: emphasis.get('blurScope'), disabled: emphasis.get('disabled'), scale: emphasis.getShallow('scale'),
    cursor: model.getShallow('cursor'),
    styles: () => styles ||= {
      emphasis: emphasis.getModel('itemStyle').getItemStyle(),
      blur: model.getModel(['blur', 'itemStyle']).getItemStyle(),
      select: model.getModel(['select', 'itemStyle']).getItemStyle(),
    },
  };
}

/** The scopes of all items; `levelOf` tells apart those whose models differ although their options do not. */
export const symbolScopes = (data: any, levelOf?: (i: number) => any) => sharing(data, ['label', 'emphasis', 'blur', 'select', 'cursor'], symbolScope, levelOf);

/** How much a marker of half height `half` grows when highlighted. */
export const growth = (scale: any, half: number) => scale == null || scale === true ? Math.max(1.1, 3 / (half || 1)) : isFinite(scale) && scale > 0 ? +scale : 1;

const GONE = { scaleX: 0, scaleY: 0, style: { opacity: 0 } };

export const createMarker = (get: (key: string) => any): any => createSymbol(get('symbol') || 'circle', -1, -1, 2, 2, null, get('symbolKeepAspect'));
/** Gives a unit marker its place, size and style; `get` reads the visuals. */
export function dressMarker(el: any, get: (key: string) => any, x: number, y: number, innerColor?: any) {
  const size = symbolSizeOf(get('symbolSize')), offset = symbolOffsetOf(get('symbolOffset'), size), rotate = get('symbolRotate'), style = get('style') || {};
  el.x = offset ? x + offset[0] : x;
  el.y = offset ? y + offset[1] : y;
  el.scaleX = size[0] / 2;
  el.scaleY = size[1] / 2;
  el.rotation = rotate * Math.PI / 180 || 0;
  if (el.type === 'image') {
    const { image, x: left, y: top, width, height } = el.style;
    el.useStyle({ ...style, image, x: left, y: top, width, height });
  } else {
    el.useStyle(style);
    el.style.decal = null;
    el.setColor(style.fill, innerColor);
    el.style.strokeNoScale = true;
  }
}

/** The marker of item `i`. */
export function buildSymbol(data: any, i: number, x: number, y: number, scope: SymbolScope, options: SymbolOptions = {}): any {
  const series = data.hostModel, get = (key: string) => data.getItemVisual(i, key), el = createMarker(get), style = get('style') || {};
  dressMarker(el, get, x, y, options.innerColor);
  const { scaleX: sx, scaleY: sy } = el;
  el.z2 = (get('z2') ?? 100) + (get('liftZ') || 0);
  el.culling = true;
  if (scope.cursor) el.cursor = scope.cursor;
  el.buildStates = () => {
    const { emphasis, blur, select } = scope.styles(), ratio = growth(scope.scale, sy);
    el.states.emphasis = { style: { ...emphasis }, scaleX: sx * ratio, scaleY: sy * ratio };
    el.states.blur = { style: { ...blur } };
    el.states.select = { style: { ...select } };
  };
  setLabel(el, scope.labels, {
    labelFetcher: series, labelDataIndex: i, inheritColor: style.fill, defaultOpacity: style.opacity,
    defaultText: () => options.useNameLabel ? data.getName(i) : defaultLabel(data, i),
  });
  enableHover(el, scope.focus, scope.blurScope, scope.disabled);
  if (!options.still) el.enter = GONE;
  el.leave = GONE;
  return el;
}

export const symbolShown = (data: any, i: number, x: number, y: number, options: SymbolOptions) =>
  x === x && y === y && !options.ignore?.(i) && !(options.clip && !options.clip.contain(x, y)) && data.getItemVisual(i, 'symbol') !== 'none';

/** Puts a marker in a group of its own, for charts that scale, drag or decorate their markers. */
export function groupSymbol(symbol: any, x: number, y: number): any {
  const group: any = new Group(), { focus, blurScope } = ecData(symbol), { hoverable } = symbol;
  group.symbol = symbol;
  group.key = symbol.key;
  group.x = x;
  group.y = y;
  symbol.key = 'symbol';
  symbol.x -= x;
  symbol.y -= y;
  group.add(symbol);
  symbol.hoverable = false;
  enableHover(group, focus, blurScope, !hoverable);
  return group;
}

/** Markers for every item that is on screen. */
export function buildSymbols(data: any, points: ArrayLike<number>, options: SymbolOptions = {}): any[] {
  const out: any[] = [], keys = data.keys(), scopeOf = symbolScopes(data);
  for (let i = 0; i < data.count(); i++) {
    const x = points[i * 2], y = points[i * 2 + 1];
    if (!symbolShown(data, i, x, y, options)) continue;
    const el = buildSymbol(data, i, x, y, scopeOf(i), options);
    el.key = keys[i];
    data.setItemGraphicEl(i, el);
    out.push(el);
  }
  return out;
}
