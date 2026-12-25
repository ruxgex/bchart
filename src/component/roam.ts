// Dragging and wheel zooming over an area of the chart, for maps, graphs and data zooms.
import { isString } from '../util/util.ts';
import { registerAction } from '../core/registry.ts';
import { Eventful } from '../render/element.ts';
import { stopEvent } from '../render/handler.ts';
import { conditionFromPayload } from '../model/refer.ts';

/** Something such as a brush can claim the pointer, which stops everything else from panning. */
const takers = new WeakMap<any, any>();
export const takePointer = (zr: any, key: any) => { takers.set(zr, key); };
export const releasePointer = (zr: any, key: any) => { if (takers.get(zr) === key) takers.delete(zr); };
export const pointerTaken = (zr: any): boolean => takers.has(zr);
registerAction({ type: 'takeGlobalCursor', event: 'globalCursorTaken', update: 'update' }, () => {});

const PASSABLE = new Set(['axisPointer', 'tooltip', 'brush']);
/** Whether the pointer is on something of another coordinate system that lies above `component`. */
export function onOtherSystem(e: any, api: any, component: any): boolean {
  const other = api.getComponentByElement(e.topTarget), system = other?.coordinateSystem;
  if (!system || other === component || PASSABLE.has(other.mainType) || system.model === component) return false;
  const level = (key: string) => (other.get(key) || 0) - (component.get(key) || 0);
  return (level('zlevel') || level('z')) > 0;
}

type Behaviour = 'zoomOnMouseWheel' | 'moveOnMouseMove' | 'moveOnMouseWheel';
type Condition = boolean | 'ctrl' | 'shift' | 'alt';
export interface RoamArea {
  api: any;
  /** The component or series that is moved. */
  component: any;
  z2?: number;
  inside(e: any, x: number, y: number): boolean;
  /** Points outside do not count, even with a global trigger. */
  clip?(e: any, x: number, y: number): boolean;
  /** `'global'` makes it work wherever the pointer is. */
  trigger?: string;
  zoomOnMouseWheel?: Condition; moveOnMouseMove?: Condition; moveOnMouseWheel?: Condition;
  preventDefaultMouseMove?: boolean;
  cursorGrab?: string; cursorGrabbing?: string;
}

const allowed = (behaviour: Behaviour, e: any, settings: Partial<Record<Behaviour, Condition>>): boolean => {
  const setting = settings[behaviour];
  return !behaviour || (!!setting && (!isString(setting) || !!e.event[setting + 'Key']));
};
const EVENTS = ['mousedown', 'mousemove', 'mouseup', 'mousewheel', 'pinch'];
/** The controllers of a chart; the topmost gets events first. */
const rosters = new WeakMap<any, RoamController[]>();

/** Triggers `pan`, `zoom` and `scrollMove`. */
export class RoamController extends Eventful {
  private area: RoamArea;
  private dragging = false;
  private x = 0;
  private y = 0;
  private moves = false;
  private zooms = false;
  private rank: number[];
  constructor(private zr: any) { super(); }

  /** `control`: true, false, `'move'` or `'scale'`. */
  enable(control: any, area: RoamArea) {
    const get = (key: string) => area.component.get(key) || 0, rank = [get('zlevel'), get('z'), area.z2 ?? -Infinity];
    this.area = { zoomOnMouseWheel: true, moveOnMouseMove: true, moveOnMouseWheel: false, preventDefaultMouseMove: true, ...area };
    this.moves = control == null || control === true || control === 'move' || control === 'pan';
    this.zooms = control == null || control === true || control === 'scale' || control === 'zoom';
    let roster = rosters.get(this.zr);
    if (!roster) {
      rosters.set(this.zr, roster = []);
      for (const name of EVENTS) this.zr.on(name, (e: any) => { for (const one of rosters.get(this.zr).slice()) (one as any)[name](e); });
    }
    if (!this.moves && !this.zooms) { this.disable(); return; }
    if (roster.includes(this) && this.rank.every((value, i) => value === rank[i])) return;
    this.disable();
    this.rank = rank;
    const above = (other: RoamController) => (other.rank[0] - rank[0] || other.rank[1] - rank[1] || (other.rank[2] === rank[2] ? 0 : other.rank[2] - rank[2])) > 0;
    let at = 0;
    while (at < roster.length && above(roster[at])) at++;
    roster.splice(at, 0, this);
  }
  disable() {
    const roster = rosters.get(this.zr) || [], at = roster.indexOf(this);
    if (at >= 0) roster.splice(at, 1);
    this.dragging = false;
  }
  dispose() { this.disable(); }
  isDragging() { return this.dragging; }

  private covers(e: any, x: number, y: number): boolean {
    const { api, component, trigger, inside, clip } = this.area;
    return !onOtherSystem(e, api, component) && (trigger === 'global' || inside(e, x, y)) && (!clip || clip(e, x, y));
  }
  protected mousedown(e: any) {
    if (!this.moves || e.which > 1 || e.roamed) return;
    for (let el = e.target; el; el = el.__hostTarget || el.parent) if (el.draggable) return;
    if (!this.covers(e, e.offsetX, e.offsetY)) return;
    this.x = e.offsetX;
    this.y = e.offsetY;
    this.dragging = true;
  }
  protected mousemove(e: any) {
    const { zr, area } = this, { offsetX: newX, offsetY: newY } = e;
    if (!this.moves || e.gestureEvent === 'pinch' || pointerTaken(zr) || e.roamed) return;
    if (!this.dragging || !allowed('moveOnMouseMove', e, area)) {
      if (!e.target && this.covers(e, newX, newY)) zr.setCursorStyle(area.cursorGrab ?? 'grab');
      return;
    }
    zr.setCursorStyle(area.cursorGrabbing ?? 'grabbing');
    const { x: oldX, y: oldY } = this;
    this.x = newX;
    this.y = newY;
    if (area.preventDefaultMouseMove) stopEvent(e.event);
    e.roamed = true;
    this.send('pan', 'moveOnMouseMove', e, { dx: newX - oldX, dy: newY - oldY, oldX, oldY, newX, newY });
  }
  protected mouseup(e: any) {
    if (!this.moves || e.roamed || e.which > 1) return;
    this.dragging = false;
    this.zr.setCursorStyle(!e.target && this.covers(e, e.offsetX, e.offsetY) ? this.area.cursorGrab ?? 'grab' : e.target?.cursor || 'default');
  }
  protected mousewheel(e: any) {
    const { area } = this, { wheelDelta: delta, offsetX: originX, offsetY: originY } = e, size = Math.abs(delta);
    if (!this.zooms || e.roamed || !delta) return;
    const zoom = allowed('zoomOnMouseWheel', e, area), move = allowed('moveOnMouseWheel', e, area);
    if (zoom) {
      const factor = size > 3 ? 1.4 : size > 1 ? 1.2 : 1.1;
      this.wheel('zoom', 'zoomOnMouseWheel', e, { scale: delta > 0 ? factor : 1 / factor, originX, originY });
    }
    if (move) this.wheel('scrollMove', 'moveOnMouseWheel', e, { scrollDelta: Math.sign(delta) * (size > 3 ? 0.4 : size > 1 ? 0.15 : 0.05), originX, originY });
  }
  protected pinch(e: any) {
    if (!this.zooms || pointerTaken(this.zr) || e.roamed) return;
    // What is between the fingers stays there.
    this.wheel('zoom', null, e, { scale: e.pinchScale, originX: e.pinchX, originY: e.pinchY });
  }
  private wheel(name: string, behaviour: Behaviour, e: any, info: any) {
    if (!this.covers(e, info.originX, info.originY)) return;
    stopEvent(e.event);
    e.roamed = true;
    this.send(name, behaviour, e, info);
  }
  /** Receivers that share a controller check with `allowed` whether their own settings permit the move. */
  private send(name: string, behaviour: Behaviour, e: any, info: any) {
    this.trigger(name, { ...info, allowed: (settings: any) => allowed(behaviour, e, settings) });
  }
}

// ---- moving the views of maps, graphs and trees

const roamType = ({ mainType, subType }: any) => `${mainType !== 'series' ? mainType : subType === 'map' ? 'geo' : subType}Roam`;
export interface RoamBinding { inside: RoamArea['inside']; clip?: { contain(x: number, y: number): boolean }; roams?: any }

/** Lets the pointer move the view of a model, which `ownView()` returns; models that share the view of another have none. */
export function bindRoam(controller: RoamController, model: any, api: any, { inside, clip, roams = null }: RoamBinding) {
  if (!model.ownView?.()) { controller.disable(); return; }
  controller.enable(model.get('roam') ?? roams, { api, component: model, inside, clip: clip && ((_e, x, y) => clip.contain(x, y)), trigger: model.get('roamTrigger') });
  const { mainType } = model, type = roamType(model), send = (extra: any) => api.dispatchAction({ type, animation: { duration: 0 }, ...(type === 'geoRoam' && { componentType: mainType }), [`${mainType}Id`]: model.id, ...extra });
  controller.off('pan').off('zoom')
    .on('pan', ({ dx, dy }: any) => send({ dx, dy }))
    .on('zoom', ({ scale, originX, originY }: any) => send({ zoom: scale, originX, originY }));
}
/** Moves the view of a model and tells the chart or component that shows it. */
export function roam(payload: any, model: any, ecModel: any, api: any, sharing: any[] = [model]) {
  const view = model.ownView?.();
  if (!view) return;
  view.move(payload, sharing);
  ecModel.setUpdatePayload({ ...payload, animation: { duration: 0 } });
  (model.mainType === 'series' ? api.getViewOfSeriesModel(model) : api.getViewOfComponentModel(model))?.roamed?.(payload, model, api);
}
export function registerRoam(subType: string) {
  const type = `${subType}Roam`;
  registerAction({ type, event: type, update: 'none' }, (payload: any, ecModel: any, api: any) => {
    ecModel.eachComponent(conditionFromPayload(payload, 'series', subType), (series: any) => { roam(payload, series, ecModel, api); });
  });
}
