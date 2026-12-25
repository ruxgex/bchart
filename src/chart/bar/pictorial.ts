// Bars made of symbols: one that is stretched to the value, or as many as the value needs.
import { registerModel } from '../../model/component.ts';
import { registerChartView } from '../../core/registry.ts';
import { enableHover } from '../../core/states.ts';
import { ChartView } from '../../core/view.ts';
import { motionOf } from '../../core/motion.ts';
import { STILL, type Motion } from '../../render/reconcile.ts';
import { Group } from '../../render/element.ts';
import { Rect } from '../../render/shapes.ts';
import { createSymbol, symbolOffsetOf } from '../../render/symbol.ts';
import { asc, isNumeric, parsePercent } from '../../util/number.ts';
import { defaultLabel, setLabel } from '../../label/style.ts';
import { gridClip } from '../helper/clip.ts';
import { symbolScope, type SymbolScope } from '../helper/symbols.ts';
import { BaseBarSeriesModel } from './bar.ts';
import { registerBarLayout } from './layout.ts';

export class PictorialBarSeriesModel extends BaseBarSeriesModel {
  static type = 'series.pictorialBar';
  static dependencies = ['grid'];
  /** Such bars do not stack. */
  getInitialData(option: any, ecModel: any) {
    this.option.stack = null;
    return super.getInitialData(option, ecModel);
  }
  getAnimationDelayParams(el: any) { return delayParams(el); }
}
Object.assign(PictorialBarSeriesModel.prototype, { hasSymbolVisual: true, defaultSymbol: 'roundRect' });

const XY = ['x', 'y'], WH = ['width', 'height'], SIDES = [['left', 'right'], ['top', 'bottom']];
/** The axis values run along, and where on it things are in pixels. */
interface Frame { along: 0 | 1; across: 0 | 1; upright: boolean; axis: any; zero: number; extent: number[]; canvas: number[] }
interface Placing {
  /** Size of the bar's own rectangle, which carries the label. */
  bar: any; clip: any;
  /** Middle of the symbol, or of the row of symbols, seen from the start of the bar. */
  middle: number[];
  scale: number[]; rotation: number; pattern: number;
  /** How many symbols are in a row and how far they are apart; 0 for a single, stretched one. */
  times: number; step: number; backwards: boolean;
  side: string;
}

/** Half a symbol still counts, but rounding errors do not. Symbols too small to see would only cost time. */
const wholeTimes = (times: number) => {
  const near = Math.round(times);
  return !(times < 1e4) ? 0 : Math.abs(times - near) < 1e-4 ? near : Math.ceil(times);
};

function place(data: any, i: number, model: any, { along, across, upright, axis, zero, extent, canvas }: Frame): Placing {
  const layout = data.getItemLayout(i), length = layout[WH[along]], breadth = layout[WH[across]], repeat = model.get('symbolRepeat');
  const coord = (value: any) => axis.toGlobalCoord(axis.dataToCoord(axis.scale.parse(value))) - zero;

  // The room for symbols: up to a given value, the whole plot for rows of symbols, or just the bar.
  const bound = model.get('symbolBoundingData'), end = length > 0 ? 1 : 0;
  const room = Array.isArray(bound) ? asc([coord(bound[0]), coord(bound[1])])[end] : bound != null ? coord(bound) : repeat ? extent[end] - zero : length;
  const rising = room > 0 || (room === 0 && (along === 0) !== !!axis.inverse), sign = rising ? 1 : -1;

  const given = data.getItemVisual(i, 'symbolSize'), size: any[] = Array.isArray(given) ? given.slice() : given == null ? ['100%', '100%'] : [given, given];
  size[across] = parsePercent(size[across], Math.abs(breadth));
  size[along] = parsePercent(size[along], Math.abs(repeat ? breadth : room));
  const pattern = model.get('symbolPatternSize') || 2, scale = [size[0] / pattern, size[1] / pattern];
  scale[along] *= upright ? -sign : sign;
  const border = model.get(['itemStyle', 'borderWidth']) || 0, line = border ? border / Math.sqrt(Math.abs(scale[0] * scale[1])) * scale[along] || 0 : 0;

  const unit = Math.max(size[along] + line, 0);
  let times = 0, margin = 0, total = unit;
  if (repeat) {
    // A margin such as '10%!' is also kept at both ends of the row.
    const setting = `${model.get('symbolMargin') ?? '15%'}`, ended = setting.endsWith('!'), exact = isNumeric(repeat);
    margin = parsePercent(ended ? setting.slice(0, -1) : setting, size[along]);
    const fit = (space: number) => wholeTimes((space + (ended ? 0 : margin * 2)) / Math.max(unit + margin * 2, 0));
    times = exact ? +repeat : fit(Math.abs(room));
    margin = (Math.abs(room) - times * unit) / 2 / (ended ? times : Math.max(times - 1, 1));
    if (!exact && repeat !== 'fixed') times = length ? fit(Math.abs(length)) : 0;
    total = times * (unit + margin * 2) - (ended ? 0 : margin * 2);
  }
  const half = sign * total / 2, position = model.get('symbolPosition') || 'start', offset = symbolOffsetOf(model.get('symbolOffset'), size), middle = [0, 0];
  middle[across] = breadth / 2;
  middle[along] = position === 'start' ? half : position === 'end' ? room - half : room / 2;
  if (offset) {
    middle[0] += offset[0];
    middle[1] += offset[1];
  }
  return {
    middle, scale, pattern, times, step: size[along] + line + margin * 2, rotation: (model.get('symbolRotate') || 0) * Math.PI / 180 || 0,
    backwards: model.get('symbolRepeatDirection') === 'start' ? rising : !rising,
    bar: { ...layout, [WH[along]]: sign * Math.max(Math.abs(length), Math.abs(middle[along] + half)) },
    clip: { [XY[along]]: 0, [WH[along]]: length, [XY[across]]: -layout[XY[across]], [WH[across]]: canvas[across] },
    side: SIDES[along][+(room > 0)],
  };
}

/** What animations of a part need to know: its item's settings and its place in the row. */
interface Timing { motion: Motion; index?: number; count?: number; late?: boolean; clipped?: boolean }
const delayParams = ({ timing }: { timing?: Timing }) => ({ index: timing?.index, count: timing?.count });
const MOTION: Motion = {
  labels: true,
  // Symbols that join or leave a row do so at the pace of an update.
  enter: el => el.timing.late ? el.timing.motion.update(el) : el.timing.motion.enter(el),
  update: el => el.timing.motion.update(el),
  leave: el => el.timing.clipped ? null : el.timing.index == null ? el.timing.motion.leave(el) : el.timing.motion.update(el),
};
const GONE = { scaleX: 0, scaleY: 0 };

class PictorialBarView extends ChartView {
  static type = 'pictorialBar';
  private bars = new Map<string, any>();

  render(series: any, _ecModel: any, api: any) {
    const data = series.getData(), system = series.coordinateSystem, before = this.bars, out: any[] = [];
    this.bars = new Map();
    if (system?.type !== 'cartesian2d') { this.paint([]); return; }
    const base = system.getBaseAxis(), axis = system.getOtherAxis(base), upright = base.isHorizontal(), along = upright ? 1 : 0, area = system.master.getRect();
    const frame: Frame = {
      along, across: upright ? 0 : 1, upright, axis, zero: axis.toGlobalCoord(axis.dataToCoord(0)),
      extent: [area[XY[along]], area[XY[along]] + area[WH[along]]], canvas: [api.getWidth(), api.getHeight()],
    };
    const keys = data.keys(), moves = series.isAnimationEnabled(), shared = symbolScope(series), motion = moves && motionOf(series) || STILL;
    for (let i = 0; i < data.count(); i++) {
      if (!data.hasValue(i) || !data.getItemLayout(i)) continue;
      const own = data.hasOwn(i), model = own ? data.getItemModel(i) : series;
      if (own) model.getAnimationDelayParams = delayParams;
      const key = keys[i], look = [data.getItemVisual(i, 'symbol') || 'none', !!model.get('symbolRepeat'), !!model.get('symbolClip')].join(':'), old = before.get(key);
      const bar = this.bar(series, data, i, model, own ? symbolScope(model) : shared, frame, own ? moves && motionOf(model) || STILL : motion, old?.look === look);
      // A bar of other symbols takes the place of the old one at once.
      if (old && old.look !== look) old.leave = null;
      bar.key = `${key}\0${look}`;
      bar.look = look;
      this.bars.set(key, bar);
      out.push(bar);
    }
    this.paint(out, MOTION);
    const clip = series.get('clip', true) && gridClip(system, series);
    if (clip) this.group.setClipPath(clip); else this.group.removeClipPath();
  }

  private bar(series: any, data: any, i: number, model: any, scope: SymbolScope, frame: Frame, motion: Motion, known: boolean) {
    const at = place(data, i, model, frame), { along } = frame, repeated = !!model.get('symbolRepeat'), clipped = !!model.get('symbolClip');
    const bar: any = new Group(), row: any = new Group(), style = data.getItemVisual(i, 'style') || {}, layout = data.getItemLayout(i);
    const enlarged = model.get(['emphasis', 'scale']), z2 = (model !== series && model.getShallow('z', true)) || 0, type = data.getItemVisual(i, 'symbol') || 'circle';
    const count = repeated ? at.times : 1;
    bar.timing = { motion, clipped };
    row.timing = { motion };
    row.key = 'symbols';
    row.x = layout.x;
    row.y = layout.y;
    for (let k = 0; k < count; k++) {
      const symbol: any = createSymbol(type, -at.pattern / 2, -at.pattern / 2, at.pattern, at.pattern), middle = at.middle.slice();
      if (repeated) middle[along] += at.step * ((at.backwards ? count - 1 - k : k) - count / 2 + 0.5);
      symbol.x = middle[0];
      symbol.y = middle[1];
      symbol.scaleX = at.scale[0];
      symbol.scaleY = at.scale[1];
      symbol.rotation = at.rotation;
      symbol.culling = true;
      symbol.z2 = z2;
      if (scope.cursor) symbol.cursor = scope.cursor;
      if (symbol.type === 'image') {
        const { image, x, y, width, height } = symbol.style;
        symbol.useStyle({ image, x, y, width, height, ...style });
      }
      else symbol.useStyle(style);
      symbol.buildStates = () => {
        const { emphasis, blur, select } = scope.styles();
        symbol.states.emphasis = { style: { ...emphasis }, ...(enlarged ? { scaleX: at.scale[0] * 1.1, scaleY: at.scale[1] * 1.1 } : null) };
        symbol.states.blur = { style: { ...blur } };
        symbol.states.select = { style: { ...select } };
      };
      symbol.key = `${k}`;
      symbol.timing = { motion, index: k, count, late: known };
      // Clipped symbols are uncovered instead.
      if (!clipped || known) symbol.enter = repeated ? { ...GONE, rotation: 0 } : GONE;
      symbol.leave = GONE;
      row.add(symbol);
    }
    if (clipped) {
      const clip: any = new Rect({ shape: at.clip });
      clip.enter = { shape: { [WH[along]]: 0 } };
      row.setClipPath(clip);
    }
    const box: any = new Rect({ shape: at.bar, z2: 2, silent: true, style: { stroke: 'transparent', fill: 'transparent', lineWidth: 0 } });
    box.key = 'bar';
    box.timing = { motion };
    box.ignoreClip = true;
    box.disableMorphing = true;
    setLabel(box, scope.labels, {
      labelFetcher: series, labelDataIndex: i, defaultText: () => defaultLabel(data, i), inheritColor: style.fill, defaultOpacity: style.opacity, defaultOutsidePosition: at.side,
    });
    bar.add(row);
    bar.add(box);
    enableHover(bar, scope.focus, scope.blurScope, scope.disabled);
    data.setItemGraphicEl(i, bar);
    return bar;
  }

  remove() {
    this.bars.clear();
    this.paint([]);
  }
}

registerModel(PictorialBarSeriesModel);
registerChartView(PictorialBarView);
registerBarLayout('pictorialBar');
