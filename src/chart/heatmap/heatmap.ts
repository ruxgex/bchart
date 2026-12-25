// Heatmaps: coloured cells of a table, calendar or matrix, or a density field on a map.
import { pack } from '../../util/color.ts';
import { registerModel } from '../../model/component.ts';
import { createSeriesData, SeriesModel } from '../../model/series.ts';
import { bandWidth } from '../../coord/axis.ts';
import { registerChartView } from '../../core/registry.ts';
import { enableHover } from '../../core/states.ts';
import { motionOf } from '../../core/motion.ts';
import { ChartView } from '../../core/view.ts';
import { labelModels, setLabel } from '../../label/style.ts';
import { BoundingRect } from '../../render/geom.ts';
import { Rect, ZImage } from '../../render/shapes.ts';
import { isCrowd, joinCrowd, type Crowd } from '../helper/crowd.ts';
import { computePlaces } from '../helper/points.ts';
import { sharing } from '../helper/sharing.ts';
import { buildTiles } from '../helper/tiles.ts';
import { densityImage } from './density.ts';

class HeatmapSeriesModel extends SeriesModel {
  static type = 'series.heatmap';
  static dependencies = ['grid', 'geo', 'calendar', 'matrix'];
  getInitialData() { return createSeriesData(null, this, { generateCoord: 'value' }); }
}

/** What the cells of a series, or one cell, are drawn and highlighted with. */
function cellScope(model: any) {
  const emphasis = model.getModel('emphasis'), state = (name: string) => model.getModel([name, 'itemStyle']).getItemStyle();
  let states: any;
  return {
    labels: labelModels(model), radius: model.get(['itemStyle', 'borderRadius']),
    focus: emphasis.get('focus'), blurScope: emphasis.get('blurScope'), disabled: emphasis.get('disabled'),
    states: () => states ||= { emphasis: state('emphasis'), blur: state('blur'), select: state('select') },
  };
}

type Box = { x: number; y: number; width: number; height: number };
/** The rectangle of every item; null for those that are not shown. */
function cellPlaces(series: any): (i: number) => Box {
  const system = series.coordinateSystem, data = series.getData(), value = data.mapDimension('value');
  if (system.type === 'cartesian2d') {
    const boxes = cartesianCells(series);
    return i => isNaN(boxes[i * 4]) ? null : { x: boxes[i * 4], y: boxes[i * 4 + 1], width: boxes[i * 4 + 2], height: boxes[i * 4 + 3] };
  }
  if (system.type === 'matrix') {
    const [x, y] = ['x', 'y'].map(dim => data.mapDimension(dim));
    return i => {
      const { rect } = system.dataToLayout([data.get(x, i), data.get(y, i)]);
      return isNaN(rect.x) ? null : rect;
    };
  }
  const time = data.mapDimension('time');
  return i => {
    if (isNaN(data.get(value, i))) return null;
    const { rect, contentRect } = system.dataToLayout([data.get(time, i)]), place = contentRect || rect;
    return isNaN(place.x) || isNaN(place.y) ? null : place;
  };
}
/** `[x, y, width, height]` of every cell, with NaN for x where there is none. */
function cartesianCells(series: any): Float32Array {
  const system = series.coordinateSystem, data = series.getData(), n = data.count(), axes = ['x', 'y'].map(dim => system.getAxis(dim)), out = new Float32Array(n * 4), { points } = computePlaces(series);
  const [width, height] = axes.map(axis => bandWidth(axis).w + 0.5), [[x0, x1], [y0, y1]] = axes.map(axis => axis.scale.getExtent());
  const [xs, ys, values] = ['x', 'y', 'value'].map(dim => data.column(data.mapDimension(dim))).map(column => column?.view);
  if (!values) return out.fill(NaN);
  for (let i = 0; i < n; i++) {
    const raw = data.getRawIndex(i), a = xs[raw], b = ys[raw];
    out[i * 4] = !isNaN(values[raw]) && a >= x0 && a <= x1 && b >= y0 && b <= y1 ? points[i * 2] - width / 2 : NaN;
    out[i * 4 + 1] = points[i * 2 + 1] - height / 2;
    out[i * 4 + 2] = width;
    out[i * 4 + 3] = height;
  }
  return out;
}

const layerOf = (series: any): number => series.coordinateSystem.type === 'cartesian2d' ? 0 : 1;
/** Makes the element of a cell. */
function cellMaker(series: any): (i: number, box: Box) => any {
  const data = series.getData(), scopeOf = sharing(data, ['label', 'itemStyle', 'emphasis', 'blur', 'select'], cellScope), z2 = layerOf(series);
  return (i, { x, y, width, height }) => {
    const scope = scopeOf(i), style = data.getItemVisual(i, 'style');
    const el: any = new Rect({ shape: { x, y, width, height, r: scope.radius }, style, z2 });
    el.buildStates = () => { const states: any = scope.states(); for (const name in states) el.ensureState(name).style = { ...states[name] }; };
    setLabel(el, scope.labels, {
      labelFetcher: series, labelDataIndex: i, defaultOpacity: style.opacity,
      defaultText: () => { const value = series.getRawValue(i)?.[2]; return value != null ? `${value}` : '-'; },
    });
    enableHover(el, scope.focus, scope.blurScope, scope.disabled);
    return el;
  };
}

class HeatmapView extends ChartView {
  static type = 'heatmap';
  /** The cells of long series are drawn as one. */
  crowd: Crowd;
  render(series: any, ecModel: any, api: any) {
    const system = series.coordinateSystem;
    let map: any;
    ecModel.eachComponent('visualMap', (model: any) => { if (model.targets().includes(series)) map = model; });
    if (!map) throw new Error('Heatmap must use with visualMap');
    if (!system) this.paint([], null);
    else if (system.dimensions[0] === 'lng' && system.dimensions[1] === 'lat') this.paint(this.field(series, system, map, api), null);
    else {
      const crowd = isCrowd(series, api);
      if (crowd) this.paint(this.tiles(series), null);
      else {
        // The cells change at once, new labels fade in.
        const motion = motionOf(series), still = (): any => null;
        this.paint(this.cells(series), motion ? { ...motion, update: still, leave: still } : null);
      }
      joinCrowd(this, crowd ? this.group.childrenRef()[0] : null);
    }
  }

  private cells(series: any): any[] {
    const data = series.getData(), place = cellPlaces(series), cell = cellMaker(series), out: any[] = [];
    for (let i = 0; i < data.count(); i++) {
      const box = place(i);
      if (!box) continue;
      const el = cell(i, box);
      el.key = i;
      data.setItemGraphicEl(i, el);
      out.push(el);
    }
    return out;
  }
  /** All cells as one element. */
  private tiles(series: any): any[] {
    const data = series.getData(), n = data.count(), cell = cellMaker(series), { radius, states, focus, blurScope, disabled } = cellScope(series);
    let boxes: Float32Array;
    if (series.coordinateSystem.type === 'cartesian2d') boxes = cartesianCells(series);
    else {
      const place = cellPlaces(series);
      boxes = new Float32Array(n * 4);
      for (let i = 0; i < n; i++) {
        const box = place(i);
        boxes.set(box ? [box.x, box.y, box.width, box.height] : [NaN, NaN, 0, 0], i * 4);
      }
    }
    const make = (i: number) => cell(i, { x: boxes[i * 4], y: boxes[i * 4 + 1], width: boxes[i * 4 + 2], height: boxes[i * 4 + 3] });
    return buildTiles(series, boxes, { make, radius, states, focus, blurScope, disabled }, layerOf(series));
  }

  private field(series: any, system: any, map: any, api: any): any[] {
    const view = BoundingRect.create(system.getViewRect()), roam = system.getRoamTransform?.();
    if (roam) view.applyTransform(roam);
    const x = Math.max(view.x, 0), y = Math.max(view.y, 0), width = Math.min(view.x + view.width, api.getWidth()) - x, height = Math.min(view.y + view.height, api.getHeight()) - y;
    if (!(width >= 1) || !(height >= 1)) return [];
    const { inRange, outOfRange } = map.targetVisuals, colorOf = (mappings: any[]) => mappings.find((mapping: any) => mapping.type === 'color'), [inside, outside] = [colorOf(inRange), colorOf(outOfRange)];
    const [lo, hi] = map.getExtent(), ramp = new Uint32Array(256);
    for (let i = 0; i < 256; i++) {
      const mapping = map.getValueState(lo + (hi - lo) * i / 255) === 'inRange' ? inside : outside;
      ramp[i] = mapping ? pack(mapping.valueAt(i / 255)) : 0;
    }
    const data = series.getData(), dims = ['lng', 'lat', 'value'].map(dim => data.mapDimension(dim)), n = data.count(), points = new Float32Array(n * 2), weights = new Float32Array(n);
    for (let i = 0; i < n; i++) {
      const [lng, lat, value] = dims.map(dim => data.get(dim, i)), point = system.dataToPoint([lng, lat]);
      points[i * 2] = point ? point[0] - x : NaN;
      points[i * 2 + 1] = point ? point[1] - y : NaN;
      weights[i] = inside.normalize(value) || 0;
    }
    const image = densityImage(points, weights, {
      width, height, ramp, pointSize: series.get('pointSize'), blurSize: series.get('blurSize'), minOpacity: series.get('minOpacity'), maxOpacity: series.get('maxOpacity'),
    });
    return [new ZImage({ style: { x, y, width, height, image }, silent: true })];
  }
  remove() {
    this.crowd = null;
    this.paint([], null);
  }
}
registerModel(HeatmapSeriesModel);
registerChartView(HeatmapView);
