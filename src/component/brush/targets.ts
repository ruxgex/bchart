// Connects brushed areas with the coordinate systems they lie in.
import { parseFinder } from '../../model/refer.ts';
import { rectPanel, type BrushType, type Panel } from './controller.ts';

const MAIN_TYPES = ['grid', 'xAxis', 'yAxis', 'geo', 'graph', 'polar', 'radiusAxis', 'angleAxis', 'bmap'];
/** A grid or a map that can be brushed. */
export interface Target {
  panelId: string;
  model: any;
  systems: any[];
  rect(): any;
  /** Which axes of a grid were asked for. */
  x?: boolean;
  y?: boolean;
}
const ascending = (pair: number[]) => { if (pair[0] > pair[1]) pair.reverse(); return pair; };

/** Converts a range between pixels and data; `extent` is the box around the result. */
function convert(type: BrushType, toData: boolean, system: any, range: any, clamp?: boolean): { range: any; extent: number[][] } {
  if (type === 'lineX' || type === 'lineY') {
    const k = type === 'lineX' ? 0 : 1, axis = system.getAxis(k ? 'y' : 'x');
    const values = ascending([0, 1].map(i => toData ? axis.coordToData(axis.toLocalCoord(range[i]), true) : axis.toGlobalCoord(axis.dataToCoord(range[i]))));
    const extent = [[NaN, NaN], [NaN, NaN]];
    extent[k] = values;
    return { range: values, extent };
  }
  const map = (point: number[]) => toData ? system.pointToData(point, clamp) : system.dataToPoint(point, clamp);
  if (type === 'rect') {
    const a = map([range[0][0], range[1][0]]), b = map([range[0][1], range[1][1]]), sides = [ascending([a[0], b[0]]), ascending([a[1], b[1]])];
    return { range: sides, extent: sides };
  }
  const extent = [[Infinity, -Infinity], [Infinity, -Infinity]], points = range.map((point: number[]) => {
    const p = map(point);
    for (const k of [0, 1]) {
      extent[k][0] = Math.min(extent[k][0], p[k]);
      extent[k][1] = Math.max(extent[k][1], p[k]);
    }
    return p;
  });
  return { range: points, extent };
}
/** `range - scale * offset`, number by number. */
function minus(type: BrushType, range: any, offset: any, scale: number[]): any {
  const pair = (a: number[], b: number[], k: number) => [a[0] - scale[k] * b[0], a[1] - scale[k] * b[1]];
  if (type === 'lineX' || type === 'lineY') return pair(range, offset, type === 'lineX' ? 0 : 1);
  if (type === 'rect') return [pair(range[0], offset[0], 0), pair(range[1], offset[1], 1)];
  return range.map((point: number[], i: number) => [point[0] - scale[0] * offset[i][0], point[1] - scale[1] * offset[i][1]]);
}

export class BrushTargets {
  readonly list: Target[] = [];
  constructor(finder: any, ecModel: any, gridsOnly = false) {
    const found = parseFinder(ecModel, finder, { includeMainTypes: MAIN_TYPES }), grids = new Map<any, { x: boolean; y: boolean }>();
    const need = (model: any) => {
      if (!grids.has(model)) grids.set(model, { x: false, y: false });
      return grids.get(model);
    };
    for (const axis of found.xAxisModels || []) need(axis.axis.grid.model).x = true;
    for (const axis of found.yAxisModels || []) need(axis.axis.grid.model).y = true;
    for (const grid of found.gridModels || []) { const own = need(grid); own.x = own.y = true; }
    grids.forEach((declared, model) => {
      const systems = model.coordinateSystem.getCartesians().filter((system: any) =>
        found.xAxisModels?.includes(system.getAxis('x').model) || found.yAxisModels?.includes(system.getAxis('y').model));
      this.list.push({ panelId: 'grid--' + model.id, model, systems, rect: () => model.coordinateSystem.getRect(), ...declared });
    });
    if (!gridsOnly) {
      for (const model of found.geoModels || []) {
        this.list.push({ panelId: 'geo--' + model.id, model, systems: [model.coordinateSystem], rect: () => model.coordinateSystem.getViewRect() });
      }
    }
  }

  /** The target an area belongs to; without one the area counts for the whole chart. */
  find(area: any, ecModel: any): Target {
    if (area.panelId) return this.list.find(target => target.panelId === area.panelId);
    const { xAxisModel, yAxisModel, gridModel, geoModel } = parseFinder(ecModel, area, { includeMainTypes: MAIN_TYPES });
    const grid = gridModel || (xAxisModel || yAxisModel)?.axis.grid.model;
    return this.list.find(target => target.model === grid || target.model === geoModel);
  }
  panels(api: any, typeOf?: (target: Target) => BrushType): Panel[] {
    return this.list.map(target => rectPanel(target.panelId, target.rect(), api, target.model, { type: typeOf?.(target) }));
  }
  controls(area: any, series: any, ecModel: any): boolean {
    const target = this.find(area, ecModel);
    return !target || target.systems.includes(series.coordinateSystem);
  }

  /** The range of each area in the data of every coordinate system it covers. */
  eachRange(areas: any[], ecModel: any, visit: (area: any, range: any, system: any) => void) {
    for (const area of areas) {
      for (const system of this.find(area, ecModel)?.systems || []) visit(area, convert(area.brushType, true, system, area.range, true).range, system);
    }
  }
  /** Adds data ranges to brushed areas, and how far they are off after rounding to categories. */
  complete(areas: any[], ecModel: any): any[] {
    this.eachRange(areas, ecModel, (area, range, system) => {
      (area.coordRanges ||= []).push(range);
      if (area.coordRange) return;
      area.coordRange = range;
      const back = convert(area.brushType, false, system, range);
      area.__rangeOffset = { offset: minus(area.brushType, back.range, area.range, [1, 1]), xyMinMax: back.extent };
    });
    return areas;
  }
  /** Works out where areas given by their data ranges are on screen now. */
  place(areas: any[], ecModel: any) {
    for (const area of areas) {
      const target = this.find(area, ecModel), last = area.__rangeOffset;
      area.range ||= [];
      if (!target) continue;
      area.panelId = target.panelId;
      const now = convert(area.brushType, false, target.systems[0], area.coordRange);
      const size = (extent: number[][], k: number) => extent[k][1] - extent[k][0];
      const scale = last && [0, 1].map(k => { const ratio = size(now.extent, k) / size(last.xyMinMax, k); return isNaN(ratio) ? 1 : ratio; });
      area.range = last ? minus(area.brushType, now.range, last.offset, scale) : now.range;
    }
  }
}
