// Lines between places: routes, flights, streets.
import { grow } from '../util/grow.ts';
import { isArray, isNumber, mergeAll, warnOnce } from '../util/util.ts';
import { registerModel } from '../model/component.ts';
import { SeriesModel } from '../model/series.ts';
import { PRIORITY, registerChartView, registerLayout, registerVisual } from '../core/registry.ts';
import { enableHover } from '../core/states.ts';
import { ChartView } from '../core/view.ts';
import { nameValue } from '../component/tooltip-markup.ts';
import { SeriesData } from '../data/series-data.ts';
import { Group } from '../render/element.ts';
import { Polyline } from '../render/shapes.ts';
import { systemClip } from './helper/clip.ts';
import { isCrowd, joinCrowd, type Crowd } from './helper/crowd.ts';
import { buildLink, hasEnds, linkScope, linkScopes, linkVisible, type LinkScope } from './helper/link.ts';
import { RoutesPicture, routesOf, type Routes } from './helper/routes.ts';
import { buildStrands, linesFrom } from './helper/strands.ts';
import { buildTraveller } from './helper/travel.ts';

/** `[count, x, y, x, y, …, count, x, y, …]` split into coordinates and where each line begins; `source` is the option it comes from. */
interface Flat { source: any; coords: Float64Array; starts: Uint32Array }
/** Reads such a list, behind the lines there are already. */
function unpack(list: ArrayLike<number>, source: any, before?: Flat): Flat {
  let lines = 0, size = 0, end = 0;
  while (end < list.length) {
    const more = Math.floor(list[end]) * 2;
    if (!(more >= 0 && end + 1 + more <= list.length)) { warnOnce('The flat data of a lines series ends early or has a wrong count; what follows is left out.'); break; }
    end += 1 + more;
    size += more;
    lines++;
  }
  let n = before ? before.coords.length : 0, line = before ? before.starts.length : 1;
  const coords = before ? grow(before.coords, n + size) : new Float64Array(size), starts = before ? grow(before.starts, line + lines) : new Uint32Array(1 + lines);
  for (let i = 0; i < end; starts[line++] = n) for (let left = Math.floor(list[i++]) * 2; left > 0; left--) coords[n++] = list[i++];
  return { source, coords, starts };
}
/** The format of ECharts 2: `[[{ coord }, { coord }], …]`. */
const modern = (data: any) => data?.[0]?.[0]?.coord ? data.map(([from, to]: any) => {
  const item: any = { coords: [from.coord, to.coord] };
  if (from.name) item.fromName = from.name;
  if (to.name) item.toName = to.name;
  return mergeAll([item, from, to]);
}) : data;

class LinesSeriesModel extends SeriesModel {
  static type = 'series.lines';
  static dependencies = ['grid', 'polar', 'geo', 'calendar'];
  private flat: Flat;
  /** Places of the lines of a large series. */
  routes: Routes;
  getInitialData() {
    const { data: source } = this.option, given = modern(source || []);
    // Lines that have been added since the option was given stay.
    if (this.flat?.source !== source) this.flat = null;
    if (!this.flat && isNumber(given[0])) this.flat = unpack(given, source);
    const { flat } = this;
    const data = new SeriesData(['value'], this);
    data.initData(flat ? new Float32Array(flat.starts.length - 1) : given, [], (item: any, _dim: string, _index: number, k: number) => {
      if (isArray(item)) return NaN;
      if (isNumber(item)) return item;
      const value = item?.value;
      return isArray(value) ? value[k] : value ?? NaN;
    });
    return data;
  }
  appendData({ data }: any) {
    if (!isNumber(data[0])) { super.appendData({ data }); return; }
    const before = this.flat;
    this.flat = unpack(data, this.option.data, before);
    this.getRawData().appendData(new Float32Array(this.flat.starts.length - (before ? before.starts.length : 1)));
  }
  private coordsOf(i: number): number[][] {
    const item = this.getData().getRawDataItem(i), coords = isArray(item) ? item : item?.coords;
    if (isArray(coords) && coords.length > 1 && coords.every(isArray)) return coords;
    warnOnce(`Items of a lines series need \`coords\` with two or more places; got ${JSON.stringify(coords)}.`);
    return [];
  }
  getLineCoordsCount(i: number): number {
    const { flat } = this, raw = this.getData().getRawIndex(i);
    return flat ? (flat.starts[raw + 1] - flat.starts[raw]) / 2 : this.coordsOf(i).length;
  }
  /** Writes the coordinates of line `i` into `out` and returns how many there are. */
  getLineCoords(i: number, out: number[][]): number {
    const { flat } = this, count = this.getLineCoordsCount(i), from = flat?.starts[this.getData().getRawIndex(i)], own = flat ? null : this.coordsOf(i);
    for (let k = 0; k < count; k++) {
      const point = out[k] || (out[k] = []);
      point[0] = own ? own[k][0] : flat.coords[from + k * 2];
      point[1] = own ? own[k][1] : flat.coords[from + k * 2 + 1];
    }
    return count;
  }
  isLarge() { return !!this.get('large') && this.getData().count() >= this.get('largeThreshold'); }
  formatTooltip(dataIndex: number) {
    const value = this.getRawValue(dataIndex), item = this.getData().getItemModel(dataIndex);
    const name = item.get('name') || [item.get('fromName'), item.get('toName')].filter(part => part != null).join(' > ');
    return nameValue({ name, value, noValue: value == null || isNaN(value) });
  }
  getProgressive() { return this.option.progressive ?? (this.option.large ? 1e4 : this.get('progressive')); }
  getProgressiveThreshold() { return this.option.progressiveThreshold ?? (this.option.large ? 2e4 : this.get('progressiveThreshold')); }
  /** Trails need a canvas of their own. */
  getZLevelKey() {
    const trail = this.get(['effect', 'trailLength']);
    return this.get(['effect', 'show']) && trail > 0 ? `${trail}` : '';
  }
}
LinesSeriesModel.prototype.visualStyleAccessPath = 'lineStyle';
LinesSeriesModel.prototype.visualDrawType = 'stroke';
registerModel(LinesSeriesModel);

const pair = (value: any) => isArray(value) ? value : [value, value], ENDS = ['from', 'to'];
registerVisual({
  seriesType: 'lines',
  reset(series: any) {
    const data = series.getData(), symbol = pair(series.get('symbol')), size = pair(series.get('symbolSize'));
    ENDS.forEach((end, k) => { data.setVisual(`${end}Symbol`, symbol[k]); data.setVisual(`${end}SymbolSize`, size[k]); });
    if (!data.hasItemOption || series.isLarge()) return;
    data.each((i: number) => {
      const own = data.getRawDataItem(i), ownSymbol = pair(own?.symbol), ownSize = pair(own?.symbolSize);
      ENDS.forEach((end, k) => {
        if (ownSymbol[k]) data.setItemVisual(i, `${end}Symbol`, ownSymbol[k]);
        if (ownSize[k]) data.setItemVisual(i, `${end}SymbolSize`, ownSize[k]);
      });
    });
  },
});

registerLayout(PRIORITY.VISUAL.LAYOUT, {
  seriesType: 'lines',
  reset(series: any) {
    const system = series.coordinateSystem, data = series.getData(), polyline = series.get('polyline'), coords: number[][] = [];
    if (!system) return;
    if (series.isLarge()) {
      series.routes = routesOf(series, series.routes);
      return;
    }
    data.each((i: number) => {
      const count = series.getLineCoords(i, coords), points = [];
      if (count < 2) { data.setItemLayout(i, null); return; }
      for (let k = 0; k < (polyline ? count : 2); k++) points.push(system.dataToPoint(coords[k]));
      const bend = !polyline && +data.getItemModel(i).get(['lineStyle', 'curveness']);
      if (bend) {
        const [[x0, y0], [x1, y1]] = points;
        points.push([(x0 + x1) / 2 - (y0 - y1) * bend, (y0 + y1) / 2 - (x1 - x0) * bend]);
      }
      data.setItemLayout(i, points);
    });
  },
});

function buildRoute(data: any, i: number, scope: LinkScope): any {
  const group: any = new Group();
  const line: any = group.line = new Polyline({ shape: { points: data.getItemLayout(i) } });
  line.useStyle(data.getItemVisual(i, 'style'));
  line.style.fill = null;
  line.style.strokeNoScale = true;
  line.buildStates = () => { line.states.emphasis = { style: { ...scope.styles().emphasis } }; };
  line.key = 'line';
  group.add(line);
  group.leave = null;
  enableHover(group, scope.focus, scope.blurScope, scope.disabled);
  return group;
}

class LinesView extends ChartView {
  static type = 'lines';
  /** Set when there are so many lines that they are drawn as one. */
  crowd: Crowd;
  private trailLevel: number = null;
  render(series: any, _ecModel: any, api: any) {
    const data = series.getData(), clip = series.get('clip', true) && systemClip(series.coordinateSystem, series), effect = !!series.get(['effect', 'show']);
    this.trail(api, effect && series.get(['effect', 'trailLength']), series.get('zlevel'));
    if (clip) { clip.enter = null; this.group.setClipPath(clip); } else this.group.removeClipPath();
    if (!series.coordinateSystem) { this.paint([]); return; }
    const strands = !series.isLarge() && !effect && isCrowd(series, api) && (series.get('polyline') || !hasEnds(data)) && this.strands(series, data);
    this.paint(strands || (series.isLarge() ? [new RoutesPicture(series.routes, series)] : this.each(series, data, effect)));
    joinCrowd(this, strands?.[0]);
  }
  private strands(series: any, data: any): Crowd[] {
    const { focus, blurScope, disabled, styles } = linkScope(series), polyline = !!series.get('polyline'), scopeOf = linkScopes(data), build = polyline ? buildRoute : buildLink;
    // Lines with many points only have a look for when they are highlighted.
    const states = polyline ? () => ({ emphasis: styles().emphasis }) : styles;
    return buildStrands(series, linesFrom(data, polyline), { make: i => build(data, i, scopeOf(i)), states, focus, blurScope, disabled }, 0);
  }
  private each(series: any, data: any, effect: boolean): any[] {
    const polyline = !!series.get('polyline'), scopeOf = linkScopes(data), build = polyline ? buildRoute : buildLink, keys = data.keys(), out: any[] = [];
    data.each((i: number) => {
      const points = data.getItemLayout(i);
      if (!linkVisible(points)) return;
      const el: any = build(data, i, scopeOf(i));
      el.key = keys[i];
      const mark = effect && buildTraveller(data, i, data.getItemModel(i).getModel('effect'), points, polyline);
      if (mark) el.add(mark);
      data.setItemGraphicEl(i, el);
      out.push(el);
    });
    return out;
  }
  /** The marks leave a trail when their canvas is not wiped completely between frames. */
  private trail(api: any, length: number, zlevel: number) {
    const zr = api.getZr(), { painter } = zr;
    if (!painter.getLayer) return;
    if (this.trailLevel != null) zr.configLayer(this.trailLevel, { motionBlur: false });
    this.trailLevel = length > 0 ? zlevel : null;
    if (length > 0) {
      zr.configLayer(zlevel, { motionBlur: true, lastFrameAlpha: Math.max(Math.min(length / 10 + 0.9, 1), 0) });
      this.wipe(api);
    }
  }
  private wipe(api: any) {
    const { painter } = api.getZr();
    if (this.trailLevel != null) painter.getLayer?.(this.trailLevel)?.clear(true);
  }
  remove(_ecModel: any, api: any) {
    this.wipe(api);
    this.trail(api, 0, 0);
    this.crowd = null;
    this.paint([]);
  }
  dispose(ecModel: any, api: any) { this.remove(ecModel, api); }
}
registerChartView(LinesView);
