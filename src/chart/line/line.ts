// Line series: a line, the area below it, a marker per item and a label at its end.
import { isFunction } from '../../util/util.ts';
import { convertToColorString } from '../../util/format.ts';
import { registerModel } from '../../model/component.ts';
import { queryDataIndex } from '../../model/refer.ts';
import { SeriesModel } from '../../model/series.ts';
import { outerValue } from '../../coord/axis.ts';
import { registerChartView, registerVisual } from '../../core/registry.ts';
import { ecData, EMPHASIS, enableHover, enterEmphasis, leaveEmphasis, NORMAL, stateStyles } from '../../core/states.ts';
import { ChartView } from '../../core/view.ts';
import { motionOf } from '../../core/motion.ts';
import { Group } from '../../render/element.ts';
import { createSymbol, symbolSizeOf } from '../../render/symbol.ts';
import { Text } from '../../render/text.ts';
import { registerSampling } from '../../processor/sample.ts';
import { defaultInterpolatedLabel, defaultLabel, interpolateRaw, labelModels, labelText, setLabel, STATES } from '../../label/style.ts';
import { core, scratch } from '../../wasm/core.ts';
import { clipArea, systemClip } from '../helper/clip.ts';
import { buildCloud } from '../helper/cloud.ts';
import { joinCrowd, type Crowd } from '../helper/crowd.ts';
import { missing, pointDimensions, pointsLayout } from '../helper/points.ts';
import { buildSymbol, buildSymbols, symbolScope, symbolShown, type SymbolOptions } from '../helper/symbols.ts';
import { visualGradient } from './gradient.ts';
import { AreaPath, LinePath } from './path.ts';

export class LineSeriesModel extends SeriesModel {
  static type = 'series.line';
  static dependencies = ['grid', 'polar'];
  declare getLegendIcon: (options: any) => any;
}
Object.assign(LineSeriesModel.prototype, {
  hasSymbolVisual: true,
  getLegendIcon(this: LineSeriesModel, { itemWidth, itemHeight, lineStyle, itemStyle, iconRotate }: any) {
    const group = new Group(), line = createSymbol('line', 0, itemHeight / 2, itemWidth, 0, lineStyle.stroke);
    line.setStyle(lineStyle);
    const data = this.getData(), type = data.getVisual('symbol'), shown = type === 'none' ? 'circle' : type, size = itemHeight * 0.8;
    const symbol = createSymbol(shown, (itemWidth - size) / 2, (itemHeight - size) / 2, size, size, itemStyle.fill);
    symbol.setStyle(itemStyle);
    symbol.rotation = (iconRotate === 'inherit' ? data.getVisual('symbolRotate') || 0 : iconRotate || 0) * Math.PI / 180;
    symbol.setOrigin([itemWidth / 2, itemHeight / 2]);
    if (shown.includes('empty')) symbol.setStyle({ stroke: symbol.style.fill, fill: '#fff', lineWidth: 2 });
    group.add(line);
    group.add(symbol);
    return group;
  },
});

/** Where the area below the line ends, for items that are not stacked on another series. */
function areaBase(axis: any, origin: any): number {
  const [lo, hi] = axis.scale.getExtent();
  if (origin === 'start') return lo;
  if (origin === 'end') return hi;
  if (typeof origin === 'number' && !isNaN(origin)) return origin;
  return lo > 0 ? lo : hi < 0 ? hi : 0;
}

/** Finds screen positions of any item of `data` as the axes are now, even after they have changed. */
function placer(system: any, origin: any) {
  const base = system.getBaseAxis(), value = system.getOtherAxis(base), from = areaBase(value, origin);
  const swap = value.dim === 'x' || value.dim === 'radius';
  const under = (data: any): string => data.getCalculationInfo('stackedOnSeries') !== undefined ? data.getCalculationInfo('stackedOverDimension') : null;
  const below = (data: any, i: number): number[] => {
    const at = data.get(data.mapDimension(base.dim), i), dim = under(data), v = dim ? data.get(dim, i) : NaN, level = isNaN(v) ? from : v;
    return system.dataToPoint(swap ? [level, at] : [at, level]);
  };
  return {
    line(data: any, i: number): number[] { return system.dataToPoint(pointDimensions(data, system).map(dim => data.get(dim, i))); },
    below,
    /** The same as `below` for all items, given where the items themselves are. */
    allBelow(data: any, points: Float32Array): Float32Array {
      const n = data.count(), out = new Float32Array(n * 2), scale = system.type === 'cartesian2d' && value.globalCoefficients(), dim = under(data), column = dim && data.column(dim).view;
      if (!scale) {
        for (let i = 0; i < n; i++) out.set(below(data, i), i * 2);
        return out;
      }
      const along = swap ? 1 : 0, across = 1 - along, place = (v: number) => (scale.log ? Math.log(v) : v) * scale.slope + scale.offset, ground = place(from);
      for (let i = 0; i < n; i++) {
        const v = column ? place(column[data.getRawIndex(i)]) : NaN;
        out[i * 2 + along] = points[i * 2 + along];
        out[i * 2 + across] = isNaN(v) ? ground : v;
      }
      return out;
    },
  };
}
/** Of long lines, the points that make a difference on the screen: at most four in every column of pixels. */
function visiblePoints(points: Float32Array, below: Float32Array, base: number, api: any): { points: Float32Array; below: Float32Array } {
  const n = points.length / 2, ratio = api.getDevicePixelRatio();
  if (n < (base ? api.getHeight() : api.getWidth()) * ratio * 6 || !core()) return { points, below };
  const rows = scratch(alloc => {
    const xy = alloc('f32', points), out = alloc('u32', n);
    return out.view.slice(0, core().bc_m4(xy.ptr, xy.len, ratio, base, out.ptr, out.len));
  });
  // Gaps have no row, so they read as NaN.
  const pick = (list: Float32Array) => {
    const out = new Float32Array(rows.length * 2);
    rows.forEach((row, k) => { out[k * 2] = list[row * 2]; out[k * 2 + 1] = list[row * 2 + 1]; });
    return out;
  };
  return { points: pick(points), below: below && pick(below) };
}
const smoothness = (smooth: any): number => typeof smooth === 'number' ? smooth : smooth ? 0.5 : 0;
const far = (a: ArrayLike<number>, b: ArrayLike<number>) => {
  // More than this is a jump between unrelated views, which would only look chaotic when animated.
  for (let i = 0; i < a.length; i++) if (Math.abs(a[i] - b[i]) > 3000) return true;
  return false;
};

/** Hides the markers of categories whose axis label is hidden, once they get crowded. */
function crowded(series: any, data: any, system: any): (i: number) => boolean {
  const option = series.get('showAllSymbol'), auto = option === 'auto';
  if (option && !auto) return undefined;
  const axis = system.getAxesByScale('ordinal')[0];
  if (!axis) return undefined;
  if (auto) {
    const [a, b] = axis.getExtent(), room = Math.abs(b - a) / axis.scale.count() || 0, across = axis.isHorizontal() ? 1 : 0, n = data.count();
    let roomy = true;
    for (let i = 0; i < n && roomy; i += Math.max(1, Math.round(n / 5))) if (symbolSizeOf(data.getItemVisual(i, 'symbolSize'))[across] * 1.5 > room) roomy = false;
    if (roomy) return undefined;
  }
  const dim = data.mapDimension(axis.dim), labelled = new Set<number>();
  for (const { tick } of axis.getViewLabels()) if (!tick.offInterval) labelled.add(outerValue(axis.scale, tick));
  return i => !labelled.has(data.get(dim, i));
}

interface Shown { data: any; system: any; points: Float32Array; below: ArrayLike<number>; place: ReturnType<typeof placer> }

class LineView extends ChartView {
  static type = 'line';
  private line: any;
  private area: any;
  private symbolOptions: SymbolOptions;
  private temporary = new Map<number, any>();
  private shown: Shown;
  /** The markers of long series are drawn as one. */
  crowd: Crowd;

  render(series: any, _ecModel: any, api: any) {
    const system = series.coordinateSystem, data = series.getData(), polar = system.type === 'polar', before = this.shown;
    const points: Float32Array = data.getLayout('points') || new Float32Array(0), n = data.count();
    const areaModel = series.getModel('areaStyle'), lineModel = series.getModel('lineStyle');
    const origin = areaModel.get('origin'), place = placer(system, origin), hasArea = !areaModel.isEmpty();
    const below = hasArea ? place.allBelow(data, points) : null, motion = motionOf(series);
    for (const el of this.temporary.values()) this.group.remove(el);
    this.temporary.clear();
    this.shown = { data, system, points, below, place };

    const step = polar ? false : series.get('step'), color = visualGradient(data, system, api) || data.getVisual('style')[data.getVisual('drawType')];
    const base = system.getBaseAxis(), smooth = smoothness(series.get('smooth')), across = base.dim === 'x' || base.dim === 'radius' ? 0 : 1;
    const drawn = polar || smooth || motion ? { points, below } : visiblePoints(points, below, across, api);
    const look = { points: drawn.points, step: step === true ? 'start' : step, base: across, smooth, monotone: series.get('smoothMonotone'), connectNulls: series.get('connectNulls') };
    const line = this.line = new LinePath({ shape: look, z2: 10, segmentIgnoreThreshold: 2 });
    line.key = 'line';
    line.useStyle({ fill: 'none', stroke: color, lineJoin: 'bevel', ...lineModel.getLineStyle() });
    line.buildStates = () => {
      stateStyles(line, series, 'lineStyle');
      if (line.style.lineWidth > 0 && series.get(['emphasis', 'lineStyle', 'width']) === 'bolder') line.states.emphasis.style.lineWidth = +line.style.lineWidth + 1;
    };
    const area = this.area = hasArea ? new AreaPath({
      shape: { ...look, below: drawn.below, belowSmooth: smoothness(data.getCalculationInfo('stackedOnSeries')?.get('smooth')) }, segmentIgnoreThreshold: 2,
    }) : null;
    if (area) {
      area.key = 'area';
      area.useStyle({ fill: color, opacity: 0.7, lineJoin: 'bevel', decal: data.getVisual('style').decal, ...areaModel.getAreaStyle() });
      area.buildStates = () => stateStyles(area, series, 'areaStyle');
    }

    const emphasis = series.getModel('emphasis'), events = series.get('triggerLineEvent') === true || series.get('triggerEvent');
    for (const [el, name] of [[line, 'line'], [area, 'area']] as const) {
      if (!el) continue;
      const own = ecData(el);
      own.seriesIndex = series.seriesIndex;
      if (events === true || events === name) {
        own.eventData = {
          componentType: 'series', componentSubType: 'line', componentIndex: series.componentIndex, seriesIndex: series.seriesIndex,
          seriesName: series.name, seriesType: 'line', selfType: name,
        };
      }
      enableHover(el, emphasis.get('focus'), emphasis.get('blurScope'), emphasis.get('disabled'));
    }
    const follow = (state: number) => {
      line.hoverState = state;
      if (area) area.hoverState = state;
    };
    line.onHoverStateChange = follow;

    // The old line is matched to this one item by item; new items start where they would have been before.
    const clip = systemClip(system, series), body: any = new Group();
    body.key = `line_${system.type}_${look.step}`;
    if (area) body.add(area);
    body.add(line);
    let from: { points: number[]; below: number[] };
    const morph = (old: any) => {
      const was = new Map<string, number>(before.data.keys().map((key: string, i: number) => [key, i])), keys = data.keys(), start = { points: [] as number[], below: [] as number[] };
      // A long line only has the points that made a difference.
      const current = old.shape.points.length === before.points.length ? old.shape.points : before.points;
      for (let i = 0; i < n; i++) {
        const at = was.get(keys[i]);
        let point = at == null ? before.place.line(data, i) : [current[at * 2], current[at * 2 + 1]];
        if (missing(point[0], point[1])) point = [points[i * 2], points[i * 2 + 1]];
        start.points.push(point[0], point[1]);
        if (!below) continue;
        const under = at != null && before.below ? [before.below[at * 2], before.below[at * 2 + 1]] : before.place.below(data, i);
        start.below.push(under[0], under[1]);
      }
      return start;
    };
    line.takeOver = (old: any, config: any) => {
      if (!config || !before) return;
      const start = morph(old);
      if (far(start.points, points) || (below && far(start.below, below))) return;
      from = start;
      line.animateFrom({ shape: { points: start.points } }, config);
      area?.animateFrom({ shape: { points: start.points, below: start.below } }, config);
    };
    if (area) area.takeOver = () => {};
    // The area is drawn first but follows the line, so the line must be matched before the markers are.
    if (clip) {
      if (!polar && !series.get('clip', true)) {
        const { shape } = clip, extra = Math.max(shape.width, shape.height);
        if (base.isHorizontal()) { shape.y -= extra; shape.height += extra * 2; } else { shape.x -= extra; shape.width += extra * 2; }
      }
      body.setClipPath(clip);
    }
    if (!polar) this.endLabel(series, data, points, line, clip, convertToColorString(color));

    const made = (el: any) => {
      el.disableLabelAnimation = true;
      el.onHoverStateChange = follow;
    };
    const options: SymbolOptions = this.symbolOptions = { clip: clipArea(series), still: true, made }, visible = series.get('showSymbol');
    if (visible && !polar) options.ignore = crowded(series, data, system);
    const clouds = visible ? buildCloud(series, points, options, api) : null, symbols = clouds || (visible ? buildSymbols(data, points, options) : []);
    if (visible && !clouds) {
      const duration = series.get('animationDuration'), delay = series.get('animationDelay') || 0;
      const total = isFunction(duration) ? duration(null) : duration, wait = isFunction(delay) ? delay(null) : delay, room = options.clip;
      for (const el of symbols) {
        const i = el.ec.dataIndex;
        made(el);
        el.enter = () => {
          if (before) {
            const dx = el.x - points[i * 2], dy = el.y - points[i * 2 + 1], config = motion?.update(line);
            if (from && config) el.animateFrom({ x: from.points[i * 2] + dx, y: from.points[i * 2 + 1] + dy }, config);
            return;
          }
          const later = isFunction(delay) ? delay(i) : total * progress(system, room, el.x, el.y) + wait, text = el.getTextContent();
          el.animateFrom({ scaleX: 0, scaleY: 0 }, { duration: 200, delay: later, setToFinal: true });
          if (text) text.animateFrom({ style: { opacity: 0 } }, { duration: 300, delay: later, setToFinal: true });
        };
      }
    }
    // Markers have to stay on the line while it moves, so everything shares one timing.
    const shared = motion && { ...motion, enter: () => motion.enter(line), update: () => motion.update(line) };
    // The label at the end of the line goes above the markers, which therefore come first.
    this.paint([...symbols, body], shared || null);
    joinCrowd(this, clouds?.[0]);
  }

  /** A label that travels along with the end of the visible part of the line. */
  private endLabel(series: any, data: any, points: ArrayLike<number>, line: any, clip: any, color: string) {
    if (![[], ...STATES.map(state => [state])].some(path => series.get([...path, 'endLabel', 'show']))) return;
    let last = points.length / 2 - 1;
    while (last >= 0 && missing(points[last * 2], points[last * 2 + 1])) last--;
    if (last < 0) return;
    const label: any = new Text({ z2: 200 }), models = labelModels(series, 'endLabel'), model = models.normal;
    const base = series.coordinateSystem.getBaseAxis(), horizontal = base.isHorizontal(), { inverse } = base;
    label.ignoreClip = true;
    line.disableLabelAnimation = true;
    line.setTextContent(label);
    const options: any = {
      inheritColor: color, labelFetcher: series, labelDataIndex: last,
      defaultText: (i: number, _options: any, value: any) => value != null ? defaultInterpolatedLabel(data, value) : defaultLabel(data, i),
      specified: { normal: {
        align: model.get('align') || (horizontal ? inverse ? 'right' : 'left' : 'center'),
        verticalAlign: model.get('verticalAlign') || (horizontal ? 'middle' : inverse ? 'top' : 'bottom'),
      } },
    };
    setLabel(line, models, options);
    line.setTextConfig({ position: null });

    const distance = (model.get('distance') || 0) * (inverse ? -1 : 1), counts = model.get('valueAnimation'), axis = horizontal ? 0 : 1;
    const at = (i: number) => [points[i * 2], points[i * 2 + 1]];
    let reached = 0;
    const follow = (percent: number) => {
      const { x, y, width, height } = clip.shape, end = inverse ? horizontal ? x : y + height : horizontal ? x + width : y;
      let a = 0, b = -1, share = 0, start: number;
      for (let i = 0; i < points.length / 2; i++) {
        const now = points[i * 2 + axis];
        if (missing(now, points[i * 2 + 1 - axis])) continue;
        if (i > 0 && ((start <= end && now >= end) || (start >= end && now <= end))) { b = i; share = (end - start) / (now - start); break; }
        if (i > 0) a = i;
        start = now;
      }
      let place: number[], value: any;
      const raw = (i: number) => series.getRawValue(i);
      if (b - a >= 1) {
        reached = a;
        if (b - a > 1 && !series.get('connectNulls')) { place = at(a); value = raw(a); }
        else { place = line.pointOn(end, horizontal) || at(a); value = interpolateRaw(data, model.get('precision'), raw(a), raw(b), share); }
      } else {
        const i = percent === 1 || reached > 0 ? a : 0;
        place = at(i);
        value = raw(i);
      }
      label.x = place[0] + (horizontal ? distance : 0);
      label.y = place[1] - (horizontal ? 0 : distance);
      label.markRedraw();
      if (counts) label.setStyle('text', labelText(models, options, value));
    };
    follow(1);
    const opening = clip.enter;
    clip.enter = (config: any) => clip.animateFrom(opening, { ...config, during: follow });
  }

  private setLineState(state: number) {
    if (this.line) this.line.hoverState = state;
    if (this.area) this.area.hoverState = state;
  }
  highlight(series: any, ecModel: any, api: any, payload: any) {
    const data = series.getData(), i = queryDataIndex(data, payload);
    this.setLineState(EMPHASIS);
    if (Array.isArray(i) || i == null || i < 0) { super.highlight(series, ecModel, api, payload); return; }
    let el = data.getItemGraphicEl(i, true);
    if (!el) {
      const { points } = this.shown, x = points[i * 2], y = points[i * 2 + 1], { clip } = this.symbolOptions;
      if (!symbolShown(data, i, x, y, { clip })) return;
      el = buildSymbol(data, i, x, y, symbolScope(data.getItemModel(i)), { still: true });
      el.leave = null;
      el.z = this.line.z;
      el.zlevel = this.line.zlevel;
      const label = el.getTextContent();
      if (label) Object.assign(label, { z: el.z, zlevel: el.zlevel, z2: this.line.z2 + 1 });
      data.setItemGraphicEl(i, el);
      this.temporary.set(i, el);
      this.group.add(el);
    }
    enterEmphasis(el);
  }
  downplay(series: any, ecModel: any, api: any, payload: any) {
    const data = series.getData(), i = queryDataIndex(data, payload);
    this.setLineState(NORMAL);
    if (Array.isArray(i) || i == null || i < 0) { super.downplay(series, ecModel, api, payload); return; }
    const el = data.getItemGraphicEl(i);
    if (!el) return;
    if (this.temporary.delete(i)) {
      data.setItemGraphicEl(i, null);
      this.group.remove(el);
    }
    else leaveEmphasis(el);
  }
  remove() {
    this.paint([]);
    this.line = this.area = this.shown = this.crowd = null;
    this.temporary.clear();
  }
}

/** How far along the opening of the clip path a point is, from 0 to 1. */
function progress(system: any, room: any, x: number, y: number): number {
  if (!room) return 0;
  const base = system.getBaseAxis();
  let from: number, to: number, at: number;
  if (system.type === 'polar') {
    const [radius, angle] = system.pointToCoord([x, y]);
    [from, to, at] = base.dim === 'angle' ? [room.startAngle, room.endAngle, -angle * Math.PI / 180] : [room.r0, room.r, radius];
  }
  else [from, to, at] = base.isHorizontal() ? [room.x, room.x + room.width, x] : [room.y + room.height, room.y, y];
  const share = to === from ? 0 : (at - from) / (to - from);
  return base.inverse ? 1 - share : share;
}

registerModel(LineSeriesModel);
registerChartView(LineView);
pointsLayout('line');
registerVisual({
  seriesType: 'line',
  reset(series: any) {
    const data = series.getData(), style = series.getModel('lineStyle').getLineStyle();
    style.stroke ||= data.getVisual('style').fill;
    data.setVisual('legendLineStyle', style);
  },
});
registerSampling('line');
