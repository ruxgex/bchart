// The axes of parallel coordinates, on which ranges can be brushed, and spreading out some of them.
import { createOrUpdateThrottle, clearThrottle } from '../util/util.ts';
import { conditionFromPayload } from '../model/refer.ts';
import { registerAction, registerComponentView } from '../core/registry.ts';
import { ComponentView } from '../core/view.ts';
import { BoundingRect } from '../render/geom.ts';
import type { ParallelAxisModel, ParallelModel } from '../coord/parallel.ts';
import { AxisBuilder } from './axis/builder.ts';
import { BrushController, rectPanel } from './brush/controller.ts';
import { axisMotion } from './cartesian-axis.ts';

const PANEL = 'pl', CLICK = 5;

class ParallelAxisView extends ComponentView {
  static type = 'parallelAxis';
  private brush: BrushController;
  private model: ParallelAxisModel;
  init(_ecModel: any, api: any) { this.brush = new BrushController(api.getZr()).on('brush', (e: any) => { this.brushed(e, api); }) as BrushController; }

  render(model: ParallelAxisModel, _ecModel: any, api: any, payload: any) {
    // The area being brushed is already on screen.
    if (payload?.type === 'axisAreaSelect' && payload.from === this.uid) return;
    this.model = model;
    const { axis } = model;
    if (!axis || !model.get('show')) { this.brush.enable(null).setCovers([]); this.paint([], null); return; }
    const system = axis.coordinateSystem, { width, ...style } = model.getAreaSelectStyle(), layout = system.getAxisLayout(axis.dim);
    const { group } = new AxisBuilder(model, api, { ...layout, strokeContainThreshold: width }).build(), parts = group.children();
    group.removeAll();
    this.paint(parts, axisMotion(model));

    const [from, to] = axis.getExtent(), extra = Math.min(30, Math.abs(to - from) * 0.1), area = BoundingRect.create({ x: from, y: -width / 2, width: to - from, height: width });
    area.x -= extra;
    area.width += 2 * extra;
    this.brush.mount({ enableGlobalPan: true, rotation: layout.rotation, x: layout.position[0], y: layout.position[1] })
      .setPanels([rectPanel(PANEL, area, api, system.model, { across: 0 })])
      .enable({ brushType: 'lineX', brushStyle: style, removeOnClick: true })
      .setCovers(model.activeIntervals.map(range => ({ brushType: 'lineX' as const, panelId: PANEL, range: range.map(value => axis.dataToCoord(value, true)) })));
  }
  private brushed({ areas, isEnd, removeOnClick }: any, api: any) {
    const { model } = this, { axis } = model;
    if (!!model.option.realtime !== !!isEnd || removeOnClick) {
      api.dispatchAction({ type: 'axisAreaSelect', from: this.uid, parallelAxisId: model.id, intervals: areas.map(({ range }: any) => range.map((coord: number) => axis.coordToData(coord, true))) });
    }
  }
  remove() { this.brush.enable(null).setCovers([]); this.paint([], null); }
  dispose() { this.brush.dispose(); }
}
registerComponentView(ParallelAxisView);

class ParallelView extends ComponentView {
  static type = 'parallel';
  private model: ParallelModel;
  private pressed: number[] = null;
  private zr: any;
  private expand: any;
  init(_ecModel: any, api: any) {
    this.zr = api.getZr();
    this.expand = (options: any) => { if (options) api.dispatchAction({ type: 'parallelAxisExpand', parallelId: this.model.id, ...options }); };
    for (const name in this.handlers) this.zr.on(name, this.handlers[name]);
  }
  render(model: ParallelModel) {
    this.model = model;
    createOrUpdateThrottle(this, 'expand', model.get('axisExpandRate'), 'fixRate');
  }
  private reactsTo(trigger: string) { return this.model?.get('axisExpandable') && this.model.get('axisExpandTriggerOn') === trigger; }
  private handlers: Record<string, (e: any) => void> = {
    mousedown: e => { if (this.reactsTo('click')) this.pressed = [e.offsetX, e.offsetY]; },
    mouseup: e => {
      const { pressed } = this;
      this.pressed = null;
      if (!pressed || !this.reactsTo('click') || (pressed[0] - e.offsetX) ** 2 + (pressed[1] - e.offsetY) ** 2 > CLICK) return;
      const { behavior, axisExpandWindow } = (this.model.coordinateSystem as any).getSlidedAxisExpandWindow([e.offsetX, e.offsetY]);
      if (behavior !== 'none') { this.expand.clear?.(); this.expand({ axisExpandWindow }); }
    },
    mousemove: e => {
      if (this.pressed || !this.reactsTo('mousemove')) return;
      const { behavior, axisExpandWindow } = (this.model.coordinateSystem as any).getSlidedAxisExpandWindow([e.offsetX, e.offsetY]);
      if (behavior === 'jump') this.expand.debounceNextCall?.(this.model.get('axisExpandDebounce'));
      this.expand(behavior === 'none' ? null : { axisExpandWindow, animation: behavior === 'jump' ? null : { duration: 0 } });
    },
  };
  dispose() { clearThrottle(this, 'expand'); for (const name in this.handlers) this.zr.off(name, this.handlers[name]); }
}
registerComponentView(ParallelView);

registerAction({ type: 'axisAreaSelect', event: 'axisAreaSelected' }, (payload: any, ecModel: any) => {
  ecModel.eachComponent(conditionFromPayload(payload, 'parallelAxis'), (model: ParallelAxisModel) => { model.setActiveIntervals(payload.intervals); });
});
registerAction({ type: 'parallelAxisExpand' }, (payload: any, ecModel: any) => {
  ecModel.eachComponent(conditionFromPayload(payload, 'parallel'), (model: ParallelModel) => { model.setAxisExpand(payload); });
});
