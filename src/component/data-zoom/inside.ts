// Zooming by wheel, pinch and drag inside the coordinate system itself.
import { createOrUpdateThrottle } from '../../util/util.ts';
import { registerModel } from '../../model/component.ts';
import { PRIORITY, registerComponentView, registerProcessor } from '../../core/registry.ts';
import { ComponentView } from '../../core/view.ts';
import { RoamController } from '../roam.ts';
import { DataZoomModel, moveRange } from './model.ts';

class InsideZoomModel extends DataZoomModel {
  static type = 'dataZoom.inside';
  /** The range as moved by the pointer, ahead of the next update. */
  range: number[];
}
class InsideZoomView extends ComponentView {
  static type = 'dataZoom.inside';
}

/** How a movement on screen relates to an axis: its size along the axis, and where the axis starts. */
function along(system: any, axisModel: any, from: number[], to: number[]) {
  const { axis } = axisModel;
  let k: number, start: number, length: number;
  if (axisModel.mainType === 'radiusAxis' || axisModel.mainType === 'angleAxis') {
    k = axisModel.mainType === 'radiusAxis' ? 0 : 1;
    const [a, b] = (k ? system.getAngleAxis() : system.getRadiusAxis()).getExtent();
    from = from ? system.pointToCoord(from) : [0, 0];
    to = system.pointToCoord(to);
    start = a;
    length = b - a;
  } else {
    const rect = system.getRect();
    k = axis.dim === 'x' || axis.orient === 'horizontal' ? 0 : 1;
    start = k ? rect.y : rect.x;
    length = k ? rect.height : rect.width;
    from = from || [0, 0];
  }
  return { delta: to[k] - from[k], length, start, sign: (k ? 1 : -1) * (axis.inverse ? -1 : 1) };
}

type Handler = (range: number[], system: any, axisModel: any, zoom: InsideZoomModel, e: any) => void;
const HANDLERS: Record<string, Handler> = {
  zoom(range, system, axisModel, zoom, e) {
    const { delta, length, start, sign } = along(system, axisModel, null, [e.originX, e.originY]);
    const at = (sign > 0 ? start + length - delta : delta - start) / length * (range[1] - range[0]) + range[0], scale = Math.max(1 / e.scale, 0);
    range[0] = (range[0] - at) * scale + at;
    range[1] = (range[1] - at) * scale + at;
    const { minSpan, maxSpan } = zoom.findRepresentativeAxisProxy().getMinMaxSpan();
    moveRange(0, range, [0, 100], 0, minSpan, maxSpan);
  },
  pan(range, system, axisModel, _zoom, e) {
    const { delta, length, sign } = along(system, axisModel, [e.oldX, e.oldY], [e.newX, e.newY]);
    moveRange(sign * (range[1] - range[0]) * delta / length, range, [0, 100], 'all');
  },
  scrollMove(range, system, axisModel, _zoom, e) {
    const { sign } = along(system, axisModel, [0, 0], [e.scrollDelta, e.scrollDelta]);
    moveRange(sign * (range[1] - range[0]) * e.scrollDelta, range, [0, 100], 'all');
  },
};

interface Record_ { controller: RoamController; zooms: { zoom: InsideZoomModel; axisModels: any[] }[]; dispatch(batch: any[]): void }
/** One controller per coordinate system, shared by all zooms of its axes. */
const records = new WeakMap<any, Map<any, Record_>>();

function createRecord(api: any, model: any): Record_ {
  const controller = new RoamController(api.getZr());
  const record: Record_ = {
    controller, zooms: [],
    dispatch(batch) { if (!api.isDisposed()) api.dispatchAction({ type: 'dataZoom', animation: { easing: 'cubicOut', duration: 100 }, batch }); },
  };
  for (const name of Object.keys(HANDLERS)) {
    controller.on(name, (e: any) => {
      const batch: any[] = [];
      for (const { zoom, axisModels } of record.zooms) {
        if (!axisModels.length || zoom.get('disabled', true) || !e.allowed(zoom.option) || !zoom.range) continue;
        const range = zoom.range.slice();
        HANDLERS[name](range, model.coordinateSystem, axisModels[0], zoom, e);
        const moved = range[0] !== zoom.range[0] || range[1] !== zoom.range[1];
        zoom.range = range;
        if (moved) batch.push({ dataZoomId: zoom.id, start: range[0], end: range[1] });
      }
      if (batch.length) record.dispatch(batch);
    });
  }
  return record;
}

// Before anything is rendered: tooltips and axis pointers that hear about the wheel later find everything in its new place.
registerProcessor(PRIORITY.PROCESSOR.FILTER + 1, (ecModel: any, api: any) => {
  let known = records.get(api);
  if (!known) records.set(api, known = new Map());
  for (const record of known.values()) record.zooms = [];
  ecModel.eachComponent({ mainType: 'dataZoom', subType: 'inside' }, (zoom: InsideZoomModel) => {
    zoom.range = zoom.getPercentRange();
    for (const { model, axisModels } of zoom.systems()) {
      if (!known.has(model)) known.set(model, createRecord(api, model));
      known.get(model).zooms.push({ zoom, axisModels });
    }
  });
  known.forEach((record, model) => {
    const { controller, zooms } = record, options = zooms.map(({ zoom }) => zoom);
    if (!options.length) {
      controller.dispose();
      known.delete(model);
      return;
    }
    const active = options.filter(zoom => !zoom.get('disabled', true)), last = (key: string) => options.reduce((value: any, zoom) => zoom.get(key, true) ?? value, undefined);
    controller.enable(!active.length ? false : active.every(zoom => zoom.get('zoomLock', true)) ? 'move' : true, {
      api, component: model, moveOnMouseWheel: true,
      preventDefaultMouseMove: options.every(zoom => zoom.get('preventDefaultMouseMove', true)),
      inside: (_e, x, y) => model.coordinateSystem.containPoint([x, y]),
      cursorGrab: last('cursorGrab'), cursorGrabbing: last('cursorGrabbing'),
    });
    createOrUpdateThrottle(record, 'dispatch', options[0].get('throttle', true), 'fixRate');
  });
});
registerModel(InsideZoomModel);
registerComponentView(InsideZoomView);
