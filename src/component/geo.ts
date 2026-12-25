// Draws maps, for the `geo` component and for map series.
import { registerAction, registerComponentView } from '../core/registry.ts';
import { ecData, enableComponentHover, enableHover, setDefaultStates } from '../core/states.ts';
import { ComponentView } from '../core/view.ts';
import { labelModels, setLabel } from '../label/style.ts';
import { conditionFromPayload } from '../model/refer.ts';
import { mapGroups, type Geo } from '../coord/geo/geo.ts';
import { ringsOf, type GeoJSONRegion } from '../coord/geo/region.ts';
import { mapSource, SVGMap, type Drawing } from '../coord/geo/source.ts';
import type { Placing } from '../coord/view.ts';
import { Group, Path } from '../render/element.ts';
import { BoundingRect } from '../render/geom.ts';
import { reconcile } from '../render/reconcile.ts';
import { Rect } from '../render/shapes.ts';
import { decalPattern } from '../visual/decal.ts';
import { bindRoam, roam, RoamController } from './roam.ts';
import { itemTooltip } from './tooltip/config.ts';

/** The outline of a region: rings or lines, each a flat list of coordinates. */
class Outline extends Path {
  buildPath(ctx: any, { rings, closed }: { rings: Float64Array[]; closed: boolean }) {
    for (const ring of rings) {
      ctx.moveTo(ring[0], ring[1]);
      for (let i = 2; i < ring.length; i += 2) ctx.lineTo(ring[i], ring[i + 1]);
      if (closed) ctx.closePath();
    }
  }
  getBoundingRect() {
    if (!this._rect) {
      let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
      for (const ring of this.shape.rings) {
        for (let i = 0; i < ring.length; i += 2) {
          const x = ring[i], y = ring[i + 1];
          if (x < x0) x0 = x;
          if (x > x1) x1 = x;
          if (y < y0) y0 = y;
          if (y > y1) y1 = y;
        }
      }
      this._rect = x0 <= x1 ? new BoundingRect(x0, y0, x1 - x0, y1 - y0) : new BoundingRect(0, 0, 0, 0);
    }
    return super.getBoundingRect();
  }
  contain(x: number, y: number) {
    const [px, py] = this.transformCoordToLocal(x, y);
    if (!this.getBoundingRect().contain(px, py)) return false;
    if (!this.hasFill()) return super.contain(x, y);
    let winding = 0;
    for (const ring of this.shape.rings) {
      let x0 = ring[ring.length - 2], y0 = ring[ring.length - 1];
      for (let i = 0; i < ring.length; i += 2) {
        const x1 = ring[i], y1 = ring[i + 1];
        if ((y0 <= py) !== (y1 <= py) && x0 + (py - y0) / (y1 - y0) * (x1 - x0) > px) winding += y1 > y0 ? 1 : -1;
        x0 = x1;
        y0 = y1;
      }
    }
    if (winding || !this.hasStroke()) return winding !== 0;
    const scale = this.style.strokeNoScale ? this.getLineScale() : 1;
    return scale > 1e-10 && this.getPath().containStroke(px, py, (this.style.lineWidth ?? 1) / scale);
  }
}
Object.assign(Outline.prototype, { type: 'compound', segmentIgnoreThreshold: 1, culling: true, takeOver() {} });

interface RegionShape { polygons: Float64Array[]; lines: Float64Array[] }

/** Sends rings through the stream of a d3 projection, which may cut them apart. */
function streamed(rings: number[][][], stream: any, isLine: boolean): number[][][] {
  const out: number[][][] = [];
  let points: number[][] = [];
  const start = () => { points = []; }, end = () => { if (points.length) out.push(points); points = []; };
  const pipe = stream({
    polygonStart: start, polygonEnd: end, lineStart: start, lineEnd: end, sphere() {},
    point(x: number, y: number) { if (isFinite(x) && isFinite(y)) points.push([x, y]); },
  });
  if (!isLine) pipe.polygonStart();
  for (const ring of rings) {
    pipe.lineStart();
    for (const [x, y] of ring) pipe.point(x, y);
    pipe.lineEnd();
  }
  if (!isLine) pipe.polygonEnd();
  return out;
}
const placed = (point: number[], { x, y, scaleX, scaleY }: Placing) => point && [x + scaleX * point[0], y + scaleY * point[1]];
function flatten(points: number[][], { x, y, scaleX, scaleY }: Placing, project?: (point: number[]) => number[]): Float64Array {
  const out = new Float64Array(points.length * 2);
  let n = 0;
  for (let point of points) {
    if (project && !(point = project(point))) continue;
    out[n++] = x + scaleX * point[0];
    out[n++] = y + scaleY * point[1];
  }
  return n < out.length ? out.slice(0, n) : out;
}

const STYLED = new Set(['rect', 'circle', 'line', 'ellipse', 'polygon', 'polyline', 'path']);
function regionStyle(model: any) {
  const style = model.getItemStyle(), color = model.get('areaColor');
  if (color != null) style.fill = color;
  return style;
}
/** Lines show the colour of their region. */
const lineStyle = (style: any) => style && { ...style, stroke: style.stroke || style.fill, fill: null };

export class MapPainter {
  readonly group = new Group();
  /** Carries the moving and zooming. */
  private stage = new Group();
  private regions = new Group();
  private svg = new Group();
  private controller: RoamController;
  private shapes = new Map<any, RegionShape>();
  private shapesKey: any[] = [];
  private byName = new Map<string, any[]>();
  private map: string;
  private drawing: Drawing;

  constructor(api: any) {
    this.controller = new RoamController(api.getZr());
    this.group.add(this.stage);
    this.stage.add(this.regions);
    this.stage.add(this.svg);
  }

  draw(model: any, ecModel: any, api: any, payload: any) {
    const geo: Geo = model.coordinateSystem, { view } = geo, isGeo = model.mainType === 'geo';
    let data = model.getData?.();
    if (isGeo) ecModel.eachRawSeriesByType('map', (series: any) => { if (!data && series.hostGeo() === model) data = series.getData(); });
    const clip = geo.shouldClip() ? view.getViewRect() : null, first = !this.regions.childAt(0) || payload;
    if (clip) this.group.setClipPath(new Rect({ shape: clip.plain() })); else this.group.removeClipPath();
    view.place(this.stage, 'roam', first ? null : model);

    const rows = new Map<string, number>();
    if (data) for (let i = data.count() - 1; i >= 0; i--) rows.set(data.getName(i), i);
    const dresser = new RegionDresser(model, data, rows, isGeo, api);
    this.byName.clear();
    if (geo.resourceType === 'geoSVG') { reconcile(this.regions, []); this.drawSVG(geo, dresser, model); }
    else { this.freeSVG(); this.drawRegions(geo, dresser); }
    bindRoam(this.controller, model, api, { inside: (_e, x, y) => geo.containPoint([x, y]), clip, roams: false });
  }
  /** After dragging or zooming only the transform changes. */
  roamed(model: any) { model.coordinateSystem.view.place(this.stage, 'roam'); }

  private shapeOf(region: GeoJSONRegion, geo: Geo): RegionShape {
    const { raw } = geo.view, { projection } = geo, key = [geo.map, projection, raw.x, raw.y, raw.scaleX, raw.scaleY];
    if (key.some((value, i) => value !== this.shapesKey[i])) { this.shapes.clear(); this.shapesKey = key; }
    let shape = this.shapes.get(region.geometries);
    if (shape) return shape;
    this.shapes.set(region.geometries, shape = { polygons: [], lines: [] });
    for (const geometry of region.geometries) {
      const isLine = geometry.type !== 'polygon', rings = ringsOf(geometry), list = isLine ? shape.lines : shape.polygons;
      if (projection?.stream) for (const points of streamed(rings, projection.stream, isLine)) list.push(flatten(points, raw));
      else for (const points of rings) list.push(flatten(points, raw, projection?.project));
    }
    return shape;
  }
  private drawRegions(geo: Geo, dresser: RegionDresser) {
    const groups = new Map<string, any>();
    for (const region of geo.regions as GeoJSONRegion[]) {
      const { name } = region;
      let group = groups.get(name);
      if (!group) { groups.set(name, group = new Group()); group.key = name; }
      const { polygons, lines } = this.shapeOf(region, geo), center = region.getCenter(), at = placed(geo.projection ? geo.projection.project(center) : center, geo.view.raw);
      for (const [rings, closed] of [[polygons, true], [lines, false]] as [Float64Array[], boolean][]) {
        if (!rings.length) continue;
        const el: any = new Outline({ shape: { rings, closed } });
        group.add(el);
        dresser.style(el, name, !closed);
        dresser.label(el, name, at);
      }
    }
    reconcile(this.regions, [...groups.values()]);
    for (const [name, group] of groups) { dresser.identify(group, name); this.byName.set(name, [group]); }
  }

  private drawSVG(geo: Geo, dresser: RegionDresser, model: any) {
    this.svg.attr(geo.view.raw);
    if (this.map !== geo.map) {
      this.freeSVG();
      this.map = geo.map;
      this.drawing = (mapSource(geo.map) as SVGMap).take();
      this.svg.add(this.drawing.root);
    }
    let focusSelf = false;
    for (const { name, from, tag, el } of this.drawing.named) {
      const shape = !el.isGroup;
      if (shape) {
        el.culling = true;
        el.useStyle(el.svgLook);
        if (STYLED.has(tag)) dresser.style(el, name, false);
      }
      el.z2EmphasisLift = 0;
      dresser.silence(el, name);
      if (from) continue;
      const active = STYLED.has(tag) || tag === 'g';
      if (active) dresser.label(el, name, null);
      if (dresser.identify(el, name, active) === 'self') focusSelf = true;
      if (active) { const list = this.byName.get(name); if (list) list.push(el); else this.byName.set(name, [el]); }
    }
    if (!focusSelf || model.mainType !== 'geo') return;
    // Everything else fades, also what is no region.
    const { opacity } = model.getModel(['blur', 'itemStyle']).getItemStyle();
    this.drawing.root.traverse((el: any) => {
      if (el.isGroup) return;
      setDefaultStates(el);
      const blur = el.ensureState('blur');
      if (opacity != null && blur.style?.opacity == null) blur.style = { ...blur.style, opacity };
      el.ensureState('emphasis');
    });
  }
  private freeSVG() {
    if (!this.drawing) return;
    this.svg.removeAll();
    (mapSource(this.map) as SVGMap)?.give?.(this.drawing);
    this.drawing = this.map = null;
  }

  dispatchers(name: string): any[] { return this.byName.get(name) || []; }
  remove() {
    this.regions.removeAll();
    this.byName.clear();
    this.freeSVG();
    this.controller.disable();
    this.group.parent?.remove(this.group);
  }
}

/** Gives the elements of a region the looks, label, data and behaviour the options ask for. */
class RegionDresser {
  private byVisualMap: boolean;
  constructor(private model: any, private data: any, private rows: Map<string, number>, private isGeo: boolean, private api: any) {
    this.byVisualMap = data?.getVisual('visualMeta')?.length > 0;
  }
  style(el: any, name: string, isLine: boolean) {
    const { data, rows, api } = this, model = this.model.getRegionModel(name), i = rows.get(name), style = regionStyle(model.getModel('itemStyle'));
    if (data && i != null) {
      const visual = data.getItemVisual(i, 'style'), decal = data.getItemVisual(i, 'decal');
      if (this.byVisualMap && visual?.fill) style.fill = visual.fill;
      if (decal) style.decal = decalPattern(decal, api);
    }
    const line = isLine ? lineStyle : (plain: any) => plain;
    el.setStyle(line(style));
    el.style.strokeNoScale = true;
    el.buildStates = () => { for (const state of ['emphasis', 'select', 'blur']) el.ensureState(state).style = line(regionStyle(model.getModel([state, 'itemStyle']))); };
    setDefaultStates(el);
  }
  label(el: any, name: string, at: number[]) {
    const { model, data, rows, isGeo } = this, i = rows.get(name);
    const empty = data && isNaN(i == null ? NaN : data.get(data.mapDimension('value'), i));
    if (!isGeo && !empty && !(data && data.getItemLayout(i)?.showLabel)) { el.removeTextContent(); return; }
    setLabel(el, labelModels(model.getRegionModel(name)), {
      labelFetcher: !data || i != null ? model : null, labelDataIndex: isGeo ? name : i as any, defaultText: name,
      specified: at ? { normal: { align: 'center', verticalAlign: 'middle' } } : null,
    } as any);
    el.disableLabelAnimation = true;
    if (!at || !el.getTextContent()) return;
    const rect = el.getBoundingRect();
    el.setTextConfig({ layoutRect: rect.clone(), position: [`${(at[0] - rect.x) / rect.width * 100}%`, `${(at[1] - rect.y) / rect.height * 100}%`] });
  }
  silence(el: any, name: string) { const silent = this.model.getRegionModel(name).get('silent', true); if (silent != null) el.silent = silent; }
  /** Returns what the region focuses on when it is hovered. */
  identify(el: any, name: string, active = true): any {
    const { model, data, rows, isGeo } = this, regionModel = model.getRegionModel(name), i = rows.get(name);
    this.silence(el, name);
    if (data) { if (i != null) data.setItemGraphicEl(i, el); }
    else {
      ecData(el).eventData = { componentType: 'geo', componentIndex: model.componentIndex, geoIndex: model.componentIndex, name, region: regionModel.option || {} };
      itemTooltip(el, model, name, regionModel.get('tooltip'));
    }
    if (!active) return null;
    const emphasis = regionModel.getModel('emphasis'), focus = emphasis.get('focus');
    el.highDownSilentOnTouch = !!model.get('selectedMode');
    enableHover(el, focus, emphasis.get('blurScope'), emphasis.get('disabled'));
    if (isGeo) enableComponentHover(el, model, name);
    return focus;
  }
}

class GeoView extends ComponentView {
  static type = 'geo';
  focusBlurEnabled = true;
  private painter: MapPainter;
  private model: any;
  private api: any;
  render(model: any, ecModel: any, api: any, payload: any) {
    this.model = model;
    this.api = api;
    if (!model.get('show')) { this.remove(); return; }
    if (!this.painter) {
      const { group } = this.painter = new MapPainter(api);
      this.group.add(group);
      group.on('click', (e: any) => {
        let el = e.target;
        while (el && !ecData(el).eventData) el = el.__hostTarget || el.parent;
        if (el) this.api.dispatchAction({ type: 'geoToggleSelect', geoId: this.model.id, name: ecData(el).eventData.name });
      });
    }
    this.painter.draw(model, ecModel, api, payload);
    this.painter.group.silent = !!model.get('silent');
    this.updateSelectStatus(model, ecModel, api);
  }
  updateSelectStatus(model: any, _ecModel: any, api: any) {
    this.painter?.group.traverse((el: any) => {
      const { eventData } = ecData(el);
      if (!eventData) return;
      if (model.isSelected(eventData.name)) api.enterSelect(el); else api.leaveSelect(el);
      return true;
    });
  }
  roamed(_payload: any, model: any) { this.painter?.roamed(model); }
  findHighDownDispatchers(name: string) { return this.painter ? this.painter.dispatchers(name) : []; }
  remove() { this.painter?.remove(); this.painter = null; }
  dispose() { this.remove(); }
}
registerComponentView(GeoView);

for (const [type, event, method] of [['geoToggleSelect', 'geoselectchanged', 'toggleSelected'], ['geoSelect', 'geoselected', 'select'], ['geoUnSelect', 'geounselected', 'unSelect']]) {
  registerAction({ type, event, update: 'geo:updateSelectStatus' }, (payload: any, ecModel: any) => {
    const selected: any = {}, allSelected: any[] = [];
    ecModel.eachComponent(conditionFromPayload(payload, 'geo'), (model: any) => {
      model[method](payload.name);
      for (const { name } of model.coordinateSystem.regions) selected[name] = model.isSelected(name);
      allSelected.push({ geoIndex: model.componentIndex, name: Object.keys(selected).filter(name => selected[name]) });
    });
    return { selected, allSelected, name: payload.name };
  });
}
registerAction({ type: 'geoRoam', event: 'geoRoam', update: 'updateTransform' }, (payload: any, ecModel: any, api: any) => {
  const mainType = payload.componentType || (payload.geoId != null || payload.geoName != null || payload.geoIndex != null ? 'geo' : 'series');
  if (mainType !== 'geo' && mainType !== 'series') return;
  const groups = mainType === 'series' ? mapGroups(ecModel) : [];
  ecModel.eachComponent(conditionFromPayload(payload, mainType, mainType === 'series' ? 'map' : null), (model: any) => {
    const group = groups.find(({ shown }) => shown[0] === model);
    if (mainType === 'geo') roam(payload, model, ecModel, api);
    else if (group && !group.host) roam(payload, model, ecModel, api, [model, ...group.all.filter(other => other !== model)]);
  });
});
