// Free shapes, images and texts on top of the charts, placed by hand or by box layout.
import { extend, hasOwn, isArray, isFunction, isObject, merge } from '../util/util.ts';
import { mergeLayoutParam, positionElement } from '../util/layout.ts';
import { parsePercent } from '../util/number.ts';
import { registerComponentView, registerPreprocessor } from '../core/registry.ts';
import {
  applyOption, dismissElement, fromLegacyStyle, isLegacyStyle, keepLeaveTo, makeElement, moves, ownOf, runKeyframes, stopKeyframes,
} from '../core/element-option.ts';
import { updateProps } from '../core/motion.ts';
import { ecData } from '../core/states.ts';
import { ComponentView } from '../core/view.ts';
import { ComponentModel, registerModel } from '../model/component.ts';
import { idName, mapToExisting } from '../model/refer.ts';
import { Text } from '../render/text.ts';
import { itemTooltip } from './tooltip/config.ts';

const PLACES = ['left', 'right', 'top', 'bottom', 'width', 'height'];
const TRANSITIONS = ['transition', 'enterFrom', 'leaveTo'], TIMINGS = ['enterAnimation', 'updateAnimation', 'leaveAnimation'];
const isPlaced = (option: any, names: string[]) => names.some(name => option[name] != null && option[name] !== 'auto');

/** An option that leaves out how things move keeps what an earlier one said. */
function keepTransitions(target: any, source: any) {
  const copy = (to: any, from: any, names: string[]) => { for (const name of names) if (to[name] == null && from[name] != null) to[name] = from[name]; };
  copy(target, source, [...TRANSITIONS, ...TIMINGS]);
  for (const part of ['shape', 'style', 'extra']) if (source[part]) copy(target[part] || (target[part] = {}), source[part], TRANSITIONS);
}

class GraphicModel extends ComponentModel {
  static type = 'graphic';
  preventAutoZ = true;
  /** The options that came with the last `setOption`, for the view to apply. */
  private changes: any[];

  mergeOption(option: any, ecModel?: any) {
    const { elements } = this.option;
    this.option.elements = null;
    super.mergeOption(option, ecModel);
    this.option.elements = elements;
  }
  optionUpdated(option: any, isInit: boolean) {
    const own = this.option, fresh = (isInit ? own : option).elements, flat: any[] = [], list: any[] = isInit ? [] : own.elements || [];
    const flatten = (items: any[], parent: any) => {
      for (const item of items || []) {
        if (!item) continue;
        if (parent) item.parentOption = parent;
        flat.push(item);
        flatten(item.children, item);
        delete item.children;
      }
    };
    flatten(fresh, null);
    this.changes = [];
    mapToExisting(list, flat, 'normalMerge').forEach(({ existing, newOption: next, keyInfo }, i) => {
      if (!next) return;
      this.changes.push(next);
      next.id = keyInfo.id;
      if (!next.type && existing) next.type = existing.type;
      if (next.parentId == null) next.parentId = next.parentOption ? next.parentOption.id : existing?.parentId;
      delete next.parentOption;
      const action = next.$action || 'merge', copy = extend({}, next), old = list[i];
      if (action === 'replace' || (action === 'merge' && !old)) list[i] = copy;
      else if (action === 'merge') {
        merge(old, copy, true);
        mergeLayoutParam(old, copy, { ignoreSize: true });
        for (const name of PLACES) if (hasOwn(old, name)) next[name] = old[name];
        keepTransitions(next, old);
        next.clipPath = old.clipPath;
      } else if (action === 'remove' && old) list[i] = null;
      const kept = list[i];
      if (!kept) return;
      kept.hv = next.hv = [isPlaced(next, ['left', 'right']), isPlaced(next, ['top', 'bottom'])];
      if (kept.type === 'group') for (const name of ['width', 'height']) if (kept[name] == null) kept[name] = next[name] = 0;
    });
    own.elements = list.filter(item => { if (item) delete item.$action; return item != null; });
  }
  takeChanges() { const { changes } = this; this.changes = null; return changes; }
}

/** Without what is no property of the element itself. */
function cleaned(option: any) {
  const out = { ...option };
  for (const name of ['id', 'parentId', '$action', 'hv', 'bounding', 'textContent', 'clipPath', ...PLACES]) delete out[name];
  return out;
}

class GraphicView extends ComponentView {
  static type = 'graphic';
  private elements = new Map<string, any>();
  private last: any;

  render(model: any, _ecModel: any, api: any) {
    if (model !== this.last) this.clear();
    this.last = model;
    for (const option of model.takeChanges() || []) this.change(option, model);
    this.arrange(model, api);
  }

  private change(option: any, model: any) {
    const { elements } = this, id = idName(option.id, null), old = id == null ? null : elements.get(id), action = option.$action || 'merge';
    if (action === 'remove') { if (old) { keepLeaveTo(old, option); this.drop(old, option, model); } return; }
    const parentId = idName(option.parentId, null), parent = parentId == null ? this.group : elements.get(parentId);
    let { textConfig, textContent, style } = option;
    if (option.type === 'text' && style && option.hv?.[1]) {
      // The box layout decides where the text goes, so its own alignment must not get in the way.
      style = { ...style };
      for (const name of ['textVerticalAlign', 'textBaseline', 'verticalAlign', 'align']) style[name] = null;
    }
    if (style && isLegacyStyle(style, option.type, !!textContent, !!textConfig)) {
      const legacy = fromLegacyStyle(style, option.type, true);
      textConfig = textConfig || legacy.textConfig;
      textContent = textContent || legacy.textContent;
    }

    const fresh = action === 'replace' || !old;
    if (fresh && old) this.drop(old, option, model);
    let el = old;
    if (fresh) {
      if (!parent) return;
      parent.add(el = makeElement(option));
      elements.set(id, el);
    } else stopKeyframes(el);
    const own = ownOf(el);
    own.option = option;
    el.isNew = fresh;
    applyOption(el, { ...cleaned(option), style }, model, { fresh });
    this.attributes(el, option);

    if (textContent) {
      const text = fresh ? null : el.getTextContent();
      if (text) text.attr(textContent); else el.setTextContent(new Text(textContent));
    }
    const { clipPath } = option;
    if (clipPath) {
      let clip = fresh ? null : el.getClipPath();
      const freshClip = !clip || ownOf(clip).type !== clipPath.type;
      if (freshClip) el.setClipPath(clip = makeElement(clipPath)); else stopKeyframes(clip);
      applyOption(clip, clipPath, model, { fresh: freshClip });
      runKeyframes(clip, clipPath.keyframeAnimation, model);
    }
    if (textConfig) el.setTextConfig(textConfig);
    this.identify(el, option, model);
    runKeyframes(el, option.keyframeAnimation, model);
  }
  private attributes(el: any, option: any) {
    if (!el.isGroup) {
      if (hasOwn(option, 'cursor')) el.cursor = option.cursor ?? 'pointer';
      for (const name of ['zlevel', 'z', 'z2']) if (hasOwn(option, name)) el[name] = option[name] ?? 0;
    }
    for (const name of Object.keys(option)) if (name.startsWith('on')) el[name] = isFunction(option[name]) ? option[name] : null;
    if (hasOwn(option, 'draggable')) el.draggable = option.draggable;
    if (option.name != null) el.name = option.name;
    if (option.id != null) el.id = option.id;
  }
  private identify(el: any, option: any, model: any) {
    const data = ecData(el);
    if (!el.silent && !el.ignore && !data.eventData) data.eventData = { componentType: 'graphic', componentIndex: model.componentIndex, name: el.name };
    if (data.eventData) data.eventData.info = option.info;
    itemTooltip(el, model, el.name, option.tooltip);
  }

  private arrange(model: any, api: any) {
    const { elements, group } = this, options: any[] = model.option.elements, sizes = new Map<any, { width: number; height: number }>();
    sizes.set(group, { width: api.getWidth(), height: api.getHeight() });
    const elementOf = (option: any) => elements.get(idName(option.id, null));
    for (const option of options) {
      const el = elementOf(option);
      if (!el?.isGroup) continue;
      const outer = sizes.get(el.parent) || { width: 0, height: 0 };
      sizes.set(el, { width: parsePercent(option.width, outer.width) || 0, height: parsePercent(option.height, outer.height) || 0 });
    }
    // The size of a group depends on where its children are.
    for (let i = options.length - 1; i >= 0; i--) {
      const option = options[i], el = elementOf(option);
      if (!el) continue;
      const at: any = {}, { transition } = option;
      const placed = positionElement(el, option, sizes.get(el.parent) || { width: 0, height: 0 }, null, { hv: option.hv, boundingMode: option.bounding }, at);
      if (el.isNew || !placed) { el.attr(at); continue; }
      const later: any = {};
      for (const name of ['x', 'y']) if (moves(transition, name)) later[name] = at[name]; else el[name] = at[name];
      updateProps(el, later, model, 0);
    }
  }
  private drop(el: any, option: any, model: any) {
    if (el.isGroup) for (const child of el.children()) this.drop(child, option, model);
    for (const [id, other] of this.elements) if (other === el) this.elements.delete(id);
    dismissElement(el, option, model);
  }
  private clear() { for (const el of this.group.children()) this.drop(el, ownOf(el).option, this.last); this.elements.clear(); }
  remove() { this.clear(); }
  dispose() { this.clear(); }
}

registerModel(GraphicModel);
registerComponentView(GraphicView);
registerPreprocessor((option: any) => {
  const { graphic } = option;
  if (isArray(graphic)) option.graphic = graphic[0]?.elements ? [graphic[0]] : [{ elements: graphic }];
  else if (isObject(graphic) && !(graphic as any).elements) option.graphic = [{ elements: [graphic] }];
});
