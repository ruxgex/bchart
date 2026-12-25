// The coordinate system of maps, and the `geo` component.
import { isFunction, isString, merge, mergeAll } from '../../util/util.ts';
import { getBoxLayoutParams, getLayoutRect, applyPreserveAspect, layoutReference } from '../../util/layout.ts';
import { parsePercent } from '../../util/number.ts';
import { registerCoordinateSystem } from '../../core/registry.ts';
import { ComponentModel, registerModel } from '../../model/component.ts';
import { defaultEmphasis } from '../../model/compat.ts';
import { Model } from '../../model/model.ts';
import { SINGLE } from '../../model/refer.ts';
import { COLORS } from '../../model/theme.ts';
import { attach, referredSystem } from '../attach.ts';
import { oldCenterBase, View } from '../view.ts';
import type { GeoJSONRegion, Region } from './region.ts';
import { loadMap, mapSource } from './source.ts';

/** Degrees of longitude are shorter than those of latitude where most people live. */
const FLAT = 0.75;

export class Geo {
  type = 'geo';
  static dimensions = ['lng', 'lat'];
  dimensions = Geo.dimensions;
  readonly view: View;
  readonly resourceType: 'geoJSON' | 'geoSVG';
  readonly regions: Region[];
  readonly aspectScale: number;
  readonly projection: any;
  model: any;
  private byName: Map<string, Region>;
  private places = new Map<string, number[]>();
  private clip: boolean;

  /** `host` is the geo component or map series whose options describe the map. */
  constructor(readonly name: string, readonly map: string, host: any, nameMap: any, api: any) {
    const loaded = loadMap(map, nameMap, host.get('nameProperty')), isSVG = (this.resourceType = mapSource(map)?.type) === 'geoSVG';
    let projection = isSVG ? null : host.get('projection');
    if (projection && !(projection.project && projection.unproject)) {
      console.warn('project and unproject must be both provided in the projection.');
      projection = null;
    }
    this.projection = projection || null;
    this.regions = loaded.regions;
    this.byName = loaded.byName;
    this.clip = !!host.getShallow('clip', true);
    this.aspectScale = projection ? 1 : host.get('aspectScale') ?? (isSVG ? 1 : FLAT);
    this.view = new View(!isSVG && !projection, oldCenterBase(host.ecModel, api));
    let { rect } = loaded;
    if (projection) {
      const rects = loaded.regions.map(region => (region as GeoJSONRegion).getBoundingRect(projection));
      if (rects.length) { rect = rects[0].clone(); for (const other of rects) rect.union(other); }
    }
    this.view.setDataRect(rect);
  }

  /** Finds the rectangle on the screen. */
  place(host: any, api: any) {
    const { view, projection } = this, corners = host.get('boundingCoords');
    if (corners) {
      let [[x0, y0], [x1, y1]] = corners;
      if (![x0, y0, x1, y1].every(isFinite)) console.error('Invalid boundingCoords');
      else {
        if (projection) {
          // Straight edges may become curves.
          const points: number[][] = [], edge = (ax: number, ay: number, bx: number, by: number) => { for (let i = 0; i <= 100; i++) points.push(projection.project([ax + (bx - ax) * i / 100, ay + (by - ay) * i / 100])); };
          edge(x0, y0, x1, y0);
          edge(x1, y0, x1, y1);
          edge(x1, y1, x0, y1);
          edge(x0, y1, x0, y0);
          const xs = points.map(point => point[0]), ys = points.map(point => point[1]);
          [x0, x1, y0, y1] = [Math.min(...xs), Math.max(...xs), Math.min(...ys), Math.max(...ys)];
        }
        view.setDataRect({ x: x0, y: y0, width: x1 - x0, height: y1 - y0 });
      }
    }
    const data = view.dataRect, aspect = data.width / data.height * this.aspectScale, { rect: container } = layoutReference(host, api);
    const center = host.get('layoutCenter'), size = host.get('layoutSize');
    if (center && size) {
      const x = parsePercent(center[0], container.width) + container.x, y = parsePercent(center[1], container.height) + container.y;
      const side = parsePercent(size, Math.min(container.width, container.height));
      if (![x, y, side].some(isNaN)) {
        const width = aspect > 1 ? side : side * aspect, height = aspect > 1 ? side / aspect : side;
        view.setViewRect({ x: x - width / 2, y: y - height / 2, width, height });
        view.configure(host);
        return;
      }
      console.warn('Given layoutCenter or layoutSize data are invalid. Use left/top/width/height instead.');
    }
    view.setViewRect(applyPreserveAspect(host, getLayoutRect({ ...getBoxLayoutParams(host), aspect }, container), aspect));
    view.configure(host);
  }

  getRegion(name: string): Region { return this.byName.get(name); }
  getRegionByCoord(at: number[]): Region { return this.regions.find(region => region.type === 'geoJSON' && (region as GeoJSONRegion).contain(at)); }
  addGeoCoord(name: string, at: number[]) { this.places.set(name, at); }
  getGeoCoord(name: string): number[] { return this.places.get(name) || this.byName.get(name)?.getCenter(); }

  /** Takes longitude and latitude, or the name of a region. */
  dataToPoint(data: any, noRoam?: boolean, out?: number[]): number[] {
    let at = isString(data) ? this.getGeoCoord(data) : data;
    if (at && this.projection) at = this.projection.project(at);
    return at ? this.view.dataToPoint(at, noRoam, out) : undefined;
  }
  pointToData(point: number[], _reserved?: any, out?: number[]): number[] {
    const at = this.view.pointToData(point, null, out);
    return this.projection ? this.projection.unproject(at) : at;
  }
  private found({ geoModel, seriesModel }: any) { return geoModel ? geoModel.coordinateSystem : seriesModel ? seriesModel.coordinateSystem || seriesModel.getReferringComponents('geo', SINGLE).models[0]?.coordinateSystem : null; }
  convertToPixel(_ecModel: any, finder: any, value: any) { return this.found(finder) === this ? this.dataToPoint(value) : null; }
  convertFromPixel(_ecModel: any, finder: any, pixel: any) { return this.found(finder) === this ? this.pointToData(pixel) : null; }
  containPoint(point: number[]) { return this.view.containPoint(point); }
  getArea(tolerance?: number) { return this.view.getArea(tolerance); }
  shouldClip() { return this.clip; }
  getBoundingRect() { return this.view.getBoundingRect(); }
  getViewRect() { return this.view.getViewRect(); }
  getRoamTransform() { return this.view.getRoamTransform(); }
  prepareCustom() {
    const { x, y, width, height } = this.getBoundingRect();
    return {
      coordSys: { type: 'geo', x, y, width, height, zoom: this.view.getZoom() },
      api: {
        coord: (data: any) => this.dataToPoint(data),
        size: (size: number[], at: number[] = [0, 0]) => [0, 1].map(k => {
          const end = (sign: number) => { const p = at.slice(); p[k] = at[k] + sign * size[k] / 2; return this.dataToPoint(p)[k]; };
          return Math.abs(end(-1) - end(1));
        }),
      },
    };
  }

  static create(ecModel: any, api: any): Geo[] {
    const all: Geo[] = [];
    ecModel.eachComponent('geo', (model: any, i: number) => {
      const map = model.get('map'), geo = new Geo(map + i, map, model, model.get('nameMap'), api);
      all.push(geo);
      model.coordinateSystem = geo;
      geo.model = model;
      geo.place(model, api);
    });
    ecModel.eachSeries((series: any) => { attach(series, 'geo', (type, model) => model.subType === 'map' ? model.hostGeo()?.coordinateSystem : referredSystem(type, model)); });
    for (const { all: series, host } of mapGroups(ecModel, true)) {
      if (host) continue;
      const map = series[0].mapType(), geo = new Geo(map, map, series[0], mergeAll(series.map(one => one.get('nameMap') || {})), api);
      all.push(geo);
      geo.place(series[0], api);
      for (const one of series) {
        one.group = null;
        one.coordinateSystem = geo;
        const places = one.get('geoCoord') || {};
        for (const name of Object.keys(places)) geo.addGeoCoord(name, places[name]);
      }
    }
    return all;
  }
}

/** Map series that show the same map are drawn as one. */
export interface MapGroup { host: any; all: any[]; shown: any[] }
export function mapGroups(ecModel: any, unfiltered?: boolean): MapGroup[] {
  const groups = new Map<string, MapGroup>();
  ecModel.eachRawSeriesByType('map', (series: any) => {
    const host = series.hostGeo(), key = host ? `geo ${host.id}` : `map ${series.mapType()}`;
    let group = groups.get(key);
    if (!group) groups.set(key, group = { host, all: [], shown: [] });
    if (!unfiltered && !ecModel.isSeriesFiltered(series)) group.shown.push(series);
    group.all.push(series);
  });
  return [...groups.values()];
}

/** The option of a region, together with the style its GeoJSON feature may bring. */
export const regionOption = (region: any, option?: any): any => {
  const own = region?.properties?.echartsStyle;
  return own ? merge(merge({}, option || {}, true), own) : option;
};

class GeoModel extends ComponentModel {
  static type = 'geo';
  static layoutMode = 'box';
  private regionModels: Map<string, any>;
  init(option: any, _parent?: any, ecModel?: any) {
    this.mergeDefaultAndTheme(option, ecModel);
    if (mapSource(option.map)?.type === 'geoJSON') {
      const style = option.itemStyle || (option.itemStyle = {});
      if (!('color' in style)) style.color = option.defaultItemStyleColor || COLORS.backgroundTint;
    }
    defaultEmphasis(option, 'label', ['show']);
  }
  optionUpdated() {
    const { option } = this, { regions } = loadMap(option.map, option.nameMap, option.nameProperty), selected: any = {};
    const byName = new Map<string, any>();
    for (const one of option.regions || []) byName.set(one.name, one);
    for (const region of regions) if (!byName.has(region.name) || (region as any).properties?.echartsStyle) byName.set(region.name, regionOption(region, byName.get(region.name)) || { name: region.name });
    option.regions = [...byName.values()];
    this.regionModels = new Map();
    for (const one of option.regions) {
      if (!one.name) continue;
      this.regionModels.set(one.name, new Model(one, this, this.ecModel));
      if (one.selected) selected[one.name] = true;
    }
    if (!option.selectedMap) option.selectedMap = selected;
  }
  getRegionModel(name: string) { return this.regionModels.get(name) || new Model(null, this, this.ecModel); }
  getFormattedLabel(name: string, status = 'normal') {
    const formatter = this.getRegionModel(name).get(status === 'normal' ? ['label', 'formatter'] : ['emphasis', 'label', 'formatter']);
    if (isFunction(formatter)) return (formatter as any)({ name, status });
    if (isString(formatter)) return formatter.replace('{a}', name ?? '');
  }
  select(name: string) {
    const { option } = this;
    if (!option.selectedMode) return;
    if (option.selectedMode !== 'multiple') option.selectedMap = null;
    (option.selectedMap || (option.selectedMap = {}))[name] = true;
  }
  unSelect(name: string) { const { selectedMap } = this.option; if (selectedMap) selectedMap[name] = false; }
  toggleSelected(name: string) { if (this.isSelected(name)) this.unSelect(name); else this.select(name); }
  isSelected(name: string) { return !!this.option.selectedMap?.[name]; }
  ownView() { return (this as any).coordinateSystem?.view; }
}
registerModel(GeoModel);
registerCoordinateSystem('geo', Geo);
