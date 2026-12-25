// Registered maps, from GeoJSON or SVG.
import { hasOwn, isString, type Dict } from '../../util/util.ts';
import { mapLoaders, pendingMaps } from '../../core/registry.ts';
import { Group } from '../../render/element.ts';
import { BoundingRect } from '../../render/geom.ts';
import { Rect } from '../../render/shapes.ts';
import { parseSVG, parseXML, type NamedElement } from '../../render/svg-parser.ts';
import { GeoJSONRegion, SVGRegion, type Geometry, type Region } from './region.ts';

export interface LoadedMap { regions: Region[]; byName: Map<string, Region>; rect: BoundingRect }

// ---- GeoJSON

/** Coordinates written as text: every character is a small step from the previous point. */
function decodeRing(text: string, [x, y]: number[], scale: number): number[][] {
  const out: number[][] = [], step = (i: number) => { const code = text.charCodeAt(i) - 64; return (code >> 1) ^ -(code & 1); };
  for (let i = 0; i < text.length; i += 2) {
    x += step(i);
    y += step(i + 1);
    out.push([x / scale, y / scale]);
  }
  return out;
}
function coordinatesOf(geometry: any, scale: number): any {
  const { type, coordinates, encodeOffsets: offsets } = geometry;
  if (!scale || !offsets) return coordinates;
  if (type === 'LineString') return decodeRing(coordinates, offsets, scale);
  if (type === 'MultiPolygon') return coordinates.map((rings: string[], i: number) => rings.map((ring, k) => decodeRing(ring, offsets[i][k], scale)));
  return coordinates.map((ring: string, i: number) => decodeRing(ring, offsets[i], scale));
}
/** The regions of a GeoJSON document, which may be compressed. */
export function parseGeoJSON(json: any, nameProperty = 'name'): GeoJSONRegion[] {
  const scale = json.UTF8Encoding ? json.UTF8Scale ?? 1024 : 0;
  return json.features.filter(({ geometry, properties }: any) => geometry && properties && geometry.coordinates.length > 0).map(({ geometry, properties }: any) => {
    const list = coordinatesOf(geometry, scale), out: Geometry[] = [];
    const polygon = ([exterior, ...interiors]: number[][][]) => { if (exterior) out.push({ type: 'polygon', exterior, interiors }); };
    switch (geometry.type) {
      case 'Polygon': polygon(list); break;
      case 'MultiPolygon': list.forEach(polygon); break;
      case 'LineString': out.push({ type: 'linestring', points: [list] }); break;
      case 'MultiLineString': out.push({ type: 'linestring', points: list }); break;
    }
    const region = new GeoJSONRegion(properties[nameProperty], out, properties.cp);
    region.properties = properties;
    return region;
  });
}

/** Better places for the labels of regions whose middle is not where people expect it. */
const CENTERS: Dict<Dict<number[]>> = { world: { Russia: [100, 60], 'United States': [-99, 38], 'United States of America': [-99, 38] } };
const NUDGES: Dict<Dict<number[]>> = { china: { 南海诸岛: [32, 80], 广东: [0, -10], 香港: [10, 5], 澳门: [-10, 10], 天津: [5, 5] } };

class GeoJSONMap {
  type = 'geoJSON' as const;
  private json: any;
  private parsed = new Map<string, { regions: GeoJSONRegion[]; rect: BoundingRect }>();
  constructor(private name: string, source: any, private specialAreas: any) { this.json = isString(source) ? JSON.parse(source) : source; }

  load(nameMap?: Dict<string>, nameProperty = 'name'): LoadedMap {
    let known = this.parsed.get(nameProperty);
    if (!known) {
      const regions = this.read(nameProperty);
      let rect: BoundingRect = null;
      for (const region of regions) if (rect) rect.union(region.getBoundingRect()); else rect = region.getBoundingRect().clone();
      this.parsed.set(nameProperty, known = { regions, rect: rect || new BoundingRect(0, 0, 0, 0) });
    }
    const byName = new Map<string, Region>();
    const regions = known.regions.map(region => {
      const own = nameMap && hasOwn(nameMap, region.name) ? region.renamed(nameMap[region.name]) : region;
      byName.set(own.name, own);
      return own;
    });
    return { regions, byName, rect: known.rect };
  }
  private read(nameProperty: string): GeoJSONRegion[] {
    let regions: GeoJSONRegion[];
    try { regions = this.json ? parseGeoJSON(this.json, nameProperty) : []; } catch (e) { throw new Error(`Invalid geoJson format\n${(e as Error).message}`); }
    return regions.map(region => {
      const center = CENTERS[this.name]?.[region.name], nudge = NUDGES[this.name]?.[region.name], area = this.specialAreas?.[region.name];
      if (center) region.setCenter(center);
      if (nudge) { const [x, y] = region.getCenter(); region.setCenter([x + nudge[0] / 10.5, y - nudge[1] / (10.5 / 0.75)]); }
      return area ? region.movedTo(area) : region;
    });
  }
  forUser() { return { geoJson: this.json, geoJSON: this.json, specialAreas: this.specialAreas }; }
}

// ---- SVG

/** One set of elements made from an SVG map. */
export interface Drawing { root: any; rect: BoundingRect; named: NamedElement[] }
const REGION_TAGS = new Set(['rect', 'circle', 'line', 'ellipse', 'polygon', 'polyline', 'path', 'text', 'tspan', 'g']);

export class SVGMap {
  type = 'geoSVG' as const;
  private xml: any;
  private rect: BoundingRect;
  private loaded: LoadedMap;
  /** Drawings nobody shows at the moment. */
  private spare: Drawing[] = [];
  constructor(_name: string, source: any) { this.xml = parseXML(source); }

  load(): LoadedMap {
    if (this.loaded) return this.loaded;
    const drawing = this.draw(), byName = new Map<string, Region>(), regions: Region[] = [];
    this.spare.push(drawing);
    for (const { name, from, el } of drawing.named) {
      if (from) continue;
      const region = new SVGRegion(name, el, drawing.root);
      regions.push(region);
      byName.set(name, region);
    }
    return this.loaded = { regions, byName, rect: this.rect.clone() };
  }
  private draw(): Drawing {
    let parsed;
    try { parsed = parseSVG(this.xml); } catch (e) { throw new Error(`Invalid svg format\n${(e as Error).message}`); }
    const { root: content, width, height, viewBox } = parsed, root = new Group();
    root.add(content);
    if (!this.rect) {
      const drawn = viewBox || content.getBoundingRect();
      this.rect = new BoundingRect(width != null ? 0 : drawn.x, height != null ? 0 : drawn.y, width ?? drawn.width, height ?? drawn.height);
    }
    const { rect } = this;
    if (viewBox) {
      const scale = Math.min(rect.width / viewBox.width, rect.height / viewBox.height);
      content.scaleX = content.scaleY = scale;
      content.x = rect.x + rect.width / 2 - (viewBox.x + viewBox.width / 2) * scale;
      content.y = rect.y + rect.height / 2 - (viewBox.y + viewBox.height / 2) * scale;
    }
    root.setClipPath(new Rect({ shape: rect.plain() }));
    const named = parsed.named.filter(({ tag }) => REGION_TAGS.has(tag));
    for (const { el } of named) { el.silent = false; if (el.isGroup) el.traverse((child: any) => { child.silent = false; }); }
    // Options are applied on top of what the document says, every time from the start.
    root.traverse((el: any) => { if (!el.isGroup) el.svgLook = { ...el.style }; });
    return { root, rect, named };
  }
  take(): Drawing { this.load(); return this.spare.pop() || this.draw(); }
  give(drawing: Drawing) { this.spare.push(drawing); }
  forUser(): any { return undefined; }
}

// ---- the registry

const known = new Map<string, GeoJSONMap | SVGMap>();
function register(name: string, source: any, specialAreas?: any) {
  if (source.svg) { known.set(name, new SVGMap(name, source.svg)); return; }
  const json = source.geoJson || source.geoJSON;
  known.set(name, json && !source.features ? new GeoJSONMap(name, json, source.specialAreas) : new GeoJSONMap(name, source, specialAreas));
}
export const mapSource = (name: string) => known.get(name);
export function loadMap(name: string, nameMap?: any, nameProperty?: string): LoadedMap {
  const source = known.get(name);
  if (source) return source.load(nameMap, nameProperty || undefined);
  console.error(`Map ${name} not exists. The GeoJSON of the map must be provided.`);
  return { regions: [], byName: new Map(), rect: new BoundingRect(0, 0, 0, 0) };
}
mapLoaders.register = register;
mapLoaders.get = name => known.get(name)?.forUser();
for (const name of Object.keys(pendingMaps)) register(name, (pendingMaps as any)[name][0], (pendingMaps as any)[name][1]);
