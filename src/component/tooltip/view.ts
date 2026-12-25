// Decides what the tooltip says, when it shows, and where.
import { clearThrottle, clone, createOrUpdateThrottle, isArray, isFunction, isObject, isString } from '../../util/util.ts';
import { parsePercent } from '../../util/number.ts';
import { convertToColorString, encodeHTML, formatTpl } from '../../util/format.ts';
import { format as formatTime } from '../../util/time.ts';
import { getLayoutRect } from '../../util/layout.ts';
import { BoundingRect } from '../../render/geom.ts';
import { Model } from '../../model/model.ts';
import { ComponentModel, registerModel } from '../../model/component.ts';
import { queryReferring, splitFinder } from '../../model/refer.ts';
import { ComponentView } from '../../core/view.ts';
import { registerAction, registerComponentView } from '../../core/registry.ts';
import { axisRawValue } from '../../coord/axis.ts';
import { listenToPointer, stopListening } from '../axis-pointer/listener.ts';
import { itemPoint } from '../axis-pointer/trigger.ts';
import { pointerInfo, valueLabel } from '../axis-pointer/info.ts';
import { buildTooltipMarkup, MarkupStyles, normalizeTooltipResult, section } from '../tooltip-markup.ts';
import { HTMLTooltip } from './html.ts';
import { RichTooltip } from './rich.ts';
import { confines } from './shared.ts';

export interface TooltipContent {
  el: any;
  update(model: any): void;
  show(model: any, borderColor: any): void;
  setContent(content: any, styles: any, model: any, borderColor?: any, position?: any): void;
  setEnterable(enterable: boolean): void;
  getSize(): number[];
  moveTo(x: number, y: number): void;
  hideLater(delay?: number): void;
  isShow(): boolean;
  dispose(): void;
}

class TooltipModel extends ComponentModel {
  static type = 'tooltip';
  static dependencies = ['axisPointer'];
}
registerModel(TooltipModel);

/** Tooltip options from the most specific source to the global ones. */
function cascade(sources: any[], base: any, fallback?: any) {
  const { ecModel } = base;
  let model = fallback ? new Model(base.option, new Model(fallback, ecModel, ecModel), ecModel) : base;
  for (const source of sources.slice().reverse()) {
    let option = source instanceof Model ? source.get('tooltip', true) : source;
    if (isString(option)) option = { formatter: option };
    if (option) model = new Model(option, model, ecModel);
  }
  return model;
}

interface Request {
  offsetX: number; offsetY: number; target?: any; dataByCoordSys?: any[]; tooltipOption?: any; position?: any;
  /** Where to put it when the options do not say. */
  positionDefault?: any;
}
type Dispatch = (payload: any) => void;

class TooltipView extends ComponentView {
  static type = 'tooltip';
  private html: boolean;
  private model: any;
  private ecModel: any;
  private api: any;
  private content: TooltipContent;
  private keepTimer: any;
  private showTimer: any;
  /** Where it was last shown, to show it again after an update. */
  private last: { x: number; y: number; dataByCoordSys: any[]; params: any[] } = null;
  /** Identifies the content being waited for, when a formatter delivers it later. */
  private ticket = '';

  init(ecModel: any, api: any) {
    if (api.isSSR() || !api.getDom()) return;
    const model = ecModel.getComponent('tooltip'), mode = model.get('renderMode');
    this.html = mode === 'auto' ? typeof document !== 'undefined' : mode !== 'richText';
    this.content = this.html ? new HTMLTooltip(api, model.get('appendToBody', true) ? 'body' : model.get('appendTo', true)) : new RichTooltip(api);
  }
  render(model: any, ecModel: any, api: any) {
    Object.assign(this, { model, ecModel, api });
    if (!this.content) return;
    this.content.update(model);
    this.content.setEnterable(model.get('enterable'));
    listenToPointer('itemTooltip', api, (trigger, e, dispatch) => {
      const triggerOn = this.model.get('triggerOn');
      if (triggerOn === 'none') return;
      if (triggerOn.indexOf(trigger) >= 0) this.tryShow(e, dispatch);
      else if (trigger === 'leave') this.hide(dispatch);
    });
    this.keepShowing();
    if (this.html && model.get('transitionDuration')) createOrUpdateThrottle(this, 'updatePosition', 50, 'fixRate');
    else clearThrottle(this, 'updatePosition');
  }
  /** Data may have changed under a mouse that did not move. */
  private keepShowing() {
    const { model, last } = this, triggerOn = model.get('triggerOn');
    if (last && model.get('trigger') !== 'axis') last.dataByCoordSys = last.params = null;
    if (!last || triggerOn === 'none' || triggerOn === 'click') return;
    // The same items can have moved to other rows.
    for (const { dataByAxis } of last.dataByCoordSys || []) {
      for (const { seriesDataIndices } of dataByAxis) {
        for (const item of seriesDataIndices) item.dataIndexInside = this.ecModel.getSeriesByIndex(item.seriesIndex)?.getData().indexOfRawIndex(item.dataIndex) ?? -1;
      }
    }
    clearTimeout(this.keepTimer);
    this.keepTimer = setTimeout(() => {
      if (!this.api.isDisposed() && this.last) this.manuallyShowTip(this.model, this.ecModel, this.api, { x: this.last.x, y: this.last.y, dataByCoordSys: this.last.dataByCoordSys });
    });
  }

  // ---- the showTip and hideTip actions

  manuallyShowTip(model: any, ecModel: any, api: any, payload: any) {
    if (payload.from === this.uid || !this.content) return;
    const dispatch: Dispatch = payload.dispatchAction || api.dispatchAction, { position, x, y } = payload;
    this.ticket = '';
    const part = componentPart(payload, ecModel, api);
    if (part) {
      const rect = screenRect(part);
      this.tryShow({ offsetX: rect.x + rect.width / 2, offsetY: rect.y + rect.height / 2, target: part, position, positionDefault: 'bottom' }, dispatch);
    }
    else if (payload.tooltip && x != null && y != null) {
      const stand = { ec: { tooltipConfig: { name: null as string, option: payload.tooltip } }, getBoundingRect: () => new BoundingRect(x - 1, y - 1, 2, 2) };
      this.tryShow({ offsetX: x, offsetY: y, target: stand }, dispatch);
    }
    else if (payload.dataByCoordSys) this.tryShow({ offsetX: x, offsetY: y, position, dataByCoordSys: payload.dataByCoordSys, tooltipOption: payload.tooltipOption }, dispatch);
    else if (payload.seriesIndex != null) {
      if (this.showOnAxis(payload)) return;
      const { point, el } = itemPoint(payload, ecModel);
      if (point[0] != null && point[1] != null) this.tryShow({ offsetX: point[0], offsetY: point[1], target: el, position, positionDefault: 'bottom' }, dispatch);
    }
    else if (x != null && y != null) {
      api.dispatchAction({ type: 'updateAxisPointer', x, y });
      this.tryShow({ offsetX: x, offsetY: y, position, target: api.getZr().findHover(x, y).target }, dispatch);
    }
  }
  /** An item of a series with an axis tooltip shows the tooltip of the axis. */
  private showOnAxis({ seriesIndex, dataIndex, position }: any): boolean {
    const series = this.ecModel.getSeriesByIndex(seriesIndex);
    if (!series || dataIndex == null || !pointerInfo(this.ecModel)) return false;
    if (cascade([series.getData().getItemModel(dataIndex), series, series.coordinateSystem?.model], this.model).get('trigger') !== 'axis') return false;
    this.api.dispatchAction({ type: 'updateAxisPointer', seriesIndex, dataIndex, position });
    return true;
  }
  manuallyHideTip(_model: any, _ecModel: any, api: any, payload: any) {
    if (!this.content) return;
    if (this.model) this.content.hideLater(this.model.get('hideDelay'));
    this.last = null;
    if (payload.from !== this.uid) this.hide(payload.dispatchAction || api.dispatchAction);
  }

  // ---- what to show

  private tryShow(request: Request, dispatch: Dispatch) {
    if (!this.model) return;
    const { target, dataByCoordSys } = request, before = this.last;
    this.last = { x: request.offsetX, y: request.offsetY, dataByCoordSys: null, params: null };
    if (dataByCoordSys?.length) {
      if (before) Object.assign(this.last, { dataByCoordSys: before.dataByCoordSys, params: before.params });
      this.showAxis(dataByCoordSys, request);
      return;
    }
    let item: any, part: any;
    for (let el = target; el; el = el.__hostTarget || el.parent) {
      if (el.tooltipDisabled) { item = part = null; break; }
      if (item || part || !el.ec) continue;
      if (el.ec.dataIndex != null) item = el;
      else if (el.ec.tooltipConfig) part = el;
    }
    if (item) this.showItem(request, item, dispatch);
    else if (part) this.showPart(request, part, dispatch);
    else this.hide(dispatch);
  }
  private hide(dispatch: Dispatch) {
    if (this.last) this.last.dataByCoordSys = this.last.params = null;
    dispatch({ type: 'hideTip', from: this.uid });
  }
  private later(model: any, show: () => void) {
    const delay = model.get('showDelay');
    clearTimeout(this.showTimer);
    if (delay > 0) this.showTimer = setTimeout(show, delay);
    else show();
  }

  private showAxis(dataByCoordSys: any[], request: Request) {
    const { ecModel, model: base, html } = this, model = cascade([request.tooltipOption], base), styles = new MarkupStyles(), renderMode = html ? 'html' : 'richText';
    const params: any[] = [], texts: string[] = [], sections: any[] = [];
    for (const { dataByAxis } of dataByCoordSys) {
      for (const found of dataByAxis) {
        const axisModel = ecModel.getComponent(`${found.axisDim}Axis`, found.axisIndex);
        if (!axisModel || found.value == null) continue;
        const { axis } = axisModel, header = valueLabel(found.value, axis, ecModel, found.seriesDataIndices, found.valueLabelOpt);
        const own = section({ header, noHeader: !`${header ?? ''}`.trim(), sortBlocks: true, blocks: [] });
        sections.push(own);
        for (const { seriesIndex, dataIndexInside } of found.seriesDataIndices) {
          const series = ecModel.getSeriesByIndex(seriesIndex), item = series?.getDataParams(dataIndexInside);
          if (!(item?.dataIndex >= 0)) continue;
          Object.assign(item, {
            axisDim: found.axisDim, axisIndex: found.axisIndex, axisType: found.axisType, axisId: found.axisId,
            axisValue: axisRawValue(axis, { value: axis.scale.parse(found.value) }), axisValueLabel: header,
            marker: styles.makeTooltipMarker('item', convertToColorString(item.color), renderMode),
          });
          const { fragment, text } = normalizeTooltipResult(series.formatTooltip(dataIndexInside, true, null));
          if (fragment) {
            const valueFormatter = cascade([series], base).get('valueFormatter');
            own.blocks.push(valueFormatter ? { valueFormatter, ...fragment } : fragment);
          }
          if (text) texts.push(text);
          params.push(item);
        }
      }
    }
    // A second axis usually lies above the first.
    sections.reverse();
    texts.reverse();
    const markup = buildTooltipMarkup(section({ blocks: sections, noHeader: true }), styles, renderMode, model.get('order'), ecModel.get('useUTC'), model.get('textStyle'));
    if (markup) texts.unshift(markup);
    const content = texts.join(html ? '<br/>' : '\n\n'), { offsetX: x, offsetY: y, position } = request;
    this.later(model, () => {
      if (this.sameAsBefore(dataByCoordSys, params)) this.updatePosition(model, position, x, y, this.content, params);
      else this.show(model, content, params, `${Math.random()}`, x, y, position, null, styles);
    });
  }
  /** Moving within one item only moves the tooltip. */
  private sameAsBefore(found: any[], params: any[]): boolean {
    const { dataByCoordSys: before, params: oldParams } = this.last || {} as any;
    if (this.last) Object.assign(this.last, { dataByCoordSys: found, params });
    return !!before && before.length === found.length && before.every((system: any, i: number) => {
      const axes = found[i].dataByAxis;
      return system.dataByAxis.length === axes.length && system.dataByAxis.every((axis: any, j: number) => {
        const now = axes[j], items = now.seriesDataIndices;
        return axis.value === now.value && axis.axisType === now.axisType && axis.axisId === now.axisId && axis.seriesDataIndices.length === items.length
          && axis.seriesDataIndices.every((item: any, k: number) => item.seriesIndex === items[k].seriesIndex && item.dataIndex === items[k].dataIndex);
      });
    }) && !!oldParams && oldParams.every((item, i) => !params[i] || item.data === params[i].data);
  }

  private showItem(request: Request, el: any, dispatch: Dispatch) {
    const { ecModel, html } = this, { seriesIndex, dataIndex, dataType, dataModel } = el.ec, series = ecModel.getSeriesByIndex(seriesIndex), owner = dataModel || series;
    const data = owner.getData(dataType), renderMode = html ? 'html' : 'richText';
    const model = cascade([data.getItemModel(dataIndex), owner, series?.coordinateSystem?.model], this.model, request.positionDefault && { position: request.positionDefault });
    const trigger = model.get('trigger');
    if (trigger != null && trigger !== 'item') return;
    const params = owner.getDataParams(dataIndex, dataType), styles = new MarkupStyles();
    params.marker = styles.makeTooltipMarker('item', convertToColorString(params.color), renderMode);
    const { fragment, text } = normalizeTooltipResult(owner.formatTooltip(dataIndex, false, dataType)), valueFormatter = model.get('valueFormatter');
    const content = fragment
      ? buildTooltipMarkup(valueFormatter ? { valueFormatter, ...fragment } : fragment, styles, renderMode, model.get('order'), ecModel.get('useUTC'), model.get('textStyle'))
      : text;
    this.later(model, () => this.show(model, content, params, `item_${owner.name}_${dataIndex}`, request.offsetX, request.offsetY, request.position, request.target, styles));
    dispatch({ type: 'showTip', dataIndexInside: dataIndex, dataIndex: data.getRawIndex(dataIndex), seriesIndex, from: this.uid });
  }
  /** Parts of components, such as axis labels, bring their own content. */
  private showPart(request: Request, el: any, dispatch: Dispatch) {
    let option = el.ec.tooltipConfig.option || {}, encode = option.encodeHTMLContent;
    if (isString(option)) {
      option = { content: option, formatter: option };
      encode = true;
    }
    if (encode && this.html && option.content) option = { ...clone(option), content: encodeHTML(option.content) };
    const component = this.ecModel.getComponent(el.ec.componentMainType, el.ec.componentIndex);
    const model = cascade([option, component, { formatter: option.content }].filter(Boolean), this.model, request.positionDefault && { position: request.positionDefault });
    this.later(model, () => this.show(model, model.get('content'), clone(model.get('formatterParams') || {}), `${Math.random()}`, request.offsetX, request.offsetY, request.position, el, new MarkupStyles()));
    dispatch({ type: 'showTip', from: this.uid });
  }

  // ---- showing it

  private show(model: any, content: any, params: any, ticket: string, x: number, y: number, position: any, el: any, styles: MarkupStyles) {
    this.ticket = '';
    if (!model.get('showContent') || !model.get('show') || !this.content) return;
    const target = this.content, formatter = model.get('formatter');
    target.setEnterable(model.get('enterable'));
    position = position || model.get('position');
    const many = model.get('trigger') === 'axis' || isArray(params);
    const color = model.get('borderColor') || (many ? model.get('defaultBorderColor', true) ?? this.model.get('defaultBorderColor') : params.color || params.borderColor);
    if (isString(formatter)) {
      const first = isArray(params) ? params[0] : params;
      content = first?.axisType?.indexOf('time') >= 0 ? formatTime(first.axisValue, formatter, this.ecModel.get('useUTC')) : formatter;
      content = formatTpl(content, params, true);
    }
    else if (isFunction(formatter)) {
      this.ticket = ticket;
      content = formatter(params, ticket, (asked: string, late: any) => {
        if (asked !== this.ticket) return;
        target.setContent(late, styles, model, color, position);
        this.updatePosition(model, position, x, y, target, params, el);
      });
    }
    else if (formatter) content = formatter;
    target.setContent(content, styles, model, color, position);
    target.show(model, color);
    this.updatePosition(model, position, x, y, target, params, el);
  }

  updatePosition(model: any, position: any, x: number, y: number, content: TooltipContent, params: any, el?: any) {
    if (!this.content) return;
    const width = this.api.getWidth(), height = this.api.getHeight(), size = content.getSize(), [w, h] = size, rect = el && screenRect(el);
    let align = model.get('align'), verticalAlign = model.get('verticalAlign');
    position = position || model.get('position');
    if (isFunction(position)) position = position([x, y], params, content.el, rect, { viewSize: [width, height], contentSize: size.slice() });
    if (isArray(position)) {
      x = parsePercent(position[0], width);
      y = parsePercent(position[1], height);
    }
    else if (isObject(position)) {
      ({ x, y } = getLayoutRect({ ...position, width: w, height: h }, { width, height }));
      align = verticalAlign = null;
    }
    else if (isString(position) && el) [x, y] = beside(position, rect, size, model.get('borderWidth'));
    else {
      // Next to the pointer, on the side where there is room.
      if (!align) x += x + w + 22 > width ? -(w + 20) : 20;
      if (!verticalAlign) y += y + h + 20 > height ? -(h + 20) : 20;
    }
    const centred = (value: string) => value === 'center' || value === 'middle';
    if (align) x -= centred(align) ? w / 2 : align === 'right' ? w : 0;
    if (verticalAlign) y -= centred(verticalAlign) ? h / 2 : verticalAlign === 'bottom' ? h : 0;
    if (confines(model)) {
      x = Math.max(Math.min(x + w, width) - w, 0);
      y = Math.max(Math.min(y + h, height) - h, 0);
    }
    content.moveTo(x, y);
  }

  dispose(_ecModel: any, api: any) {
    clearTimeout(this.showTimer);
    clearTimeout(this.keepTimer);
    if (!this.content) return;
    clearThrottle(this, 'updatePosition');
    stopListening('itemTooltip', api);
    this.content.dispose();
    this.content = this.model = this.last = null;
  }
}
registerComponentView(TooltipView);

function screenRect(el: any) {
  const rect = el.getBoundingRect().clone();
  if (el.transform) rect.applyTransform(el.transform);
  return rect;
}
function beside(position: string, rect: any, [w, h]: number[], borderWidth: number): number[] {
  const gap = Math.ceil(Math.SQRT2 * borderWidth) + 8, cx = rect.x + rect.width / 2 - w / 2, cy = rect.y + rect.height / 2 - h / 2;
  switch (position) {
    case 'inside': return [cx, cy];
    case 'top': return [cx, rect.y - h - gap];
    case 'bottom': return [cx, rect.y + rect.height + gap];
    case 'left': return [rect.x - w - gap, cy];
    case 'right': return [rect.x + rect.width + gap, cy];
    default: return [0, 0];
  }
}
/** The element an action names, such as `{ legendIndex: 0, name: 'a' }`. */
function componentPart(payload: any, ecModel: any, api: any) {
  const [mainType, query] = splitFinder(payload).queries.entries().next().value || [];
  if (!mainType || mainType === 'series') return null;
  const model = queryReferring(ecModel, mainType, query, { useDefault: false, enableAll: false, enableNone: false }).models[0];
  let found: any = null;
  if (model) api.getViewOfComponentModel(model).group.traverse((el: any) => {
    const config = el.ec?.tooltipConfig;
    if (config && config.name === payload.name) found = el;
    return !!found;
  });
  return found;
}

registerAction({ type: 'showTip', event: 'showTip', update: 'tooltip:manuallyShowTip' }, () => {});
registerAction({ type: 'hideTip', event: 'hideTip', update: 'tooltip:manuallyHideTip' }, () => {});
