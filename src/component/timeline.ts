// A timeline: steps through a list of options, by hand or by itself.
import { env } from '../util/env.ts';
import { isArray, isObject, type Dict } from '../util/util.ts';
import { asc, parsePercent } from '../util/number.ts';
import { getLayoutRect, layoutReference } from '../util/layout.ts';
import { ComponentModel, registerModel, registerSubTypeDefaulter } from '../model/component.ts';
import { SeriesModel } from '../model/series.ts';
import { idName } from '../model/refer.ts';
import { itemValue } from '../data/source.ts';
import { SeriesData } from '../data/series-data.ts';
import { Axis, createScale } from '../coord/axis.ts';
import { registerAction, registerComponentView, registerPreprocessor } from '../core/registry.ts';
import { ComponentView } from '../core/view.ts';
import { ecData, enableHover } from '../core/states.ts';
import { Group } from '../render/element.ts';
import { matrix, vector } from '../render/geom.ts';
import { createIcon, Line } from '../render/shapes.ts';
import { createSymbol, symbolOffsetOf, symbolSizeOf } from '../render/symbol.ts';
import { Text } from '../render/text.ts';
import { textStyle } from '../label/style.ts';
import { nameValue } from './tooltip-markup.ts';

export class TimelineModel extends ComponentModel {
  static type = 'timeline.slider';
  static layoutMode = 'box';
  private data: SeriesData;
  private names: string[];
  /** Set by the view, which knows how steps are labelled. */
  stepLabel: (i: number) => string;

  optionUpdated() {
    const { axisType } = this.option, items: any[] = this.option.data || [], named = axisType === 'category';
    this.names = named ? items.map(item => idName(itemValue(item), '')) : [];
    this.data = new SeriesData([{ name: 'value', type: named ? 'ordinal' : axisType === 'time' ? 'time' : 'number' }], this);
    this.data.initData(named ? items.map((item, i) => isObject(item) && !isArray(item) ? { ...item, value: i } : i) : items, this.names);
  }
  setCurrentIndex(index: number = this.option.currentIndex) {
    const count = this.data.count();
    this.option.currentIndex = this.option.loop ? (index % count + count) % count || 0 : Math.max(Math.min(index, count - 1), 0);
  }
  getCurrentIndex(): number { return this.option.currentIndex; }
  isIndexMax() { return this.getCurrentIndex() >= this.data.count() - 1; }
  setPlayState(on: boolean) { this.option.autoPlay = !!on; }
  getPlayState() { return !!this.option.autoPlay; }
  getData() { return this.data; }
  getCategories(): string[] { return this.get('axisType') === 'category' ? this.names.slice() : undefined; }
  formatTooltip(i: number) { return nameValue({ noName: true, value: this.stepLabel?.(i) }); }
}
for (const name of ['getRawValue', 'getDataParams', 'getFormattedLabel'] as const) (TimelineModel.prototype as any)[name] = SeriesModel.prototype[name];

class TimelineAxis extends Axis {
  getLabelModel() { return this.model.getModel('label'); }
  isHorizontal() { return this.model.get('orient') === 'horizontal'; }
}
function createAxis(model: TimelineModel, extent: number[]): TimelineAxis {
  const data = model.getData(), given = model.get('axisType'), type = given === 'category' || given === 'time' ? given : 'value';
  const scale: any = createScale(model, type), [lo, hi] = data.getDataExtent('value');
  // The steps are the ticks.
  scale.getTicks = () => data.mapArray('value', (value: number) => ({ value }));
  scale.setExtent(lo, hi);
  scale.calcNice?.({ fixed: [true, true] });
  const axis = new TimelineAxis('value', scale, extent);
  axis.type = type;
  axis.model = model;
  return axis;
}

class TimelineView extends ComponentView {
  static type = 'timeline.slider';
  private timer: any;
  private model: TimelineModel;
  private api: any;
  private axis: TimelineAxis;
  private line: any;
  private pointer: any;
  private progress: any;

  render(model: TimelineModel, _ecModel: any, api: any) {
    this.model = model;
    this.api = api;
    if (model.get('show', true)) this.draw(); else this.paint([], null);
    this.play();
  }

  private draw() {
    const { model, api } = this, upright = model.get('orient') === 'vertical', rect = getLayoutRect(model.getBoxLayoutParams(), layoutReference(model, api).rect, model.get('padding'));
    // Labels go to one side of the line, `below` when that is the bottom or right one, or a given distance away.
    const position = model.get(['label', 'position']), distance = typeof position === 'number' ? position : null;
    const below = distance != null ? distance >= 0
      : position == null || position === 'auto' ? upright ? rect.x + rect.width / 2 < api.getWidth() / 2 : rect.y + rect.height / 2 >= api.getHeight() / 2
        : position === (upright ? 'right' : 'bottom');
    const turn = upright ? Math.PI / 2 : 0, line: any = new Group(), labels: any = new Group();
    line.key = 'line';
    labels.key = 'labels';

    const extent = this.buttons(line, upright ? rect.height : rect.width, turn), axis = this.axis = createAxis(model, extent), held = this.pointer?.dragging ? this.pointer.x : null;
    this.steps(line);
    this.marks(line, held);
    this.labels(labels, { rotation: (model.get(['label', 'rotate']) || 0) * Math.PI / 180 - turn, align: upright ? below ? 'left' : 'right' : 'center', verticalAlign: upright ? 'middle' : below ? 'top' : 'bottom' });

    // An upright timeline is laid out lying down and then turned around its first corner.
    const left = rect.x, top = upright ? rect.y + rect.height : rect.y, bottom = top + (upright ? rect.width : rect.height), box = line.getBoundingRect(), text = labels.getBoundingRect();
    line.y = below ? top - box.y : bottom - box.y - box.height;
    labels.y = distance != null ? line.y + distance : below ? bottom - text.y - text.height : top - text.y;
    for (const group of [line, labels]) {
      group.x = left;
      group.rotation = turn;
      group.originY = top - group.y;
    }
    this.line = line;

    const checkpoint = model.getModel('checkpointStyle'), moves = held == null && checkpoint.get('animation', true);
    const config = moves ? { duration: checkpoint.get('animationDuration', true), easing: checkpoint.get('animationEasing', true) } : null;
    this.paint([line, labels], { enter: () => null, leave: () => null, update: el => el === this.pointer || el === this.progress ? config : null });
    const current = model.getCurrentIndex();
    line.eachChild((el: any) => { if (el.step != null) el.toggleState('progress', el.step < current); });
    labels.eachChild((el: any) => el.toggleState('progress', el.step <= current));
    model.stepLabel = i => axis.scale.getLabel({ value: model.getData().get('value', i) });
  }

  /** Adds the buttons and returns the stretch between them, which is left to the steps. */
  private buttons(group: any, length: number, turn: number): number[] {
    const { model } = this, controls = model.getModel('controlStyle'), shown = controls.get('show', true), size = shown ? controls.get('itemSize') : 0, room = shown ? size + controls.get('itemGap') : 0;
    const has = (name: string) => shown && controls.get(`show${name}Btn`, true), inverse = model.get('inverse'), playing = model.getPlayState();
    const look = controls.getItemStyle(), hover = model.getModel(['emphasis', 'controlStyle']).getItemStyle();
    let from = 0, to = length;
    const button = (key: string, name: string, atEnd: boolean, onclick: () => void) => {
      const x = atEnd ? to - size : from, px = parsePercent(controls.get(`${name}BtnSize`) ?? size, size);
      if (atEnd) to -= room; else from += room;
      const el = createIcon(controls.get(`${name}Icon`), { x, y: 0, originX: size / 2, originY: 0, rotation: key === 'play' ? -turn : 0 }, { x: 0, y: -px / 2, width: px, height: px });
      if (!el) return;
      el.key = `button_${name}`;
      el.setStyle(look);
      el.ensureState('emphasis').style = hover;
      enableHover(el);
      el.on('click', onclick);
      group.add(el);
    };
    if (has('Play')) button('play', playing ? 'stop' : 'play', !/^(left|bottom)$/.test(controls.get('position', true)), () => {
      this.stop();
      this.api.dispatchAction({ type: 'timelinePlayChange', playState: !playing, from: this.uid });
    });
    if (has('Prev')) button('prev', 'prev', false, () => this.change(model.getCurrentIndex() + (inverse ? 1 : -1)));
    if (has('Next')) button('next', 'next', true, () => this.change(model.getCurrentIndex() + (inverse ? -1 : 1)));
    return inverse ? [to, from] : [from, to];
  }

  private symbol(model: any, look: any, x: number): any {
    const el = createSymbol(model.get('symbol'), -1, -1, 2, 2, look.get('color')), size = symbolSizeOf(model.get('symbolSize')), offset = symbolOffsetOf(model.get('symbolOffset'), size);
    el.setStyle({ strokeNoScale: true, ...look.getItemStyle(['color']) });
    Object.assign(el, {
      x: x + (offset ? offset[0] : 0), y: offset ? offset[1] : 0, scaleX: size[0] / 2, scaleY: size[1] / 2,
      rotation: (model.get('symbolRotate') || 0) * Math.PI / 180 || 0, rectHover: true, z2: 100,
    });
    // The width of a border that does not scale is only right in bounding boxes once the scale is known.
    el.updateTransform();
    return el;
  }
  private steps(group: any) {
    const { model, axis } = this, data = model.getData();
    data.each('value', (value: number, i: number) => {
      const item = data.getItemModel(i), el = this.symbol(item, item.getModel('itemStyle'), axis.dataToCoord(value));
      el.key = `step_${i}`;
      el.step = i;
      el.ensureState('emphasis').style = item.getModel(['emphasis', 'itemStyle']).getItemStyle();
      el.ensureState('progress').style = item.getModel(['progress', 'itemStyle']).getItemStyle();
      enableHover(el);
      if (item.get('tooltip')) Object.assign(ecData(el), { dataIndex: i, dataModel: model });
      el.on('click', () => this.change(i));
      group.add(el);
    });
  }
  private labels(group: any, look: { rotation: number; align: string; verticalAlign: string }) {
    const { model, axis } = this, data = model.getData(), named = axis.type === 'category', common = axis.getLabelModel();
    if (!common.get('show')) return;
    axis.getViewLabels().forEach((label, k) => {
      if (label.tick.offInterval) return;
      const i = named ? label.tick.value : k, item = data.getItemModel(i);
      const el: any = new Text({
        x: axis.dataToCoord(label.tick.value), y: 0, rotation: look.rotation, silent: false,
        style: textStyle(item.getModel('label'), {}, {
          text: label.formattedLabel, align: common.get('align') || look.align, verticalAlign: common.get('verticalAlign') || common.get('baseline') || look.verticalAlign,
        }),
      });
      el.key = `label_${i}`;
      el.step = i;
      el.ensureState('emphasis').style = textStyle(item.getModel(['emphasis', 'label']));
      // ECharts only restyles the labels of past steps on category axes; on others just what was asked for applies.
      el.ensureState('progress').style = textStyle(item.getModel(['progress', 'label']), {}, null, !named);
      enableHover(el);
      el.on('click', () => this.change(i));
      group.add(el);
    });
  }
  /** The line, how far along it the current step is, and the mark at that step, which can be dragged. */
  private marks(group: any, held: number) {
    const { model, axis } = this, data = model.getData(), current = model.getCurrentIndex(), [x1, x2] = axis.getExtent();
    const checkpoint = data.getItemModel(current).getModel('checkpointStyle'), at = held ?? axis.dataToCoord(data.get('value', current)), known = isFinite(at);
    this.progress = null;
    if (model.get(['lineStyle', 'show'])) {
      const style = { lineCap: 'round', ...model.getModel('lineStyle').getLineStyle() }, line: any = new Line({ shape: { x1, y1: 0, x2, y2: 0 }, style, silent: true, z2: 1 });
      const progress: any = this.progress = new Line({ shape: { x1, y1: 0, x2: known ? at : x1, y2: 0 }, silent: true, z2: 1 });
      progress.setStyle({ ...model.getModel(['progress', 'lineStyle']).getLineStyle(), lineCap: 'round', lineWidth: line.style.lineWidth });
      line.key = 'base';
      progress.key = 'progress';
      progress.takeOver = (old: any, config: any) => { if (config) progress.animateFrom({ shape: { x2: old.shape.x2 } }, config); };
      group.add(line);
      group.add(progress);
    }
    this.pointer = null;
    if (!known) return;
    const el = this.pointer = this.symbol(checkpoint, checkpoint, held ?? at);
    if (held != null) el.x = held;
    el.key = 'pointer';
    el.draggable = true;
    el.drift = (_dx: number, _dy: number, e: any) => { this.stop(); this.drag(e, false); };
    el.on('dragend', (e: any) => this.drag(e, true));
    el.takeOver = (old: any, config: any) => { if (config) el.animateFrom({ x: old.x }, config); };
    group.add(el);
  }

  private drag({ offsetX, offsetY }: any, done: boolean) {
    const { axis, model, pointer, progress } = this, [lo, hi] = asc(axis.getExtent()), data = model.getData();
    const [along] = vector.applyTransform([], [offsetX, offsetY], matrix.invert([], this.line.getLocalTransform())), x = Math.max(lo, Math.min(hi, along));
    pointer.x = x;
    pointer.markRedraw();
    if (progress) {
      progress.shape.x2 = x;
      progress.dirtyShape();
    }
    let nearest = 0, least = Infinity;
    data.each('value', (value: number, i: number) => {
      const distance = Math.abs(axis.dataToCoord(value) - x);
      if (distance < least) { least = distance; nearest = i; }
    });
    if (done || (nearest !== model.getCurrentIndex() && model.get('realtime'))) this.change(nearest);
  }
  private change(index: number) { this.api.dispatchAction({ type: 'timelineChange', currentIndex: index, from: this.uid }); }

  private play() {
    this.stop();
    if (this.model.getPlayState() && !env.node && !(this.model.ecModel as any).ssr) this.timer = setTimeout(() => this.change(this.model.getCurrentIndex() + (this.model.get('rewind', true) ? -1 : 1)), this.model.get('playInterval'));
  }
  private stop() {
    clearTimeout(this.timer);
    this.timer = null;
  }
  remove() { this.stop(); this.paint([], null); }
  dispose() { this.stop(); }
}

registerModel(TimelineModel);
registerSubTypeDefaulter('timeline', () => 'slider');
registerComponentView(TimelineView);

registerAction({ type: 'timelineChange', event: 'timelineChanged', update: 'prepareAndUpdate' }, (payload: any, ecModel: any, api: any) => {
  const model = ecModel.getComponent('timeline') as TimelineModel;
  if (!model) return undefined;
  if (payload.currentIndex != null) {
    model.setCurrentIndex(payload.currentIndex);
    if (!model.get('loop', true) && model.isIndexMax() && model.getPlayState()) {
      model.setPlayState(false);
      api.dispatchAction({ type: 'timelinePlayChange', playState: false, from: payload.from });
    }
  }
  ecModel.resetOption('timeline', { replaceMerge: model.get('replaceMerge', true) });
  return { ...payload, currentIndex: model.option.currentIndex };
});
registerAction({ type: 'timelinePlayChange', event: 'timelinePlayChanged', update: 'update' }, (payload: any, ecModel: any) => {
  if (payload.playState != null) (ecModel.getComponent('timeline') as TimelineModel)?.setPlayState(payload.playState);
});

// ECharts 2 used `type` for the kind of axis, `controlPosition` for where the buttons go and `name` for the value of a step.
registerPreprocessor((option: any) => {
  for (const timeline of isArray(option?.timeline) ? option.timeline : [option?.timeline]) {
    if (!isObject(timeline)) continue;
    const old = ({ number: 'value', time: 'time' } as Dict)[(timeline as any).type];
    if (old) {
      (timeline as any).axisType = old;
      delete (timeline as any).type;
    }
    if ('controlPosition' in timeline) {
      const controls = (timeline as any).controlStyle ||= {};
      if (!('position' in controls)) controls.position = (timeline as any).controlPosition;
      if (controls.position === 'none' && !('show' in controls)) {
        controls.show = false;
        delete controls.position;
      }
      delete (timeline as any).controlPosition;
    }
    for (const item of (timeline as any).data || []) if (isObject(item) && !isArray(item) && !('value' in item) && 'name' in item) (item as any).value = (item as any).name;
  }
});
