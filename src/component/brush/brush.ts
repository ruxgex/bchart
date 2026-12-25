// The brush component: selections that restyle the items inside and outside of them.
import { clone, createOrUpdateThrottle, hasOwn, isArray, toArray } from '../../util/util.ts';
import { insidePolygon, segmentsCross } from '../../render/geom.ts';
import { Model } from '../../model/model.ts';
import { ComponentModel, registerModel } from '../../model/component.ts';
import { PRIORITY, registerAction, registerComponentView, registerPreprocessor, registerVisual } from '../../core/registry.ts';
import { ComponentView } from '../../core/view.ts';
import { createMappings, encodeItems, replaceVisuals } from '../../visual/mapping.ts';
import { registerFeature, ToolboxFeature } from '../toolbox/toolbox.ts';
import { BrushController } from './controller.ts';
import { BrushTargets } from './targets.ts';

const STATES = ['inBrush', 'outOfBrush'] as const;

class BrushModel extends ComponentModel {
  static type = 'brush';
  static dependencies = ['geo', 'grid', 'xAxis', 'yAxis', 'parallel', 'series'];
  areas: any[] = [];
  brushType: any;
  brushOption: any = {};
  targets: BrushTargets;

  optionUpdated(newOption: any, isInit?: boolean) {
    const option: any = this.option;
    if (!isInit) replaceVisuals(option, newOption, STATES);
    const inside = option.inBrush ||= {};
    option.outOfBrush ||= { color: option.defaultOutOfBrushColor };
    if (!hasOwn(inside, 'liftZ')) inside.liftZ = 5;
  }
  setAreas(areas: any[]) { if (areas) this.areas = areas.map(area => this.complete(area)); }
  setBrushOption(option: any) {
    this.brushOption = this.complete(option);
    this.brushType = this.brushOption.brushType;
  }
  private complete(given: any): any {
    const { brushType, brushMode, transformable, brushStyle, removeOnClick, z } = this.option as any;
    const { brushStyle: style, ...rest } = given || {};
    return { brushType, brushMode, transformable, removeOnClick, z, ...rest, brushStyle: { ...(new Model(brushStyle) as any).getItemStyle(), ...style } };
  }
}

class BrushView extends ComponentView {
  static type = 'brush';
  private model: BrushModel;
  private controller: BrushController;
  init(_ecModel: any, api: any) {
    this.controller = new BrushController(api.getZr()).mount();
    this.controller.on('brush', ({ areas, isEnd, removeOnClick }: any) => {
      const { id } = this.model, payload = { brushId: id, $from: id };
      areas = this.model.targets.complete(areas, this.model.ecModel);
      if (!isEnd || removeOnClick) api.dispatchAction({ type: 'brush', areas: clone(areas), ...payload });
      if (isEnd) api.dispatchAction({ type: 'brushEnd', areas: clone(areas), ...payload });
    });
  }
  render(model: any, _ecModel: any, api: any, payload: any) {
    this.model = model;
    if (payload && payload.$from === model.id) return;
    this.controller.setPanels(model.targets.panels(api)).enable(model.brushOption).setCovers(model.areas.slice());
  }
  updateView(model: any, ecModel: any, api: any, payload: any) { this.render(model, ecModel, api, payload); }
  updateTransform(model: any, ecModel: any, api: any, payload: any) {
    layoutAreas(ecModel);
    this.render(model, ecModel, api, payload);
  }
  updateVisual(model: any, ecModel: any, api: any, payload: any) { this.updateTransform(model, ecModel, api, payload); }
  dispose() { this.controller.dispose(); }
}

function layoutAreas(ecModel: any) {
  ecModel.eachComponent('brush', (model: BrushModel) => {
    model.targets = new BrushTargets(model.option, ecModel);
    model.targets.place(model.areas, ecModel);
  });
}

// ---- which items are selected

/** What a series can ask about one of its items. */
interface Selectors { point(at: ArrayLike<number>): boolean; rect(rect: { x: number; y: number; width: number; height: number }): boolean }
function selectorsOf({ brushType, range }: any): Selectors {
  const within = (value: number, [lo, hi]: number[]) => lo <= value && value <= hi;
  const touches = (a: number[], b: number[]) => a[0] <= b[1] && b[0] <= a[1];
  const sidesOf = (rect: any) => [[rect.x, rect.x + rect.width], [rect.y, rect.y + rect.height]].map(side => side[0] > side[1] ? side.reverse() : side);
  if (brushType === 'lineX' || brushType === 'lineY') {
    const k = brushType === 'lineX' ? 0 : 1;
    return { point: at => !!at && within(at[k], range), rect: rect => !!rect && touches(sidesOf(rect)[k], range) };
  }
  if (brushType === 'rect') {
    return {
      point: at => !!at && within(at[0], range[0]) && within(at[1], range[1]),
      rect: rect => !!rect && sidesOf(rect).every((side, k) => touches(side, range[k])),
    };
  }
  return {
    point: at => !!at && insidePolygon(range, at[0], at[1]),
    rect(rect) {
      if (!rect || range.length <= 1) return false;
      const [[x, x2], [y, y2]] = sidesOf(rect), corners = [[x, y], [x2, y], [x2, y2], [x, y2]];
      if (corners.some(([px, py]) => insidePolygon(range, px, py)) || (within(range[0][0], [x, x2]) && within(range[0][1], [y, y2]))) return true;
      return corners.some((a, i) => {
        const b = corners[(i + 1) % 4];
        return range.some((p: number[], j: number) => { const q = range[j ? j - 1 : range.length - 1]; return segmentsCross(a[0], a[1], b[0], b[1], p[0], p[1], q[0], q[1]); });
      });
    },
  };
}

registerVisual(PRIORITY.VISUAL.BRUSH, (ecModel: any, api: any, payload: any) => {
  const brushes: BrushModel[] = [], batch: any[] = [];
  ecModel.eachComponent('brush', (model: BrushModel) => brushes.push(model));
  if (!brushes.length) return;
  if (payload?.type === 'takeGlobalCursor') for (const model of brushes) model.setBrushOption(payload.key === 'brush' ? payload.brushOption : { brushType: false });
  layoutAreas(ecModel);

  brushes.forEach((model, brushIndex) => {
    const { option, targets } = model as any, { brushLink, seriesIndex: only } = option, linked = (index: number) => brushLink === 'all' || (isArray(brushLink) && brushLink.includes(index));
    const areas = model.areas.map(area => ({ area, selectors: selectorsOf(area) }));
    const mappings = createMappings(option, STATES, mapping => { mapping.mappingMethod = 'fixed'; });
    const inLink = new Set<number>(), tests = new Map<any, (i: number) => boolean>(), selected: any[] = [];
    let brushed = false;

    ecModel.eachSeries((series: any) => {
      const index = series.componentIndex, data = series.getData();
      if (series.subType === 'parallel') {
        const system = series.coordinateSystem;
        brushed ||= system.hasAxisBrushed();
        if (linked(index)) system.eachActiveState(data, (state: string, i: number) => { if (state === 'active') inLink.add(i); });
        return;
      }
      if (!series.brushSelector || !(only == null || only === 'all' || toArray(only).includes(index))) return;
      const own = areas.filter(({ area }) => targets.controls(area, series, ecModel));
      if (!own.length) return;
      brushed = true;
      const test = (i: number) => own.some(({ area, selectors }) => series.brushSelector(i, data, selectors, area));
      tests.set(series, test);
      if (linked(index)) for (let i = 0; i < data.count(); i++) if (test(i)) inLink.add(i);
    });
    ecModel.eachSeries((series: any) => {
      const index = series.componentIndex, data = series.getData(), dataIndex: number[] = [], link = linked(index), test = tests.get(series);
      selected.push({ seriesId: series.id, seriesIndex: index, seriesName: series.name, dataIndex });
      if (link ? !brushed : !test) return;
      encodeItems(data, mappings, i => {
        if (!(link ? inLink.has(i) : test(i))) return 'outOfBrush';
        dataIndex.push(data.getRawIndex(i));
        return 'inBrush';
      });
    });
    batch.push({ brushId: model.id, brushIndex, brushName: model.name, areas: clone(model.areas), selected });
  });
  if (!payload) return;
  const { throttleType, throttleDelay } = brushes[0].option as any;
  announcerOf(api).run(throttleDelay, throttleType, batch);
});

/** Tells listeners what is selected, but not while such an event is under way. */
class Announcer {
  private busy = false;
  constructor(private api: any) {}
  run(delay: number, type: any, batch: any[]) {
    if (this.busy) return;
    createOrUpdateThrottle(this, 'announce', delay, type);
    this.announce(batch);
  }
  announce(batch: any[]) {
    if (this.api.isDisposed()) return;
    this.busy = true;
    this.api.dispatchAction({ type: 'brushSelect', batch });
    this.busy = false;
  }
}
const announcers = new WeakMap<any, Announcer>();
function announcerOf(api: any): Announcer {
  if (!announcers.has(api)) announcers.set(api, new Announcer(api));
  return announcers.get(api);
}

registerModel(BrushModel);
registerComponentView(BrushView);
registerAction({ type: 'brush', event: 'brush', update: 'updateVisual' }, (payload: any, ecModel: any) => {
  ecModel.eachComponent({ mainType: 'brush', query: payload }, (model: BrushModel) => model.setAreas(payload.areas));
});
registerAction({ type: 'brushSelect', event: 'brushSelected', update: 'none' }, () => {});
registerAction({ type: 'brushEnd', event: 'brushEnd', update: 'none' }, () => {});

// ---- the buttons in the toolbox

registerPreprocessor((option: any, isNew?: boolean) => {
  const brushes = toArray(option?.brush).filter(Boolean);
  if (!brushes.length) return;
  let toolbox = isArray(option.toolbox) ? option.toolbox[0] : option.toolbox;
  if (!toolbox) option.toolbox = [toolbox = { feature: {} }];
  const feature = (toolbox.feature ||= {}).brush ||= {}, wanted = brushes.flatMap(brush => isArray(brush.toolbox) ? brush.toolbox : []);
  feature.type = Array.from(new Set([...(feature.type || []), ...wanted]));
  if (isNew && !feature.type.length) feature.type.push('rect', 'polygon', 'keep', 'clear');
});

class BrushFeature extends ToolboxFeature {
  static defaults = (text: (path: string) => any) => ({
    show: true, type: ['rect', 'polygon', 'lineX', 'lineY', 'keep', 'clear'], title: text('title'),
    icon: {
      rect: 'M7.3,34.7 M0.4,10V-0.2h9.8 M89.6,10V-0.2h-9.8 M0.4,60v10.2h9.8 M89.6,60v10.2h-9.8 M12.3,22.4V10.5h13.1 M33.6,10.5h7.8 M49.1,10.5h7.8 M77.5,22.4V10.5h-13 M12.3,31.1v8.2 M77.7,31.1v8.2 M12.3,47.6v11.9h13.1 M33.6,59.5h7.6 M49.1,59.5 h7.7 M77.5,47.6v11.9h-13',
      polygon: 'M55.2,34.9c1.7,0,3.1,1.4,3.1,3.1s-1.4,3.1-3.1,3.1 s-3.1-1.4-3.1-3.1S53.5,34.9,55.2,34.9z M50.4,51c1.7,0,3.1,1.4,3.1,3.1c0,1.7-1.4,3.1-3.1,3.1c-1.7,0-3.1-1.4-3.1-3.1 C47.3,52.4,48.7,51,50.4,51z M55.6,37.1l1.5-7.8 M60.1,13.5l1.6-8.7l-7.8,4 M59,19l-1,5.3 M24,16.1l6.4,4.9l6.4-3.3 M48.5,11.6 l-5.9,3.1 M19.1,12.8L9.7,5.1l1.1,7.7 M13.4,29.8l1,7.3l6.6,1.6 M11.6,18.4l1,6.1 M32.8,41.9 M26.6,40.4 M27.3,40.2l6.1,1.6 M49.9,52.1l-5.6-7.6l-4.9-1.2',
      lineX: 'M15.2,30 M19.7,15.6V1.9H29 M34.8,1.9H40.4 M55.3,15.6V1.9H45.9 M19.7,44.4V58.1H29 M34.8,58.1H40.4 M55.3,44.4 V58.1H45.9 M12.5,20.3l-9.4,9.6l9.6,9.8 M3.1,29.9h16.5 M62.5,20.3l9.4,9.6L62.3,39.7 M71.9,29.9H55.4',
      lineY: 'M38.8,7.7 M52.7,12h13.2v9 M65.9,26.6V32 M52.7,46.3h13.2v-9 M24.9,12H11.8v9 M11.8,26.6V32 M24.9,46.3H11.8v-9 M48.2,5.1l-9.3-9l-9.4,9.2 M38.9-3.9V12 M48.2,53.3l-9.3,9l-9.4-9.2 M38.9,62.3V46.4',
      keep: 'M4,10.5V1h10.3 M20.7,1h6.1 M33,1h6.1 M55.4,10.5V1H45.2 M4,17.3v6.6 M55.6,17.3v6.6 M4,30.5V40h10.3 M20.7,40 h6.1 M33,40h6.1 M55.4,30.5V40H45.2 M21,18.9h62.9v48.6H21V18.9z',
      clear: 'M22,14.7l30.9,31 M52.9,14.7L22,45.7 M4.7,16.8V4.2h13.1 M26,4.2h7.8 M41.6,4.2h7.8 M70.3,16.8V4.2H57.2 M4.7,25.9v8.6 M70.3,25.9v8.6 M4.7,43.2v12.6h13.1 M26,55.8h7.8 M41.6,55.8h7.8 M70.3,43.2v12.6H57.2',
    },
  });
  private type: any;
  private mode: string;
  getIcons() {
    const icons = this.model.get('icon', true), out: Record<string, string> = {};
    for (const type of this.model.get('type', true) || []) if (hasOwn(icons, type)) out[type] = icons[type];
    return out;
  }
  render(model: any, ecModel: any) {
    let brushed = false;
    this.type = this.mode = undefined;
    ecModel.eachComponent('brush', (brush: BrushModel) => {
      this.type = brush.brushType;
      this.mode = brush.brushOption.brushMode || 'single';
      brushed ||= brush.areas.length > 0;
    });
    for (const type of model.get('type', true) || []) {
      model.setIconStatus(type, (type === 'keep' ? this.mode === 'multiple' : type === 'clear' ? brushed : type === this.type) ? 'emphasis' : 'normal');
    }
  }
  updateView(model: any, ecModel: any) { this.render(model, ecModel); }
  onclick(_ecModel: any, api: any, type: string) {
    if (type === 'clear') {
      api.dispatchAction({ type: 'axisAreaSelect', intervals: [] });
      api.dispatchAction({ type: 'brush', command: 'clear', areas: [] });
      return;
    }
    const keep = type === 'keep', { type: current, mode } = this;
    api.dispatchAction({
      type: 'takeGlobalCursor', key: 'brush',
      brushOption: { brushType: keep ? current : current === type ? false : type, brushMode: keep ? (mode === 'multiple' ? 'single' : 'multiple') : mode },
    });
  }
}
registerFeature('brush', BrushFeature);
