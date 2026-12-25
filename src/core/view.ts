// Base classes of the views that draw components and series.
import { Group } from '../render/element.ts';
import { reconcile, type Motion } from '../render/reconcile.ts';
import { getUID } from '../model/component.ts';
import { highlightItems } from './states.ts';
import { motionOf } from './motion.ts';

/** Lets ECharts 4 style `View.extend({ type, render })` make a subclass. */
function extendView(this: any, proto: any): any {
  const Base = this;
  class View extends Base {}
  Object.assign(View.prototype, proto);
  (View as any).type = proto.type;
  (View as any).superClass = Base;
  (View as any).superCall = (context: any, method: string, ...args: any[]) => Base.prototype[method].apply(context, args);
  (View as any).superApply = (context: any, method: string, args: any[]) => Base.prototype[method].apply(context, args);
  (View as any).extend = extendView;
  return View;
}

class View {
  declare type: string;
  static type: string;
  group = new Group();
  uid = getUID('view');
  __alive = false;
  __model: any;
  __id: string;
  /** True for views that put a fresh element tree in place on every render. */
  protected rebuilt = false;

  init(_ecModel: any, _api: any) {}
  render(_model: any, _ecModel: any, _api: any, _payload: any) {}
  remove(_ecModel: any, _api: any) { this.group.removeAll(); }
  dispose(_ecModel: any, _api: any) {}
  updateTransform?(model: any, ecModel: any, api: any, payload: any): void | { update: true };
  eachRendered(visit: (el: any) => any) { this.group.traverse(visit); }
  /** Replaces what is drawn, animating from the previous elements with the same keys. */
  paint(children: any[], motion?: Motion | null) {
    this.rebuilt = true;
    reconcile(this.group, children.filter(Boolean), motion === undefined ? motionOf(this.__model) : motion || undefined);
  }
  get isRebuilt() { return this.rebuilt; }
}

export class ComponentView extends View {
  static extend: any = extendView;
  static registerClass: (View: any) => any;
  focusBlurEnabled = false;
  updateView(_model: any, _ecModel: any, _api: any, _payload: any) {}
  updateLayout(_model: any, _ecModel: any, _api: any, _payload: any) {}
  updateVisual(_model: any, _ecModel: any, _api: any, _payload: any) {}
  toggleBlurSeries(_series: any[], _blur: boolean, _ecModel: any) {}
  findHighDownDispatchers?(name: string): any[];
  filterForExposedEvent?(type: string, query: any, target: any, event: any): boolean;
}

export class ChartView extends View {
  static extend: any = extendView;
  static registerClass: (View: any) => any;
  ignoreLabelLineUpdate = false;
  highlight(series: any, _ecModel: any, _api: any, payload: any) { highlightItems(series, payload, true); }
  downplay(series: any, _ecModel: any, _api: any, payload: any) { highlightItems(series, payload, false); }
  updateView(series: any, ecModel: any, api: any, payload: any) { this.render(series, ecModel, api, payload); }
  updateVisual(series: any, ecModel: any, api: any, payload: any) { this.render(series, ecModel, api, payload); }
  containPoint?(point: number[], series: any): boolean;
  filterForExposedEvent?(type: string, query: any, target: any, event: any): boolean;
}
