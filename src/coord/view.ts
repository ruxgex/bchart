// A rectangle of data shown in a rectangle of the screen, which can be zoomed and dragged:
// what maps, graphs, trees and sankey diagrams are laid out in.
import { isString } from '../util/util.ts';
import { parseSize } from '../util/number.ts';
import { updateProps } from '../core/motion.ts';
import { BoundingRect } from '../render/geom.ts';

/** Data times scale plus shift. */
export interface Placing { x: number; y: number; scaleX: number; scaleY: number }
const STILL: Placing = { x: 0, y: 0, scaleX: 1, scaleY: 1 };
const compose = (outer: Placing, inner: Placing): Placing => ({
  x: outer.x + outer.scaleX * inner.x, y: outer.y + outer.scaleY * inner.y, scaleX: outer.scaleX * inner.scaleX, scaleY: outer.scaleY * inner.scaleY,
});

export const limitZoom = (zoom: number, limit: any): number => limit ? Math.max(Math.min(limit.max || Infinity, zoom), limit.min || 0) : zoom;
/** The size `center` used to be relative to, for charts that still count on it. */
export const oldCenterBase = (ecModel: any, api: any) => ecModel?.getShallow('legacyViewCoordSysCenterBase') ? { width: api.getWidth(), height: api.getHeight() } : null;

export class View {
  type = 'view';
  static dimensions = ['x', 'y'];
  dimensions = View.dimensions;
  dataRect: BoundingRect = null;
  viewRect: BoundingRect = null;
  zoom = 1;
  /** Fits the data into the view, moves and zooms the view, and both together. */
  raw = STILL;
  roam = STILL;
  overall = STILL;
  private center: any;
  private limit: any;
  /** The group that shows the content, and which of the placings it carries. */
  private element: any;
  private shows: 'roam' | 'overall';

  constructor(private flipY = false, private centerBase?: { width: number; height: number }) {}

  setDataRect({ x, y, width, height }: any) { this.dataRect = new BoundingRect(x, y, width, height); this.settle(); }
  setViewRect({ x, y, width, height }: any) { this.viewRect = new BoundingRect(x, y, width, height); this.settle(); }
  /** Reads `center`, `zoom` and `scaleLimit`. */
  configure(model: any) {
    this.center = model.getShallow('center');
    this.limit = model.getShallow('scaleLimit');
    this.zoom = limitZoom(model.getShallow('zoom') || 1, this.limit) || 1;
    this.settle();
  }
  private settle() {
    const { dataRect: data, viewRect: view, zoom } = this;
    if (!data || !view) return;
    const scaleX = view.width / data.width, scaleY = view.height / data.height;
    this.raw = this.flipY
      ? { x: view.x - data.x * scaleX, y: view.y + (data.y + data.height) * scaleY, scaleX, scaleY: -scaleY }
      : { x: view.x - data.x * scaleX, y: view.y - data.y * scaleY, scaleX, scaleY };
    const middle = this.middle(), focus = this.focus(middle);
    this.roam = { x: middle[0] - zoom * focus[0], y: middle[1] - zoom * focus[1], scaleX: zoom, scaleY: zoom };
    this.overall = compose(this.roam, this.raw);
  }
  private middle(): number[] { const { x, y, width, height } = this.viewRect; return [x + width / 2, y + height / 2]; }
  /** The place, before zooming, that ends up in the middle. */
  private focus(middle: number[]): number[] {
    const { center, centerBase: base, dataRect: data, raw } = this;
    if (!center) return middle;
    const x = base ? parseSize(center[0], base.width) : parseSize(center[0], data.width, data.x), y = base ? parseSize(center[1], base.height) : parseSize(center[1], data.height, data.y);
    return [raw.x + raw.scaleX * x, raw.y + raw.scaleY * y];
  }

  dataToPoint(data: ArrayLike<number>, noRoam?: boolean, out: number[] = []): number[] {
    const { x, y, scaleX, scaleY } = noRoam ? this.raw : this.overall;
    out[0] = x + scaleX * data[0];
    out[1] = y + scaleY * data[1];
    return out;
  }
  pointToData(point: ArrayLike<number>, _reserved?: any, out: number[] = []): number[] {
    const { x, y, scaleX, scaleY } = this.overall;
    out[0] = (point[0] - x) / scaleX;
    out[1] = (point[1] - y) / scaleY;
    return out;
  }
  containPoint(point: ArrayLike<number>): boolean { const [x, y] = this.pointToData(point); return this.dataRect.contain(x, y); }
  convertToPixel(_ecModel: any, finder: any, value: any) { return finder.seriesModel?.coordinateSystem === this ? this.dataToPoint(value) : null; }
  convertFromPixel(_ecModel: any, finder: any, pixel: any) { return finder.seriesModel?.coordinateSystem === this ? this.pointToData(pixel) : null; }
  getBoundingRect() { return this.dataRect.clone(); }
  getViewRect() { return this.viewRect.clone(); }
  getArea(tolerance = 0) { const { x, y, width, height } = this.viewRect; return new BoundingRect(x - tolerance, y - tolerance, width + 2 * tolerance, height + 2 * tolerance); }
  getRoamTransform(): number[] { const { x, y, scaleX, scaleY } = this.roam; return [scaleX, 0, 0, scaleY, x, y]; }
  getZoom() { return this.zoom; }

  /** Puts the content where it belongs; with a model it glides there. */
  place(element: any, shows: 'roam' | 'overall', model?: any) {
    this.element = element;
    this.shows = shows;
    if (model) updateProps(element, { ...this[shows] }, model);
    else { element.attr(this[shows]); element.dirty(); }
  }
  /** Applies dragging or zooming to the `center` and `zoom` options of the models that share this view. */
  move(payload: any, models: any[]) {
    let { roam } = this;
    const { element, raw } = this;
    if (element) {
      // It may still be gliding somewhere; go on from where it is.
      element.stopAnimation();
      const { x, y, scaleX } = element, zoom = this.shows === 'roam' ? scaleX : scaleX / raw.scaleX;
      roam = this.shows === 'roam' ? { x, y, scaleX: zoom, scaleY: zoom } : { x: x - zoom * raw.x, y: y - zoom * raw.y, scaleX: zoom, scaleY: zoom };
    }
    let { x, y, scaleX: zoom } = roam;
    if (payload.dx != null && payload.dy != null) { x += payload.dx; y += payload.dy; }
    if (payload.zoom != null) {
      const next = limitZoom(zoom * payload.zoom, this.limit), ratio = next / zoom;
      x -= (payload.originX - x) * (ratio - 1);
      y -= (payload.originY - y) * (ratio - 1);
      zoom = next;
    }
    const middle = this.middle(), focus = Math.abs(zoom) > 1e-6 ? [(middle[0] - x) / zoom, (middle[1] - y) / zoom] : middle;
    const at = [(focus[0] - raw.x) / raw.scaleX, (focus[1] - raw.y) / raw.scaleY], { center: before, dataRect: data } = this;
    if (before && !this.centerBase) {
      const percent = (value: any, position: number, start: number, size: number): any => isString(value) && value.trim().endsWith('%') && size ? `${(position - start) / size * 100}%` : position;
      at[0] = percent(before[0], at[0], data.x, data.width);
      at[1] = percent(before[1], at[1], data.y, data.height);
    }
    for (const { option } of models) { option.center = at.slice(); option.zoom = zoom; }
    this.configure(models[0]);
  }
  /** How much to scale nodes so that they follow the zoom only as far as `nodeScaleRatio` says. */
  nodeScale(model: any): number { return ((this.zoom - 1) * (model.getShallow('nodeScaleRatio', true) || 1) + 1) / (this.overall.scaleX || 1); }
}

/** The view of a series that draws into its own box. */
export function createView(model: any, api: any, data: any, view: any = data): View {
  const out = new View(false, oldCenterBase(model.ecModel, api));
  out.setDataRect(data);
  out.setViewRect(view);
  out.configure(model);
  return out;
}
