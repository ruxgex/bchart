// Data zoom: which part of an axis is shown. This holds the options, the window of each zoomed
// axis, the filtering of the data, and the action; the files next to it draw the controls.
import { hasOwn, merge, type Dict } from '../../util/util.ts';
import { clamp, getAcceptableTickPrecision, linearMap, round } from '../../util/number.ts';
import { ComponentModel, registerModel, registerSubTypeDefaulter } from '../../model/component.ts';
import { MULTIPLE, SINGLE } from '../../model/refer.ts';
import { PRIORITY, registerAction, registerComponentView, registerProcessor } from '../../core/registry.ts';
import { ComponentView } from '../../core/view.ts';
import { isOrdinal } from '../../coord/axis.ts';
import { readAxisRange } from '../../coord/extent.ts';

export const ZOOM_DIMS = ['x', 'y', 'radius', 'angle', 'single'];
const ENDS = [['start', 'startValue'], ['end', 'endValue']];
const FULL = [0, 100];
const ascending = (pair: number[]) => { if (pair[0] > pair[1]) pair.reverse(); return pair; };

/** Moves one end of a range, or both, keeping its length between two limits. */
export function moveRange(delta: number, ends: number[], extent: number[], which: 'all' | 0 | 1, min?: number, max?: number): number[] {
  const whole = extent[1] - extent[0], within = (value: number, lo: number, hi: number) => Math.min(hi ?? Infinity, Math.max(lo ?? -Infinity, value));
  if (min != null) min = within(min, 0, whole);
  if (max != null) max = Math.max(max, min ?? 0);
  if (which === 'all') {
    min = max = within(within(Math.abs(ends[1] - ends[0]), 0, whole), min, max);
    which = 0;
  }
  ends[0] = clamp(ends[0], extent[0], extent[1]);
  ends[1] = clamp(ends[1], extent[0], extent[1]);
  const other = 1 - which;
  /** -1 when the moved end is the larger one. */
  const side = () => ends[which as number] > ends[other] ? -1 : ends[which as number] < ends[other] ? 1 : which ? -1 : 1;
  const before = side(), least = min || 0;
  ends[which] = clamp(ends[which] + (delta || 0), extent[0] + (before < 0 ? least : 0), extent[1] - (before < 0 ? 0 : least));
  if (min != null && (side() !== before || Math.abs(ends[0] - ends[1]) < min)) ends[other] = ends[which] + before * min;
  if (max != null && Math.abs(ends[0] - ends[1]) > max) ends[other] = ends[which] + side() * max;
  return ends;
}

export interface Window { value: number[]; percent: number[]; percentInverted: number[]; valuePrecision: number }
/** The visible part of one axis. It belongs to the first zoom that controls the axis. */
export class AxisWindow {
  private extent: number[] = [NaN, NaN];
  private window: Window = { value: [NaN, NaN], percent: [0, 100], percentInverted: [0, 100], valuePrecision: 0 };
  private spans: Dict<number> = {};
  constructor(readonly dim: string, readonly index: number, readonly host: DataZoomModel) {}
  hostedBy(model: any) { return model === this.host; }
  getWindow(): Window {
    const { value, percent, percentInverted, valuePrecision } = this.window;
    return { value: value.slice(), percent: percent.slice(), percentInverted: percentInverted.slice(), valuePrecision };
  }
  getMinMaxSpan() { return { ...this.spans }; }
  getAxisModel(): any { return this.host.ecModel.getComponent(this.dim + 'Axis', this.index); }
  getTargetSeriesModels(): any[] {
    const out: any[] = [], type = this.dim + 'Axis';
    this.host.ecModel.eachSeries((series: any) => {
      if (!['cartesian2d', 'polar', 'singleAxis'].includes(series.get('coordinateSystem'))) return;
      if (series.getReferringComponents(type, SINGLE).models[0]?.componentIndex === this.index) out.push(series);
    });
    return out;
  }

  calculateDataWindow(range: any): Window {
    const { extent, spans, host } = this, { axis } = this.getAxisModel(), { scale } = axis, modes = host.getRangePropMode();
    const percent: number[] = [], value: number[] = [], rounds = [false, false];
    let byValue = false;
    ENDS.forEach(([name, valueName], i) => {
      let p = range[name], v = range[valueName];
      if (modes[i] === 'percent') {
        p ??= FULL[i];
        v = linearMap(p, FULL, extent);
        rounds[i] = true;
      } else {
        byValue = true;
        if (v == null) v = extent[i];
        else {
          v = scale.parse(v);
          if (scale.sanitize) v = scale.sanitize(v, extent);
        }
        p = linearMap(v, extent, FULL);
      }
      value[i] = v == null || isNaN(v) ? extent[i] : v;
      percent[i] = p == null || isNaN(p) ? FULL[i] : p;
    });
    ascending(value);
    ascending(percent);

    const [from, to, fromExtent, toExtent, suffix] = byValue ? [value, percent, extent, FULL, 'ValueSpan'] as const : [percent, value, FULL, extent, 'Span'] as const;
    moveRange(0, from, fromExtent, 'all', spans['min' + suffix], spans['max' + suffix]);
    for (const i of [0, 1]) {
      to[i] = linearMap(from[i], fromExtent, toExtent, true);
      if (!byValue) rounds[i] = true;
    }
    ascending(to);

    const whole = isOrdinal(scale) || scale.type === 'time', pixels = axis.getExtent();
    const precision = whole ? 0 : getAcceptableTickPrecision(value, Math.abs(pixels[1] - pixels[0]), 0.5);
    [Math.ceil, Math.floor].forEach((inwards, i) => {
      if (!rounds[i] || !isFinite(precision)) return;
      value[i] = Math.min(extent[1], Math.max(extent[0], round(value[i], precision)));
      if (percent[i] === FULL[i]) value[i] = whole ? inwards(extent[i]) : extent[i];
    });
    ascending(value);
    return { value, percent, percentInverted: ascending(value.map(v => linearMap(v, extent, FULL, true))), valuePrecision: precision };
  }

  /** Reads the full range of the axis and narrows it. `aligned` is the window of the axis this one follows. */
  reset(aligned?: number[]) {
    const { axis } = this.getAxisModel(), range = readAxisRange(axis), { host, spans } = this, { scale } = axis;
    this.extent = range.whole.slice();
    for (const end of ['min', 'max']) {
      let percent: any = host.get(end + 'Span'), value: any = host.get(end + 'ValueSpan');
      if (value != null) value = scale.parse(value);
      if (value != null) percent = linearMap(this.extent[0] + value, this.extent, FULL, true);
      else if (percent != null) value = linearMap(percent, FULL, this.extent, true) - this.extent[0];
      spans[end + 'Span'] = percent;
      spans[end + 'ValueSpan'] = value;
    }
    const settled = host.settledOption;
    const { percent, value } = this.window = this.calculateDataWindow(aligned ? { ...settled, start: aligned[0], end: aligned[1] } : settled);
    if (percent[0] !== 0) range.setZoom(0, value[0]);
    if (percent[1] !== 100) range.setZoom(1, value[1]);
  }

  filterData() {
    const mode = this.host.get('filterMode'), [lo, hi] = this.window.value;
    if (mode === 'none') return;
    for (const series of this.getTargetSeriesModels()) {
      let data = series.getData();
      const dims: string[] = data.mapDimensionsAll(this.dim);
      if (!dims.length) continue;
      if (mode === 'weakFilter') {
        // An item stays when any of its values is inside, or when it spans the whole window.
        data.filterSelf((i: number) => {
          let below = false, above = false;
          for (const dim of dims) {
            const value = data.get(dim, i);
            if (value >= lo && value <= hi) return true;
            if (value < lo) below = true;
            if (value > hi) above = true;
          }
          return below && above;
        });
      } else {
        for (const dim of dims) {
          if (mode === 'empty') series.setData(data = data.map(dim, (value: number) => value >= lo && value <= hi ? value : NaN));
          else data.selectRange({ [dim]: [lo, hi] });
        }
      }
      for (const dim of dims) data.setApproximateExtent([lo, hi], dim);
    }
  }
}
const windowOf = (axisModel: any): AxisWindow => axisModel?.zoomWindow;

const rangeOf = (option: any) => {
  const out: any = {};
  for (const name of ['start', 'end', 'startValue', 'endValue', 'throttle']) if (hasOwn(option, name)) out[name] = option[name];
  return out;
};

export class DataZoomModel extends ComponentModel {
  static dependencies = ['xAxis', 'yAxis', 'radiusAxis', 'angleAxis', 'singleAxis', 'series', 'toolbox'];
  /** The range as the user gave it; `option` holds the one in effect. */
  settledOption: any;
  private ownThrottle = false;
  private orient: string;
  private targets = new Map<string, number[]>();
  private modes: string[] = ['percent', 'percent'];

  init(option: any, _parent: any, ecModel: any) {
    const given = this.settledOption = rangeOf(option);
    this.mergeDefaultAndTheme(option, ecModel);
    this.settle({ ...given });
  }
  mergeOption(option: any) {
    const given = rangeOf(option);
    merge(this.option, option, true);
    merge(this.settledOption, given, true);
    this.settle(given);
  }
  private settle(given: any) {
    const option: any = this.option, { settledOption: settled } = this, common = this.ecModel.option;
    if (hasOwn(given, 'throttle')) this.ownThrottle = true;
    if (!this.ownThrottle) option.throttle = common.animation && common.animationDurationUpdate > 0 ? 100 : 20;
    this.updateModes(given);
    ENDS.forEach(([name], i) => { if (this.modes[i] === 'value') option[name] = settled[name] = null; });
    this.findTargets();
  }
  /** Whichever of percent and value was set last counts. */
  private updateModes(given: any) {
    const wanted = this.get('rangeMode');
    ENDS.forEach(([name, valueName], i) => {
      const percent = given[name] != null, value = given[valueName] != null;
      if (percent && !value) this.modes[i] = 'percent';
      else if (!percent && value) this.modes[i] = 'value';
      else if (wanted) this.modes[i] = wanted[i];
      else if (percent) this.modes[i] = 'percent';
    });
  }

  private findTargets() {
    const { ecModel } = this, targets = this.targets = new Map(), orient = this.get('orient', true);
    for (const dim of ZOOM_DIMS) {
      const found = this.getReferringComponents(dim + 'Axis', MULTIPLE);
      if (found.specified) targets.set(dim, Array.from(new Set(found.models.map((model: any) => model.componentIndex))));
    }
    if (targets.size) {
      const first = Array.from(targets).find(([, list]) => list.length);
      this.orient = orient || (first?.[0] === 'y' ? 'vertical' : 'horizontal');
      return;
    }
    // Without axes in the option: those of the first grid along the zoom, else a single axis, else the first category axis.
    this.orient = orient || 'horizontal';
    const dim = this.orient === 'vertical' ? 'y' : 'x', axes: any[] = ecModel.findComponents({ mainType: dim + 'Axis' });
    if (axes.length) {
      const grid = (model: any) => model.getReferringComponents('grid', SINGLE).models[0], home = grid(axes[0]);
      targets.set(dim, axes.filter((model, i) => !i || (home && grid(model) === home)).map(model => model.componentIndex));
      return;
    }
    const [single] = ecModel.findComponents({ mainType: 'singleAxis', filter: (model: any) => model.get('orient', true) === this.orient });
    if (single) { targets.set('single', [single.componentIndex]); return; }
    for (const other of ZOOM_DIMS) {
      const [axis] = ecModel.findComponents({ mainType: other + 'Axis', filter: (model: any) => model.get('type', true) === 'category' });
      if (axis) { targets.set(other, [axis.componentIndex]); return; }
    }
  }

  noTarget() { return !Array.from(this.targets.values()).some(list => list.length); }
  getOrient() { return this.orient; }
  getRangePropMode() { return this.modes.slice(); }
  eachTargetAxis(visit: (dim: string, index: number) => void, context?: any) {
    this.targets.forEach((list, dim) => { for (const index of list) visit.call(context, dim, index); });
  }
  getFirstTargetAxisModel(): any {
    for (const [dim, list] of this.targets) if (list.length) return this.ecModel.getComponent(dim + 'Axis', list[0]);
  }
  getAxisModel(dim: string, index: number): any { return this.targets.get(dim)?.includes(index) ? this.ecModel.getComponent(dim + 'Axis', index) : undefined; }
  getAxisProxy(dim: string, index: number): AxisWindow { return windowOf(this.getAxisModel(dim, index)); }
  /** The window that stands for all: one that belongs to this zoom, if there is any. */
  findRepresentativeAxisProxy(axisModel?: any): AxisWindow {
    if (axisModel) return windowOf(axisModel);
    let first: AxisWindow;
    for (const [dim, list] of this.targets) {
      for (const index of list) {
        const own = this.getAxisProxy(dim, index);
        if (own?.hostedBy(this)) return own;
        first ||= own;
      }
    }
    return first;
  }
  getPercentRange(): number[] { return this.findRepresentativeAxisProxy()?.getWindow().percent; }
  getValueRange(dim?: string, index?: number): number[] {
    return (dim == null && index == null ? this.findRepresentativeAxisProxy() : this.getAxisProxy(dim, index))?.getWindow().value;
  }
  setRawRange(range: any) {
    for (const names of ENDS) {
      if (names.every(name => range[name] == null)) continue;
      for (const name of names) (this.option as any)[name] = this.settledOption[name] = range[name];
    }
    this.updateModes(range);
  }
  setCalculatedRange(range: any) { Object.assign(this.option, range); }

  /** Everything the zoomed axes are part of, with those axes. */
  systems(): { model: any; axisModels: any[] }[] {
    const out = new Map<any, any[]>();
    this.eachTargetAxis((dim, index) => {
      const axisModel = this.ecModel.getComponent(dim + 'Axis', index), model = axisModel?.getCoordSysModel();
      if (!model) return;
      if (!out.has(model)) out.set(model, []);
      out.get(model).push(axisModel);
    });
    return Array.from(out, ([model, axisModels]) => ({ model, axisModels }));
  }
}
/** The window of the axis whose ticks `own` follows, when both belong to one zoom. */
export function alignTarget(zoom: DataZoomModel, own: AxisWindow): AxisWindow {
  const target = own.getAxisModel().axis.alignTo;
  return target && zoom.getAxisProxy(target.dim, target.model.componentIndex);
}

registerProcessor(PRIORITY.PROCESSOR.FILTER, (ecModel: any) => {
  const seen = new Set<any>(), zooms: DataZoomModel[] = [];
  ecModel.eachComponent('dataZoom', (zoom: DataZoomModel) => {
    zooms.push(zoom);
    zoom.eachTargetAxis((dim, index) => {
      const axisModel = ecModel.getComponent(dim + 'Axis', index);
      if (!axisModel?.axis || seen.has(axisModel)) return;
      seen.add(axisModel);
      axisModel.zoomWindow = new AxisWindow(dim, index, zoom);
    });
  });
  for (const zoom of zooms) {
    const own: AxisWindow[] = [], following: [AxisWindow, AxisWindow][] = [];
    zoom.eachTargetAxis((dim, index) => {
      const window = zoom.getAxisProxy(dim, index);
      if (window?.hostedBy(zoom)) own.push(window);
    });
    for (const window of own) {
      const target = alignTarget(zoom, window);
      if (target) following.push([window, target]);
      else window.reset();
    }
    for (const [window, target] of following) window.reset(target.getWindow().percentInverted);
    for (const window of own) window.filterData();
  }
  for (const zoom of zooms) {
    const window = zoom.findRepresentativeAxisProxy()?.getWindow();
    if (window) zoom.setCalculatedRange({ start: window.percent[0], end: window.percent[1], startValue: window.value[0], endValue: window.value[1] });
  }
});

registerAction('dataZoom', (payload: any, ecModel: any) => {
  // Zooms of the same axes follow the one that was changed.
  const all: DataZoomModel[] = [], changed = new Set<DataZoomModel>(), axes = new Set<string>();
  ecModel.eachComponent('dataZoom', (zoom: DataZoomModel) => all.push(zoom));
  const add = (zoom: DataZoomModel) => { changed.add(zoom); zoom.eachTargetAxis((dim, index) => axes.add(dim + index)); };
  ecModel.eachComponent({ mainType: 'dataZoom', query: payload }, add);
  for (let found = true; found;) {
    found = false;
    for (const zoom of all) {
      let linked = false;
      zoom.eachTargetAxis((dim, index) => { if (axes.has(dim + index)) linked = true; });
      if (linked && !changed.has(zoom)) { add(zoom); found = true; }
    }
  }
  const { start, end, startValue, endValue } = payload;
  for (const zoom of changed) zoom.setRawRange({ start, end, startValue, endValue });
});
registerSubTypeDefaulter('dataZoom', () => 'slider');

/** Zooms that are only changed by actions, such as those of the toolbox. */
class SelectZoomModel extends DataZoomModel {
  static type = 'dataZoom.select';
}
class SelectZoomView extends ComponentView {
  static type = 'dataZoom.select';
}
registerModel(SelectZoomModel);
registerComponentView(SelectZoomView);
