// Zooming into a rectangle drawn with the pointer, and back.
import { clone } from '../../util/util.ts';
import { getAcceptableTickPrecision, round } from '../../util/number.ts';
import { COLORS } from '../../model/theme.ts';
import { registerInternalOptions } from '../../model/component.ts';
import { internalId, parseFinder } from '../../model/refer.ts';
import { moveRange } from '../data-zoom/model.ts';
import { BrushController } from '../brush/controller.ts';
import { BrushTargets } from '../brush/targets.ts';
import { registerFeature, ToolboxFeature } from './toolbox.ts';
import { count, pop, push } from './history.ts';

/** The axes the feature zooms: those it names, or all. */
function axisFinder(model: any) {
  const out: any = {};
  for (const axis of ['xAxis', 'yAxis']) {
    const index = model.get(axis + 'Index', true), id = model.get(axis + 'Id', true);
    out[axis + 'Index'] = index == null && id == null ? 'all' : index;
    out[axis + 'Id'] = id;
  }
  return out;
}

class ZoomFeature extends ToolboxFeature {
  static defaults = (text: (path: string) => any) => ({
    show: true, filterMode: 'filter', title: text('title'), brushStyle: { borderWidth: 0, color: COLORS.backgroundTint },
    icon: { zoom: 'M0,13.5h26.9 M13.5,26.9V0 M32.1,13.5H58V58H13.5 V32.1', back: 'M22,1.4L9.9,13.5l12.3,12.3 M10.3,13.5H54.9v44.6 H10.3v-26' },
  });
  private controller: BrushController;
  private active = false;

  render(model: any, ecModel: any, api: any, payload: any) {
    if (!this.controller) {
      this.controller = new BrushController(api.getZr()).mount();
      this.controller.on('brush', (e: any) => { if (e.isEnd && e.areas.length) this.zoom(e.areas); });
    }
    if (payload?.type === 'takeGlobalCursor') this.active = payload.key === 'dataZoomSelect' && payload.dataZoomSelectActive;
    model.setIconStatus('zoom', this.active ? 'emphasis' : 'normal');
    model.setIconStatus('back', count(ecModel) > 1 ? 'emphasis' : 'normal');
    const panels = new BrushTargets(axisFinder(model), ecModel, true).panels(api, ({ x, y }) => x && !y ? 'lineX' : y && !x ? 'lineY' : 'rect');
    this.controller.setPanels(panels).enable(this.active && panels.length ? { brushType: 'auto', brushStyle: model.getModel('brushStyle').getItemStyle() } : null);
  }
  dispose() { this.controller?.dispose(); }
  onclick(ecModel: any, api: any, type: string) {
    if (type === 'zoom') api.dispatchAction({ type: 'takeGlobalCursor', key: 'dataZoomSelect', dataZoomSelectActive: !this.active });
    else this.apply(pop(ecModel));
  }

  private zoom(areas: any[]) {
    const { ecModel, model } = this, ranges = new Map<string, any>();
    this.controller.setCovers([]);
    const add = (dim: string, system: any, range: number[]) => {
      const { scale, model: axisModel } = system.getAxis(dim), rect = system.master.getRect(), extent = scale.getExtent();
      let zoom: any;
      ecModel.eachComponent({ mainType: 'dataZoom', subType: 'select' }, (one: any) => { if (one.getAxisModel(dim, axisModel.componentIndex)) zoom = one; });
      if (!zoom) return;
      const { minValueSpan, maxValueSpan } = zoom.findRepresentativeAxisProxy(axisModel).getMinMaxSpan();
      if (minValueSpan != null || maxValueSpan != null) range = moveRange(0, range.slice(), extent, 0, minValueSpan, maxValueSpan);
      const precision = getAcceptableTickPrecision(extent, dim === 'x' ? rect.width : rect.height, 0.5);
      const [startValue, endValue] = isFinite(precision) ? range.map(value => round(value, precision)) : range;
      ranges.set(zoom.id, { dataZoomId: zoom.id, startValue, endValue });
    };
    new BrushTargets(axisFinder(model), ecModel, true).eachRange(areas, ecModel, ({ brushType }, range, system) => {
      if (brushType === 'rect') { add('x', system, range[0]); add('y', system, range[1]); }
      else add(brushType === 'lineX' ? 'x' : 'y', system, range);
    });
    push(ecModel, ranges);
    this.apply(ranges);
  }
  private apply(ranges: Map<string, any>) {
    const batch = clone(Array.from(ranges.values()));
    if (batch.length) this.api.dispatchAction({ type: 'dataZoom', from: this.uid, batch });
  }
}
registerFeature('dataZoom', ZoomFeature);

registerInternalOptions('dataZoom', (ecModel: any) => {
  const toolbox = ecModel.getComponent('toolbox', 0), path = ['feature', 'dataZoom'];
  if (!toolbox || toolbox.get(path) == null) return;
  const model = toolbox.getModel(path), found = parseFinder(ecModel, axisFinder(model));
  return ['xAxis', 'yAxis'].flatMap(axis => (found[axis + 'Models'] || []).map((one: any) => ({
    type: 'select', $fromToolbox: true, filterMode: model.get('filterMode', true) || 'filter', id: internalId(`toolbox-dataZoom_${axis}${one.componentIndex}`),
    [axis + 'Index']: one.componentIndex,
  })));
});
