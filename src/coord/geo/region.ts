// Regions of maps: polygons and lines from GeoJSON, or named elements of an SVG document.
import { BoundingRect, matrix, vector } from '../../render/geom.ts';

export interface PolygonGeometry { type: 'polygon'; exterior: number[][]; interiors?: number[][][] }
export interface LineGeometry { type: 'linestring'; points: number[][][] }
export type Geometry = PolygonGeometry | LineGeometry;
/** All rings or lines of a geometry. */
export const ringsOf = (geometry: Geometry): number[][][] => geometry.type === 'polygon' ? [geometry.exterior, ...(geometry.interiors || [])] : geometry.points;

/** Non-zero winding, as canvases fill paths. */
export function windingOf(points: ArrayLike<ArrayLike<number>>, x: number, y: number): number {
  let count = 0;
  for (let i = 0, j = points.length - 1; i < points.length; j = i++) {
    const [x0, y0] = points[j] as any, [x1, y1] = points[i] as any;
    if ((y0 <= y) === (y1 <= y)) continue;
    if (x0 + (y - y0) / (y1 - y0) * (x1 - x0) > x) count += y1 > y0 ? 1 : -1;
  }
  return count;
}

/** The middle of a polygon by area. */
function centroid(points: number[][]): number[] {
  let area = 0, x = 0, y = 0, [x0, y0] = points[points.length - 1];
  for (const [x1, y1] of points) {
    const a = x0 * y1 - x1 * y0;
    area += a;
    x += (x0 + x1) * a;
    y += (y0 + y1) * a;
    x0 = x1;
    y0 = y1;
  }
  return area ? [x / area / 3, y / area / 3] : [points[0][0] || 0, points[0][1] || 0];
}

export abstract class Region {
  abstract type: 'geoJSON' | 'geoSVG';
  protected center: number[];
  constructor(readonly name: string) {}
  setCenter(center: number[]) { this.center = center; }
  getCenter(): number[] { return this.center || (this.center = this.calcCenter()); }
  protected abstract calcCenter(): number[];
}

export class GeoJSONRegion extends Region {
  type = 'geoJSON' as const;
  properties: any;
  private rect: BoundingRect;
  constructor(name: string, readonly geometries: Geometry[], center?: number[]) {
    super(name);
    if (center) this.center = [center[0], center[1]];
  }
  protected calcCenter(): number[] {
    let largest: PolygonGeometry = null;
    for (const geometry of this.geometries) if (geometry.type === 'polygon' && geometry.exterior.length > (largest ? largest.exterior.length : 0)) largest = geometry;
    if (largest) return centroid(largest.exterior);
    const { x, y, width, height } = this.getBoundingRect();
    return [x + width / 2, y + height / 2];
  }
  getBoundingRect(projection?: any): BoundingRect {
    if (this.rect && !projection) return this.rect;
    let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
    for (const geometry of this.geometries) {
      for (const points of geometry.type === 'polygon' ? [geometry.exterior] : geometry.points) {
        for (const point of points) {
          const at = projection ? projection.project(point) : point;
          if (!at || !isFinite(at[0]) || !isFinite(at[1])) continue;
          x0 = Math.min(x0, at[0]); x1 = Math.max(x1, at[0]);
          y0 = Math.min(y0, at[1]); y1 = Math.max(y1, at[1]);
        }
      }
    }
    if (!isFinite(x0)) x0 = y0 = x1 = y1 = 0;
    const rect = new BoundingRect(x0, y0, x1 - x0, y1 - y0);
    if (!projection) this.rect = rect;
    return rect;
  }
  contain([x, y]: number[]): boolean {
    if (!this.getBoundingRect().contain(x, y)) return false;
    return this.geometries.some(geometry => geometry.type === 'polygon' && windingOf(geometry.exterior, x, y) !== 0 && !(geometry.interiors || []).some(hole => windingOf(hole, x, y) !== 0));
  }
  /** Moves the region into another rectangle, such as Alaska next to the rest of the US. */
  movedTo({ left, top, width, height }: any): GeoJSONRegion {
    const rect = this.getBoundingRect(), aspect = rect.width / rect.height;
    if (!width) width = aspect * height; else if (!height) height = width / aspect;
    const m = rect.calculateTransform({ x: left, y: top, width, height }), move = (points: number[][]) => points.map(point => vector.applyTransform([], point, m) as number[]);
    const out = new GeoJSONRegion(this.name, this.geometries.map((geometry): Geometry => geometry.type === 'polygon'
      ? { type: 'polygon', exterior: move(geometry.exterior), interiors: (geometry.interiors || []).map(move) }
      : { type: 'linestring', points: geometry.points.map(move) }), [left + width / 2, top + height / 2]);
    out.properties = this.properties;
    return out;
  }
  renamed(name: string): GeoJSONRegion {
    const out = new GeoJSONRegion(name, this.geometries, this.center);
    out.rect = this.rect;
    out.properties = this.properties;
    return out;
  }
}

export class SVGRegion extends Region {
  type = 'geoSVG' as const;
  constructor(name: string, private el: any, private root: any) { super(name); }
  protected calcCenter(): number[] {
    const { x, y, width, height } = this.el.getBoundingRect();
    let m = matrix.create();
    for (let el = this.el; el && el !== this.root; el = el.parent) m = matrix.mul([], el.getLocalTransform([]), m);
    return vector.applyTransform([], [x + width / 2, y + height / 2], m) as number[];
  }
}
