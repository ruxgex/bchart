// Continuous visual maps: a bar coloured like the data, with handles to pick a range.
import { isArray } from '../../util/util.ts';
import { linearMap, parsePercent } from '../../util/number.ts';
import { BoundingRect, matrix, Point, transformTo, turnDirection, vector } from '../../render/geom.ts';
import { registerModel } from '../../model/component.ts';
import { registerComponentView } from '../../core/registry.ts';
import { ecData, enableHover } from '../../core/states.ts';
import { Group } from '../../render/element.ts';
import { stopEvent } from '../../render/handler.ts';
import { LinearGradient, Polygon, Rect, ZImage } from '../../render/shapes.ts';
import { createSymbol } from '../../render/symbol.ts';
import { Text } from '../../render/text.ts';
import { textStyle } from '../../label/style.ts';
import { moveRange } from '../data-zoom/model.ts';
import { itemAlign, STATES, VisualMapModel, VisualMapView, type State, type VisualMeta } from './model.ts';

const SIZE = [20, 140], LINK = 12, LINK_GAP = 6, LABEL_MARGIN = 2, SAMPLES = 100, META_STEPS = 200;
type Rows = { seriesId: string; dataIndex: number[] }[];

class ContinuousModel extends VisualMapModel {
  static type = 'visualMap.continuous';
  optionUpdated(newOption: any, isInit?: boolean) {
    super.optionUpdated(newOption, isInit);
    this.resetMappings(mapping => {
      mapping.mappingMethod = 'linear';
      mapping.dataExtent = this.getExtent();
    });
    this.resetRange();
  }
  protected completeSize() { SIZE.forEach((usual, i) => { if (isNaN(this.itemSize[i])) this.itemSize[i] = usual; }); }
  protected completeVisuals() {
    super.completeVisuals();
    for (const state of STATES) {
      const size = (this.option as any).controller[state].symbolSize;
      if (size && size[0] !== size[1]) size[0] = size[1] / 3;
    }
  }
  /** The range is all of the values until the user picks one. */
  private resetRange() {
    const option: any = this.option, { range } = option, [lo, hi] = this.extent;
    if (!range || range.auto) {
      option.range = [lo, hi];
      option.range.auto = 1;
    } else if (isArray(range)) {
      if (range[0] > range[1]) range.reverse();
      range[0] = Math.max(range[0], lo);
      range[1] = Math.min(range[1], hi);
    }
  }
  setSelected(selected: number[]) {
    (this.option as any).range = selected.slice();
    this.resetRange();
  }
  getSelected(): number[] {
    const [lo, hi] = this.extent, range: number[] = ((this.option as any).range || []).slice();
    if (range[0] > range[1]) range.reverse();
    return range.map(value => Math.max(lo, Math.min(hi, value)));
  }
  getValueState(value: number): State {
    const { range, unboundedRange } = this.option as any, open = unboundedRange ?? true;
    return ((open && range[0] <= this.extent[0]) || range[0] <= value) && ((open && range[1] >= this.extent[1]) || value <= range[1]) ? 'inRange' : 'outOfRange';
  }
  findTargetDataIndices([lo, hi]: number[]): Rows { return this.rowsWhere(value => lo <= value && value <= hi); }

  getVisualMeta(colorOf: (value: any, state: State) => string): VisualMeta {
    const values = ([lo, hi]: number[]) => {
      if (lo === hi) return [lo, hi];
      const step = (hi - lo) / META_STEPS, out: number[] = [];
      for (let i = 0, value = lo; i <= META_STEPS && value < hi; i++, value += step) out.push(value);
      return [...out, hi];
    };
    const outer = values(this.extent), inner = values((this.option as any).range), stops: VisualMeta['stops'] = [];
    const put = (value: number, state: State) => stops.push({ value, color: colorOf(value, state) });
    const from = inner[0], to = inner[inner.length - 1];
    let k = 0;
    for (; k < outer.length && outer[k] <= from; k++) if (outer[k] < from) put(outer[k], 'outOfRange');
    inner.forEach((value, i) => {
      if (!i && stops.length) put(value, 'outOfRange');
      put(value, 'inRange');
    });
    for (let first = true; k < outer.length; k++) {
      if (to >= outer[k]) continue;
      if (first && stops.length) put(stops[stops.length - 1].value, 'outOfRange');
      first = false;
      put(outer[k], 'outOfRange');
    }
    return { stops, outerColors: stops.length ? [stops[0].color, stops[stops.length - 1].color] : ['transparent', 'transparent'] };
  }
}

interface Parts {
  /** Drawn upright from 0 at the low end, then turned into place. */
  main: any; inside: any; outside: any; thumbs: any[]; labels: any[]; thumbSize: number;
  indicator: any; indicatorLabel: any; indicatorAt: number[];
}
class ContinuousView extends VisualMapView {
  static type = 'visualMap.continuous';
  private parts: Parts;
  private range: number[] = [];
  private ends: number[] = [];
  private grips = new Map<any, 'all' | 0 | 1>();
  private linked: Rows = [];
  private dragging = false;
  private hovering = false;
  private shown = false;

  init(ecModel: any, api: any) {
    super.init(ecModel, api);
    this.fromItem = this.fromItem.bind(this);
    this.hideIndicator = this.hideIndicator.bind(this);
  }
  dispose() {
    this.unlink();
    this.clearLink();
  }
  private unlink() {
    const zr = this.api.getZr();
    zr.off('mouseover', this.fromItem);
    zr.off('mouseout', this.hideIndicator);
  }

  protected draw(payload: any) {
    if (this.parts && payload?.type === 'selectDataRange' && payload.from === this.uid) return;
    const { model, group, api } = this, zr = api.getZr(), text = model.get('text');
    const extent = model.getExtent(), along = [0, model.itemSize[1]];
    this.range = model.getSelected();
    this.ends = this.range.map(value => linearMap(value, extent, along, true));
    this.grips.clear();
    this.build();
    const { main, labels, indicatorLabel } = this.parts;
    this.paint([main, ...labels, indicatorLabel], null);
    if (text) for (const i of [0, 1]) group.add(this.endText(text[1 - i], i));
    // The background makes room for the handles at both ends, wherever they are now.
    this.refresh(along);
    group.add(this.backdrop());
    this.refresh();

    main.on('mousemove', (e: any) => {
      this.hovering = true;
      if (this.dragging) return;
      const [x, y] = vector.applyTransform([], [e.offsetX, e.offsetY], matrix.invert([], transformTo(main)));
      this.link(Math.min(Math.max(0, y), along[1]), x >= 0 && x <= model.itemSize[0]);
    });
    main.on('mouseout', () => { this.hovering = false; if (!this.dragging) this.clearLink(); });
    this.unlink();
    this.hideIndicator();
    if (model.option.hoverLink) {
      zr.on('mouseover', this.fromItem);
      zr.on('mouseout', this.hideIndicator);
    }
    this.place();
  }
  private get upright() { return this.model.get('orient') === 'vertical'; }
  /** The transform from the bar to the component. */
  private get turned() { return transformTo(this.parts.main, this.group); }

  private endText(value: any, i: number) {
    const { model, turned, upright } = this, { itemSize } = model, gap = model.get('textGap'), textModel = model.getModel('textStyle');
    const [x, y] = vector.applyTransform([], [itemSize[0] / 2, i ? itemSize[1] + gap : -gap], turned), side = turnDirection(i ? 'top' : 'bottom', turned);
    return new Text({
      style: textStyle(textModel, {}, {
        x, y, verticalAlign: textModel.get('verticalAlign') || (upright ? side : 'middle'), align: textModel.get('align') || (upright ? 'center' : side), text: value != null ? value + '' : '',
      }),
    });
  }
  private build() {
    const { model, upright } = this, { itemSize } = model, align = itemAlign(model, this.api), inverse = model.get('inverse'), handles = model.get('calculable');
    const cursor = upright ? 'ns-resize' : 'ew-resize', textModel = model.getModel('textStyle'), quiet = (e: any) => stopEvent(e.event);
    const main: any = new Group(upright ? { scaleX: align === 'left' ? 1 : -1, ...(inverse ? null : { scaleY: -1 }) }
      : { scaleX: (align === 'bottom') === !inverse ? 1 : -1, rotation: inverse ? -Math.PI / 2 : Math.PI / 2 });
    const bar: any = new Group(), outside = new Polygon({ onmousemove: quiet }), inside: any = new Polygon({ onmousemove: quiet });
    inside.cursor = handles ? cursor : 'default';
    this.makeDraggable(inside, 'all');
    bar.add(outside);
    bar.add(inside);
    bar.setClipPath(new Rect({ shape: { x: 0, y: 0, width: itemSize[0], height: itemSize[1], r: 3 } }));
    main.add(bar);

    const parts: Parts = this.parts = { main, inside, outside, thumbs: [], labels: [], thumbSize: 0, indicator: null, indicatorLabel: null, indicatorAt: null };
    if (handles) {
      const size = parts.thumbSize = parsePercent(model.get('handleSize'), itemSize[0]);
      for (const i of [0, 1] as const) {
        const thumb = createSymbol(model.get('handleIcon'), -size / 2, -size / 2, size, size, null, true);
        thumb.attr({ cursor, onmousemove: quiet });
        this.makeDraggable(thumb, i);
        thumb.x = itemSize[0] / 2;
        thumb.useStyle(model.getModel('handleStyle').getItemStyle());
        thumb.setStyle({ strokeNoScale: true, strokeFirst: true });
        thumb.style.lineWidth *= 2;
        thumb.ensureState('emphasis').style = model.getModel(['emphasis', 'handleStyle']).getItemStyle();
        enableHover(thumb);
        main.add(thumb);
        const label: any = new Text({ cursor, onmousemove: quiet, style: textStyle(textModel, {}, { x: 0, y: 0, text: '' }) });
        this.makeDraggable(label, i);
        label.ensureState('blur').style = { opacity: 0.1 };
        label.stateTransition = { duration: 200 };
        parts.thumbs.push(thumb);
        parts.labels.push(label);
      }
    }
    const size = parsePercent(model.get('indicatorSize'), itemSize[0]), indicator = createSymbol(model.get('indicatorIcon'), -size / 2, -size / 2, size, size, null, true);
    const rect = textModel.getTextRect('国'), style = model.getModel('indicatorStyle').getItemStyle(), { image, x, y, width, height } = indicator.style;
    indicator.attr({ cursor: 'move', invisible: true, silent: true, x: itemSize[0] / 2 });
    indicator.useStyle(indicator instanceof ZImage ? { image, x, y, width, height, ...style } : style);
    main.add(indicator);
    parts.indicator = indicator;
    parts.indicatorLabel = new Text({ silent: true, invisible: true, style: textStyle(textModel, {}, { x: 0, y: 0, text: '' }) });
    parts.indicatorAt = [(upright ? LINK_GAP : Math.max(rect.width, rect.height) / 2) + itemSize[0] / 2, 0];
    this.shown = false;
  }

  // ---- showing the range

  private refresh(ends = this.ends) {
    const { parts, model } = this, extent = model.getExtent(), size = model.itemSize[1];
    const draw = (el: any, state: State, range: number[], [from, to]: number[]) => {
      const stops: { offset: number; color: string }[] = [], step = (range[1] - range[0]) / SAMPLES, width = model.itemSize[0];
      for (let i = 0; i <= SAMPLES; i++) stops.push({ offset: i / SAMPLES, color: this.visualOf(i === SAMPLES ? range[1] : range[0] + step * i, 'color', state, true) });
      const [w0, w1] = range.map(value => this.visualOf(value, 'symbolSize', state, true));
      el.setStyle({ fill: new LinearGradient(0, 0, 0, 1, stops) });
      el.setShape('points', [[width - w0, from], [width, from], [width, to], [width - w1, to]]);
      return [stops[0].color, stops[SAMPLES].color];
    };
    const colors = draw(parts.inside, 'inRange', this.range, ends);
    draw(parts.outside, 'outOfRange', extent, [0, size]);
    if (parts.thumbs.length) this.refreshHandles(ends, colors);
  }
  private refreshHandles(ends: number[], colors: string[]) {
    const { parts, model, group, turned, upright } = this, { itemSize } = model, extent = model.getExtent(), side = turnDirection('left', turned);
    const points: Point[] = [], rects: BoundingRect[] = [];
    for (const i of [0, 1] as const) {
      const thumb = parts.thumbs[i], label = parts.labels[i], size = this.visualOf(linearMap(ends[i], [0, itemSize[1]], extent, true), 'symbolSize');
      thumb.setStyle('fill', colors[i]);
      thumb.attr({ scaleX: size / itemSize[0], scaleY: size / itemSize[0], x: itemSize[0] - size / 2, y: ends[i] });
      const [x, y] = vector.applyTransform([], [parts.thumbSize, 0], transformTo(thumb, group));
      const point = points[i] = new Point(x, upright ? y : y + (side === 'left' || side === 'top' ? 1 : -1) * (itemSize[0] - size) / 2);
      label.setStyle({ x: point.x, y: point.y, text: model.formatValueText(this.range[i]), verticalAlign: 'middle', align: upright ? side : 'center' });
      this.grips.set(label, i);
      const rect = label.getBoundingRect();
      rects[i] = new BoundingRect(rect.x - LABEL_MARGIN, rect.y - LABEL_MARGIN, rect.width + 2 * LABEL_MARGIN, rect.height + 2 * LABEL_MARGIN);
    }
    // Labels that would overlap move apart, and then drag the range as a whole.
    const away = new Point();
    if (!BoundingRect.intersect(rects[0], rects[1], away, { direction: Math.atan2(turned[3], turned[2]), bidirectional: false })) return;
    points.forEach((point, i) => {
      const sign = i ? 0.5 : -0.5;
      parts.labels[i].setStyle({ x: point.x + away.x * sign, y: point.y + away.y * sign });
      this.grips.set(parts.labels[i], 'all');
    });
  }

  // ---- dragging

  private makeDraggable(el: any, grip: 'all' | 0 | 1) {
    this.grips.set(el, grip);
    el.attr({ draggable: true, drift: (dx: number, dy: number) => this.drag(el, dx, dy), ondragend: () => this.release() });
  }
  private drag(el: any, dx: number, dy: number) {
    const { model } = this, grip = this.grips.get(el), extent = model.getExtent(), along = [0, model.itemSize[1]];
    if (!model.get('calculable')) return;
    this.dragging = true;
    const m = matrix.invert([], this.turned);
    moveRange(m[1] * dx + m[3] * dy, this.ends, along, grip, 0);
    this.range = this.ends.map(at => linearMap(at, along, extent, true));
    this.hideIndicator();
    this.refresh();
    if (model.get('realtime')) this.announce();
    if (this.linksHandles()) this.link(grip === 'all' ? (this.ends[0] + this.ends[1]) / 2 : this.ends[grip], false);
  }
  private release() {
    if (!this.model.get('calculable')) return;
    this.dragging = false;
    if (!this.model.get('realtime')) this.announce();
    if (!this.hovering) this.clearLink();
  }
  private announce() {
    this.api.dispatchAction({ type: 'selectDataRange', from: this.uid, visualMapId: this.model.id, selected: this.range.slice() });
  }

  // ---- the link between the bar and the items under the pointer

  private linksHandles(): boolean { return !!(this.model.get('hoverLinkOnHandle') ?? this.model.get('realtime')); }
  /** Highlights items with values around a position on the bar. */
  private link(at: number, onBar: boolean) {
    const { model } = this, along = [0, model.itemSize[1]], extent = model.getExtent(), size = model.get('hoverLinkDataSize');
    if (!model.option.hoverLink) return;
    at = Math.min(Math.max(along[0], at), along[1]);
    const half = size ? linearMap(size, extent, along, true) / 2 : LINK / 2, value = linearMap(at, along, extent, true);
    const from = at - half < along[0] ? -Infinity : linearMap(at - half, along, extent, true), to = at + half > along[1] ? Infinity : linearMap(at + half, along, extent, true);
    if (onBar) {
      if (from === -Infinity) this.showIndicator(value, to, '< ');
      else if (to === Infinity) this.showIndicator(value, from, '> ');
      else this.showIndicator(value, value, '≈ ');
    }
    const next: Rows = onBar || this.linksHandles() ? model.findTargetDataIndices([from, to]) : [], last = this.linked;
    this.linked = next;
    const without = (rows: Rows, others: Rows): Rows => rows.map(({ seriesId, dataIndex }) => {
      const known = new Set(others.find(other => other.seriesId === seriesId)?.dataIndex);
      return { seriesId, dataIndex: dataIndex.filter(i => !known.has(i)) };
    }).filter(({ dataIndex }) => dataIndex.length);
    this.highlight('downplay', without(last, next));
    this.highlight('highlight', without(next, last));
  }
  private clearLink() {
    this.hideIndicator();
    this.highlight('downplay', this.linked);
    this.linked = [];
  }
  private fromItem(e: any) {
    let el = e.target;
    while (el && ecData(el).dataIndex == null) el = el.__hostTarget || el.parent;
    if (!el) return;
    const { model } = this, { seriesIndex, dataIndex, dataType } = ecData(el) as any, series = model.ecModel.getSeriesByIndex(seriesIndex);
    if (!series || !model.targets().includes(series)) return;
    const data = series.getData(dataType), value = data.get(model.dimensionOf(data), dataIndex);
    if (!isNaN(value)) this.showIndicator(value, value);
  }
  private showIndicator(value: number, label: number, prefix = '') {
    const { model, parts, group, upright } = this, { itemSize } = model;
    if (!parts) return;
    const { indicator, indicatorLabel } = parts, size = this.visualOf(value, 'symbolSize'), was = { x: indicator.x, y: indicator.y };
    const to = { x: itemSize[0] - size / 2, y: linearMap(value, model.getExtent(), [0, itemSize[1]], true) }, side = turnDirection('left', this.turned);
    indicator.attr({ invisible: false, ...to });
    const [x, y] = vector.applyTransform([], parts.indicatorAt, transformTo(indicator, group));
    indicatorLabel.attr('invisible', false);
    indicatorLabel.setStyle({ text: prefix + model.formatValueText(label), verticalAlign: upright ? 'middle' : side, align: upright ? side : 'center' });
    const next = { ...to, style: { fill: this.visualOf(value, 'color', undefined, true) } }, nextLabel = { style: { x, y } };
    if (model.ecModel.isAnimationEnabled() && this.shown) {
      const config = { duration: 100, easing: 'cubicInOut', additive: true };
      Object.assign(indicator, was);
      indicator.animateTo(next, config);
      indicatorLabel.animateTo(nextLabel, config);
    } else {
      indicator.attr(next);
      indicatorLabel.attr(nextLabel);
    }
    this.shown = true;
    for (const one of parts.labels) this.api.enterBlur(one);
  }
  private hideIndicator() {
    const { parts } = this;
    if (!parts) return;
    parts.indicator.attr('invisible', true);
    parts.indicatorLabel.attr('invisible', true);
    for (const label of parts.labels) this.api.leaveBlur(label);
  }
}
registerModel(ContinuousModel);
registerComponentView(ContinuousView);
