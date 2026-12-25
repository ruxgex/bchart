// Legends, plain and in pages, and the actions that switch their entries.
import { hasOwn, isArray, isFunction, isString } from '../util/util.ts';
import { parse, stringify } from '../util/color.ts';
import { box, getLayoutParams, getLayoutRect, layoutReference, mergeLayoutParam } from '../util/layout.ts';
import { Model } from '../model/model.ts';
import { ComponentModel, defaultsOf, registerModel, registerSubTypeDefaulter } from '../model/component.ts';
import { isNameSpecified } from '../model/refer.ts';
import { registerAction, registerComponentView } from '../core/registry.ts';
import { ComponentView } from '../core/view.ts';
import { ecData, enableHover } from '../core/states.ts';
import { animationConfig } from '../core/motion.ts';
import { Group } from '../render/element.ts';
import { createIcon, Rect } from '../render/shapes.ts';
import { Text } from '../render/text.ts';
import { createSymbol } from '../render/symbol.ts';
import { decalPattern } from '../visual/decal.ts';
import { setLabel, textStyle } from '../label/style.ts';
import { background } from './background.ts';
import { itemTooltip } from './tooltip/config.ts';

const BREAKS = new Set(['', '\n']);

class LegendModel extends ComponentModel {
  static type = 'legend.plain';
  static dependencies = ['series'];
  static layoutMode: any = { type: 'box', ignoreSize: true };
  private entries: any[] = [];
  /** Series and item names that exist; anything else counts as switched off. */
  private known = new Set<string>();

  init(option: any, _parent: any, ecModel: any) {
    this.mergeDefaultAndTheme(option, ecModel);
    option.selected = option.selected || {};
    this.completeSelector();
  }
  mergeOption(option: any, ecModel: any) {
    super.mergeOption(option, ecModel);
    this.completeSelector();
  }
  /** `selector: true` stands for both buttons, and a string for a button with its usual title. */
  private completeSelector() {
    const option: any = this.option;
    if (option.selector === true) option.selector = ['all', 'inverse'];
    if (!isArray(option.selector)) return;
    option.selector = option.selector.map((item: any) => {
      const type = isString(item) ? item : item.type;
      return { type, title: this.ecModel.getLocaleModel().get(['legend', 'selector', type]), ...(isString(item) ? null : item) };
    });
  }
  optionUpdated() {
    const { ecModel } = this, known = this.known = new Set<string>(), found: string[] = [];
    ecModel.eachRawSeries((series: any) => {
      known.add(series.name);
      const provider = series.legendVisualProvider, names: string[] = provider?.getAllNames() || [];
      if (provider && !ecModel.isSeriesFiltered(series)) names.forEach(name => known.add(name));
      if (names.length) found.push(...names);
      else if (isNameSpecified(series)) found.push(series.name);
    });
    const seen = new Set<string>();
    this.entries = [];
    for (let item of this.get('data') || found) {
      if (isString(item) || typeof item === 'number') item = { name: '' + item };
      if (item.name == null) continue;
      if (!isString(item.name)) item = { ...item, name: '' + item.name };
      if (seen.has(item.name)) continue;
      // Every line break counts.
      if (!BREAKS.has(item.name)) seen.add(item.name);
      this.entries.push(new Model(item, this, ecModel));
    }
    if (this.entries[0] && this.get('selectedMode') === 'single') {
      const names = this.entries.map(entry => entry.get('name'));
      this.select(names.find(name => this.isSelected(name)) ?? names[0]);
    }
  }
  getData() { return this.entries; }
  select(name: string) {
    const { selected } = this.option as any;
    if (this.get('selectedMode') === 'single') for (const entry of this.entries) selected[entry.get('name')] = false;
    selected[name] = true;
  }
  unSelect(name: string) { if (this.get('selectedMode') !== 'single') (this.option as any).selected[name] = false; }
  toggleSelected(name: string) {
    const { selected } = this.option as any;
    if (!hasOwn(selected, name)) selected[name] = true;
    this[selected[name] ? 'unSelect' : 'select'](name);
  }
  allSelect() { for (const entry of this.entries) (this.option as any).selected[entry.get('name', true)] = true; }
  inverseSelect() {
    const { selected } = this.option as any;
    for (const entry of this.entries) {
      const name = entry.get('name', true);
      selected[name] = hasOwn(selected, name) ? !selected[name] : false;
    }
  }
  isSelected(name: string) {
    const { selected } = this.option as any;
    return !(hasOwn(selected, name) && !selected[name]) && this.known.has(name);
  }
  getOrient() { return this.get('orient') === 'vertical' ? { index: 1, name: 'vertical' } : { index: 0, name: 'horizontal' }; }
}

const WH = ['width', 'height'] as const, XY = ['x', 'y'] as const;

class LegendView extends ComponentView {
  static type = 'legend.plain';
  /** Paged legends stay on one line. */
  protected wraps = true;
  protected content: any;
  protected first = true;

  render(model: any, ecModel: any, api: any) {
    if (!model.get('show', true)) { this.paint([], null); return; }
    const orient = model.get('orient'), selector = model.get('selector', true);
    let align = model.get('align'), at = model.get('selectorPosition', true);
    if (!align || align === 'auto') align = model.get('left') === 'right' && orient === 'vertical' ? 'right' : 'left';
    if (!at || at === 'auto') at = orient === 'horizontal' ? 'end' : 'start';

    const content = this.fill(model, ecModel, api, align);
    content.key = 'content';
    const buttons = selector && this.buttons(selector, model, api);
    const container = layoutReference(model, api).rect, position = model.getBoxLayoutParams(), padding = model.get('padding');
    const room = getLayoutRect(position, container, padding), parts = this.place(model, content, buttons, room, at, api);
    const { rect } = parts;
    const target = getLayoutRect({ ...position, width: rect.width, height: rect.height }, container, padding);
    this.group.setPosition([target.x - rect.x, target.y - rect.y]);
    const config = !this.first && parts.moves ? animationConfig('update', model) : null;
    this.paint([...parts.children, background(rect, model)], config && {
      enter: () => null, leave: () => null, update: el => el.key === 'content' ? config : null,
    });
    this.content = content;
    this.first = false;
  }
  remove() { super.remove(null, null); this.first = true; }

  private fill(model: any, ecModel: any, api: any, align: string): any {
    const content = new Group(), drawn = new Set<string>(), silenced: string[] = [];
    ecModel.eachRawSeries((series: any) => { if (!series.get('legendHoverLink')) silenced.push(series.id); });
    const add = (series: any, entry: any, index: number, name: string, ofItem: boolean, line: any, style: any, icon: string) => {
      const item = this.item(series, name, index, entry, model, align, line, style, icon, api);
      const query = { seriesName: ofItem ? null : name, name: ofItem ? name : null, excludeSeriesId: silenced };
      const send = (type: string) => api.dispatchAction({ type, ...query });
      item.on('click', () => {
        send('downplay');
        api.dispatchAction({ type: 'legendToggleSelect', name });
        send('highlight');
      });
      item.on('mouseover', () => send('highlight'));
      item.on('mouseout', () => send('downplay'));
      item.eachChild((child: any) => {
        const data = ecData(child);
        if (ecModel.ssr) Object.assign(data, { seriesIndex: series.seriesIndex, dataIndex: index, ssrType: 'legend' });
        if (model.get('triggerEvent')) {
          data.eventData = { componentType: 'legend', componentIndex: model.componentIndex, dataIndex: index, value: name, seriesIndex: series.seriesIndex };
        }
      });
      content.add(item);
      drawn.add(name);
    };
    model.getData().forEach((entry: any, index: number) => {
      const name = entry.get('name');
      if (this.wraps && BREAKS.has(name)) {
        const gap = new Group();
        gap.newline = true;
        content.add(gap);
        return;
      }
      if (drawn.has(name)) return;
      const series = ecModel.getSeriesByName(name)[0];
      if (series) {
        const data = series.getData();
        add(series, entry, index, name, false, data.getVisual('legendLineStyle') || {}, data.getVisual('style'), data.getVisual('legendIcon'));
        return;
      }
      ecModel.eachRawSeries((other: any) => {
        const provider = other.legendVisualProvider;
        if (drawn.has(name) || !provider?.containName(name)) return;
        const at = provider.indexOfName(name), visual = (key: string) => provider.getItemVisual(at, key), style = visual('style'), color = parse(style.fill);
        // Fully transparent items would be impossible to find in the legend.
        if (color && color[3] === 0) color[3] = 0.2;
        add(other, entry, index, name, true, {}, color?.[3] === 0.2 ? { ...style, fill: stringify(color, 'rgba') } : style, visual('legendIcon'));
      });
    });
    return content;
  }

  private item(series: any, name: string, index: number, entry: any, model: any, align: string, lineVisual: any, visual: any, icon: string, api: any): any {
    const itemWidth = model.get('itemWidth'), itemHeight = model.get('itemHeight'), selected = model.isSelected(name);
    const turn = entry.get('symbolRotate'), symbolKeepAspect = entry.get('symbolKeepAspect'), own = entry.get('icon');
    icon = own || icon || 'roundRect';
    const style = entryStyle(icon, entry, lineVisual, visual, series.visualDrawType, selected, api), group = new Group();
    const usual = !own || own === 'inherit';
    const params = { itemWidth, itemHeight, icon, iconRotate: turn, itemStyle: style.item, lineStyle: style.line, symbolKeepAspect };
    if (isFunction(series.getLegendIcon) && usual) group.add(series.getLegendIcon(params));
    else {
      const data = series.getData();
      group.add(plainIcon({ ...params, iconRotate: own === 'inherit' && data.getVisual('symbol') ? turn === 'inherit' ? data.getVisual('symbolRotate') : turn : 0 }));
    }
    const formatter = model.get('formatter'), textModel = entry.getModel('textStyle');
    const text = isString(formatter) && formatter ? formatter.replace('{name}', name ?? '') : isFunction(formatter) ? formatter(name) : name;
    const color = selected ? textModel.getTextColor() : entry.get('inactiveColor');
    group.add(new Text({
      style: textStyle(textModel, { inheritColor: color }, { text, x: align === 'left' ? itemWidth + 5 : -5, y: itemHeight / 2, fill: color, align, verticalAlign: 'middle' }),
    }));
    const hit = new Rect({ shape: group.getBoundingRect().plain(), style: { fill: 'transparent' } });
    const tooltip = entry.getModel('tooltip');
    if (tooltip.get('show')) itemTooltip(hit, model, name, tooltip.option);
    group.add(hit);
    group.eachChild((child: any) => { child.silent = true; });
    hit.silent = !model.get('selectedMode');
    enableHover(group);
    group.key = `${index}_${name}`;
    (group as any).entryIndex = index;
    return group;
  }

  private buttons(selector: any[], model: any, api: any): any {
    const group = new Group();
    for (const { type, title } of selector) {
      const el = new Text({ style: { x: 0, y: 0, align: 'center', verticalAlign: 'middle' } });
      el.on('click', () => api.dispatchAction({ type: type === 'all' ? 'legendAllSelect' : 'legendInverseSelect', legendId: model.id }));
      setLabel(el, { normal: model.getModel('selectorLabel'), emphasis: model.getModel(['emphasis', 'selectorLabel']) }, { defaultText: title });
      enableHover(el);
      group.add(el);
    }
    return group;
  }

  /** Puts entries and buttons next to each other; returns the area they take. */
  protected place(model: any, content: any, buttons: any, room: any, at: string, _api: any): { rect: any; children: any[]; moves?: boolean } {
    box(model.get('orient'), content, model.get('itemGap'), room.width, room.height);
    const size = content.getBoundingRect(), position = [-size.x, -size.y];
    if (!buttons) {
      content.setPosition(position);
      const all = new Group();
      all.add(content);
      return { rect: all.getBoundingRect().plain(), children: [content] };
    }
    const main = model.getOrient().index, wh = WH[main], hw = WH[1 - main], yx = XY[1 - main], gap = model.get('selectorButtonGap', true);
    box('horizontal', buttons, model.get('selectorItemGap', true));
    const own = buttons.getBoundingRect(), place = [-own.x, -own.y];
    if (at === 'end') place[main] += size[wh] + gap; else position[main] += own[wh] + gap;
    place[1 - main] += size[hw] / 2 - own[hw] / 2;
    buttons.setPosition(place);
    content.setPosition(position);
    const rect: any = { x: 0, y: 0 };
    rect[wh] = size[wh] + gap + own[wh];
    rect[hw] = Math.max(size[hw], own[hw]);
    rect[yx] = Math.min(0, own[yx] + place[1 - main]);
    return { rect, children: [content, buttons] };
  }
}

function entryStyle(icon: string, entry: any, lineVisual: any, visual: any, drawType: string, selected: boolean, api: any) {
  const inherit = (style: any, from: any) => {
    if (style.lineWidth === 'auto') style.lineWidth = from.lineWidth > 0 ? 2 : 0;
    for (const key of Object.keys(style)) if (style[key] === 'inherit') style[key] = from[key];
  };
  const itemModel = entry.getModel('itemStyle'), item = itemModel.getItemStyle(), border = icon.startsWith('empty') ? 'fill' : 'stroke';
  const decal = itemModel.getShallow('decal');
  item.decal = !decal || decal === 'inherit' ? visual.decal : decalPattern(decal, api);
  if (item.fill === 'inherit') item.fill = visual[drawType];
  if (item.stroke === 'inherit') item.stroke = visual[border];
  if (item.opacity === 'inherit') item.opacity = (drawType === 'fill' ? visual : lineVisual).opacity;
  inherit(item, visual);
  const lineModel = entry.getModel('lineStyle'), line = lineModel.getLineStyle();
  inherit(line, lineVisual);
  if (item.fill === 'auto') item.fill = visual.fill;
  if (item.stroke === 'auto') item.stroke = visual.fill;
  if (line.stroke === 'auto') line.stroke = visual.fill;
  if (!selected) {
    if (entry.get('inactiveBorderWidth') === 'auto') item.lineWidth = visual.lineWidth > 0 && item[border] ? 2 : 0;
    item.fill = entry.get('inactiveColor');
    item.stroke = entry.get('inactiveBorderColor');
    line.stroke = lineModel.get('inactiveColor');
    line.lineWidth = lineModel.get('inactiveWidth');
  }
  return { item, line };
}
function plainIcon({ icon, itemWidth, itemHeight, itemStyle, symbolKeepAspect, iconRotate }: any): any {
  const el = createSymbol(icon, 0, 0, itemWidth, itemHeight, itemStyle.fill, symbolKeepAspect);
  el.setStyle(itemStyle);
  el.rotation = (iconRotate || 0) * Math.PI / 180;
  el.setOrigin([itemWidth / 2, itemHeight / 2]);
  if (icon.includes('empty')) el.setStyle({ stroke: el.style.fill, fill: '#fff', lineWidth: 2 });
  return el;
}

// ---- in pages

class ScrollLegendModel extends LegendModel {
  static type = 'legend.scroll';
  static defaultOption = { ...defaultsOf('legend.plain'), ...defaultsOf('legend.scroll') };
  init(option: any, parent: any, ecModel: any) {
    const given = getLayoutParams(option);
    super.init(option, parent, ecModel);
    mergeLayoutParam(option, given, { type: 'box', ignoreSize: true });
  }
  setScrollDataIndex(index: number) { (this.option as any).scrollDataIndex = index; }
}

interface Span { from: number; to: number; index: number }

class ScrollLegendView extends LegendView {
  static type = 'legend.scroll';
  protected wraps = false;

  protected place(model: any, content: any, buttons: any, room: any, at: string, api: any) {
    const main = model.getOrient().index, wh = WH[main], hw = WH[1 - main], xy = XY[main], yx = XY[1 - main], size = { width: room.width, height: room.height };
    const gap = model.get('selectorButtonGap', true);
    let own: any, place: number[];
    if (buttons) {
      box('horizontal', buttons, model.get('selectorItemGap', true));
      own = buttons.getBoundingRect();
      place = [-own.x, -own.y];
      size[wh] = size[wh] - own[wh] - gap;
    }
    const { rect, children, paged } = this.pages(model, content, size, main, api);
    if (buttons) {
      const offset = own[wh] + gap;
      if (at === 'end') place[main] += rect[wh] + gap;
      else { place[main] -= offset; rect[xy] -= offset; }
      rect[wh] += offset;
      place[1 - main] += rect[yx] + rect[hw] / 2 - own[hw] / 2;
      rect[hw] = Math.max(rect[hw], own[hw]);
      rect[yx] = Math.min(rect[yx], own[yx] + place[1 - main]);
      buttons.setPosition(place);
      children.push(buttons);
    }
    return { rect, children, moves: paged };
  }

  private pages(model: any, content: any, size: any, main: number, api: any) {
    const wh = WH[main], hw = WH[1 - main], yx = XY[1 - main], orient = model.getOrient().name;
    box(model.get('orient'), content, model.get('itemGap'), main ? size.width : null, main ? null : size.height);
    const icon = model.get('pageIconSize', true), [w, h] = isArray(icon) ? icon : [icon, icon], pageText = model.getModel('pageTextStyle');
    const control = new Group();
    const [back, forward] = [0, 1].map(i => createIcon(model.get('pageIcons', true)[orient][i], {}, { x: -w / 2, y: -h / 2, width: w, height: h }));
    const text = new Text({ style: { text: 'xx/xx', fill: pageText.getTextColor(), font: pageText.getFont(), verticalAlign: 'middle', align: 'center' }, silent: true });
    control.add(back); control.add(text); control.add(forward);
    box('horizontal', control, model.get('pageButtonItemGap', true));

    const all = content.getBoundingRect(), knob = control.getBoundingRect(), paged = all[wh] > size[wh];
    const position = [-all.x, -all.y], windowAt = [0, 0], controlAt = [-knob.x, -knob.y], gap = model.get('pageButtonGap', true) ?? model.get('itemGap', true);
    if (paged) {
      if (model.get('pageButtonPosition', true) === 'end') controlAt[main] += size[wh] - knob[wh];
      else windowAt[main] += knob[wh] + gap;
    }
    controlAt[1 - main] += all[hw] / 2 - knob[hw] / 2;
    control.setPosition(controlAt);
    const rect: any = { x: 0, y: 0 };
    rect[wh] = paged ? size[wh] : all[wh];
    rect[hw] = Math.max(all[hw], knob[hw]);
    rect[yx] = Math.min(0, knob[yx] + controlAt[1 - main]);

    const windowGroup = new Group();
    windowGroup.key = 'window';
    windowGroup.setPosition(windowAt);
    let visible = size[wh];
    if (paged) {
      const shape: any = { x: 0, y: 0 };
      visible = shape[wh] = Math.max(size[wh] - knob[wh] - gap, 0);
      shape[hw] = rect[hw];
      windowGroup.setClipPath(new Rect({ shape }));
    }
    const page = this.locate(model, content, visible, main, paged);
    if (page.start != null) position[main] = page.start;
    content.setPosition(position);
    windowGroup.add(content);
    if (!paged) return { rect, children: [windowGroup], paged };

    const go = (el: any, to: number) => {
      el.setStyle('fill', model.get(to != null ? 'pageIconColor' : 'pageIconInactiveColor', true));
      el.cursor = to != null ? 'pointer' : 'default';
      el.on('click', () => { if (to != null) api.dispatchAction({ type: 'legendScroll', scrollDataIndex: to, legendId: model.id }); });
    };
    go(back, page.previous);
    go(forward, page.next);
    const formatter = model.get('pageFormatter'), current = page.index == null ? 0 : page.index + 1, total = page.count;
    if (formatter) text.setStyle('text', isString(formatter) ? formatter.replace('{current}', `${current}`).replace('{total}', `${total}`) : formatter({ current, total }));
    return { rect, children: [windowGroup, control], paged };
  }

  /** Splits the entries into pages, starting from the one scrolled to. */
  private locate(model: any, content: any, visible: number, main: number, paged: boolean) {
    const wh = WH[main], xy = XY[main];
    const spans: Span[] = content.children().map((el: any) => {
      const rect = el.getBoundingRect(), from = rect[xy] + el[xy];
      return { from, to: from + rect[wh], index: el.entryIndex };
    });
    const wanted = model.get('scrollDataIndex', true);
    let target = paged ? spans.findIndex(span => span.index === wanted) : 0;
    if (target < 0) target = 0;
    const first = spans[target], count = spans.length ? 1 : 0;
    const out: { start?: number; count: number; index: number; previous?: number; next?: number } = { count, index: count - 1 };
    if (!first) return out;
    out.start = -first.from;
    const within = (span: Span, from: number) => span.to >= from && span.from <= from + visible;
    for (let i = target + 1, start = first, end = first; i <= spans.length; i++) {
      const span = spans[i];
      if ((!span && end.to > start.from + visible) || (span && !within(span, start.from))) {
        start = end.index > start.index ? end : span;
        if (start) {
          out.next ??= start.index;
          out.count++;
        }
      }
      end = span;
    }
    for (let i = target - 1, start = first, end = first; i >= -1; i--) {
      const span = spans[i];
      if ((!span || !within(end, span.from)) && start.index < end.index) {
        end = start;
        out.previous ??= start.index;
        out.count++;
        out.index++;
      }
      start = span;
    }
    return out;
  }
}

registerModel(LegendModel);
registerModel(ScrollLegendModel);
registerSubTypeDefaulter('legend', () => 'plain');
registerComponentView(LegendView);
registerComponentView(ScrollLegendView);

// ---- actions

function selection(legend: any, out: Record<string, boolean> = {}) {
  for (const entry of legend.getData()) {
    const name = entry.get('name');
    if (BREAKS.has(name)) continue;
    out[name] = (out[name] ?? true) && legend.isSelected(name);
  }
  return out;
}
const act = (method: string, all: boolean) => (payload: any, ecModel: any) => {
  const changed: Record<string, boolean> = {}, legendIndex: number[] = [], selected: Record<string, boolean> = {};
  ecModel.eachComponent({ mainType: 'legend', query: payload }, (legend: any) => {
    legend[method](payload.name);
    selection(legend, changed);
    legendIndex.push(legend.componentIndex);
  });
  // Legends that show the same entry stay in step.
  ecModel.eachComponent('legend', (legend: any) => {
    for (const name of Object.keys(changed)) legend[changed[name] ? 'select' : 'unSelect'](name);
    selection(legend, selected);
  });
  return all ? { selected, legendIndex } : { name: payload.name, selected };
};
registerAction('legendToggleSelect', 'legendselectchanged', act('toggleSelected', false));
registerAction('legendAllSelect', 'legendselectall', act('allSelect', true));
registerAction('legendInverseSelect', 'legendinverseselect', act('inverseSelect', true));
registerAction('legendSelect', 'legendselected', act('select', false));
registerAction('legendUnSelect', 'legendunselected', act('unSelect', false));
registerAction('legendScroll', 'legendscroll', ({ scrollDataIndex, ...payload }: any, ecModel: any) => {
  if (scrollDataIndex != null) ecModel.eachComponent({ mainType: 'legend', subType: 'scroll', query: payload }, (legend: any) => legend.setScrollDataIndex(scrollDataIndex));
});
