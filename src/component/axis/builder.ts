// Draws an axis: its line, ticks, labels and name. Coordinate systems say where it lies; the
// grid also uses the measured labels to find out how much room the axes need.
import { isFunction, isNumber, isString, retrieve } from '../../util/util.ts';
import { isRadianAroundZero, remRadian } from '../../util/number.ts';
import { BoundingRect, matrix, subPixelOptimizeLine, vector } from '../../render/geom.ts';
import { Group } from '../../render/element.ts';
import { Line } from '../../render/shapes.ts';
import { Text } from '../../render/text.ts';
import { createSymbol, symbolOffsetOf } from '../../render/symbol.ts';
import { Model } from '../../model/model.ts';
import { textStyle } from '../../label/style.ts';
import { areaItem, hideOverlaps, labelsOverlap, measureLabel, moveOff, type LabelItem } from '../../label/layout.ts';
import { isOrdinal, outerValue, showsAllLabels, type Axis, type ViewLabel } from '../../coord/axis.ts';
import { ecData } from '../../core/states.ts';
import { itemTooltip } from '../tooltip/config.ts';
import { breakLabelEvent, brokenLine, separateBreakLabels } from './breaks.ts';

export interface AxisLayout {
  /** Where the axis starts on screen, and its direction. */
  position: number[];
  rotation: number;
  /** Which side things go: -1 above or left of the axis, 1 below or right of it. */
  nameDirection?: number;
  tickDirection?: number;
  labelDirection?: number;
  /** Distance of labels from the line, when they stay at the edge while the line moves to zero. */
  labelOffset?: number;
  labelRotate?: number;
  axisLabelShow?: boolean;
  axisLineAutoShow?: boolean;
  axisTickAutoShow?: boolean;
  axisName?: string;
  axisNameAvailableWidth?: number;
  nameTruncateMaxWidth?: number;
  strokeContainThreshold?: number;
  defaultNameMoveOverlap?: boolean;
}

const { PI } = Math;
const CENTER_NAME_MARGINS = [[1, 2, 1, 2], [5, 3, 5, 3], [8, 3, 8, 3]];
const END_NAME_MARGINS = [[0, 1, 0, 1], [0, 3, 0, 3], [0, 3, 0, 3]];
export const isCentered = (location: string) => location === 'middle' || location === 'center';
export const axisShown = (axisModel: any): boolean => axisModel.get('show');

/** Alignment of text next to a line, depending on how the two are turned. */
export function alignBeside(axisRotation: number, textRotation: number, direction: number) {
  const rotation = remRadian(textRotation - axisRotation);
  let align = 'center', verticalAlign = 'middle';
  if (isRadianAroundZero(rotation)) verticalAlign = direction > 0 ? 'top' : 'bottom';
  else if (isRadianAroundZero(rotation - PI)) verticalAlign = direction > 0 ? 'bottom' : 'top';
  else align = (rotation > 0 && rotation < PI) === direction > 0 ? 'right' : 'left';
  return { rotation, align, verticalAlign };
}
/** The angle of text on screen, given its angle to the axis. */
function screenAngle(axisRotation: number, rotation: number): number {
  const angle = Math.atan2(Math.sin(axisRotation + rotation), Math.cos(axisRotation + rotation));
  return Math.abs(angle) < 1e-9 ? 0 : angle;
}
function alignAtEnd(axisRotation: number, location: string, textRotation: number, extent: number[]) {
  const rotation = remRadian(textRotation - axisRotation), first = (location === 'start') !== extent[0] > extent[1];
  if (isRadianAroundZero(rotation - PI / 2)) return { rotation, align: 'center', verticalAlign: first ? 'bottom' : 'top' };
  if (isRadianAroundZero(rotation - PI * 1.5)) return { rotation, align: 'center', verticalAlign: first ? 'top' : 'bottom' };
  const flipped = rotation < PI * 1.5 && rotation > PI / 2;
  return { rotation, align: first === flipped ? 'left' : 'right', verticalAlign: 'middle' };
}
export const axisEventData = (axisModel: any): any => ({ componentType: axisModel.mainType, componentIndex: axisModel.componentIndex, [`${axisModel.mainType}Index`]: axisModel.componentIndex });
export const labelsAreSilent = (axisModel: any): boolean => axisModel.get('silent') || !(axisModel.get('triggerEvent') || axisModel.get(['tooltip', 'show']));

interface AxisLabel extends LabelItem { info: ViewLabel; rotation: number }

export class AxisBuilder {
  group = new Group();
  labels: AxisLabel[] = null;
  name: LabelItem;
  private axis: Axis;
  private transform: number[];
  /** Everything the labels cover, along the axis; a centred name must stay off it. */
  private occupied: BoundingRect;

  constructor(private model: any, private api: any, public layout: AxisLayout) {
    this.axis = model.axis;
    this.updateLayout(layout);
  }
  updateLayout(layout: Partial<AxisLayout>) {
    this.layout = { ...this.layout, ...layout };
    const { position, rotation } = this.layout;
    this.transform = matrix.rotate([], matrix.create(), rotation);
    this.transform[4] = position[0];
    this.transform[5] = position[1];
  }
  /** Direction of the axis on screen. */
  get direction() { return [Math.cos(-this.layout.rotation), Math.sin(-this.layout.rotation)]; }
  get nameLocation(): string { return this.model.get('nameLocation') || 'end'; }
  private get nameText(): string { return this.layout.axisName ?? this.model.get('name'); }

  build(parts: { line?: boolean; labels?: boolean; name?: boolean } = { line: true, labels: true, name: true }): this {
    if (parts.line) this.buildLine();
    if (parts.labels) {
      this.buildLabels();
      this.buildTicks();
    }
    if (parts.name) this.buildName();
    return this;
  }

  buildLine() {
    const { model, axis, layout, group } = this;
    let show = model.get(['axisLine', 'show']);
    if (show === 'auto') show = layout.axisLineAutoShow ?? true;
    if (!show) return;
    const extent = axis.getExtent(), from = this.place(extent[0], 0), to = this.place(extent[1], 0);
    const style = { lineCap: 'round', ...model.getModel(['axisLine', 'lineStyle']).getLineStyle() };
    const base = { strokeContainThreshold: layout.strokeContainThreshold || 5, silent: true, z2: 1, style };
    if (model.get(['axisLine', 'breakLine']) && axis.scale.hasBreaks()) for (const part of brokenLine(model, this.transform, base)) group.add(part);
    else {
      const line = new Line({ shape: { x1: from[0], y1: from[1], x2: to[0], y2: to[1] }, ...base });
      subPixelOptimizeLine(line.shape, line.shape, style);
      line.key = 'line';
      group.add(line);
    }

    let arrows = model.get(['axisLine', 'symbol']), size = model.get(['axisLine', 'symbolSize']);
    if (arrows == null) return;
    if (isString(arrows)) arrows = [arrows, arrows];
    if (isString(size) || isNumber(size)) size = [size, size];
    const offset = symbolOffsetOf(model.get(['axisLine', 'symbolOffset']) || 0, size);
    const start = extent[0] > extent[1] ? to : from, { rotation } = layout;
    [[rotation + PI / 2, offset[0]], [rotation - PI / 2, offset[1] + Math.hypot(from[0] - to[0], from[1] - to[1])]].forEach(([turn, along], i) => {
      if (arrows[i] === 'none' || arrows[i] == null) return;
      const symbol = createSymbol(arrows[i], -size[0] / 2, -size[1] / 2, size[0], size[1], style.stroke, true);
      symbol.attr({ rotation: turn, x: start[0] + along * Math.cos(rotation), y: start[1] - along * Math.sin(rotation), silent: true, z2: 11 });
      symbol.key = `arrow_${i}`;
      group.add(symbol);
    });
  }
  private place(along: number, across: number): number[] { return vector.applyTransform([], [along, across], this.transform); }

  /** Creates the labels, or only moves them if they still say the same. */
  buildLabels() {
    const { axis, model, layout } = this;
    const show = retrieve(layout.axisLabelShow, model.get(['axisLabel', 'show'])) && !axis.scale.isBlank();
    const wanted = show ? axis.getViewLabels() : [];
    const old = this.labels;
    if (!old || old.length !== wanted.length || old.some((item, i) => item.info.tick.value !== wanted[i].tick.value || item.info.formattedLabel !== wanted[i].formattedLabel)) {
      for (const item of old || []) this.group.remove(item.label);
      this.labels = this.createLabels(wanted);
    }
    else wanted.forEach((info, i) => { old[i].info = info; });

    const across = (layout.labelOffset || 0) + (layout.labelDirection ?? 1) * model.get(['axisLabel', 'margin']);
    for (const item of this.labels) {
      const { label } = item, at = this.place(axis.dataToCoord(outerValue(axis.scale, item.info.tick)), across);
      label.ignore = false;
      label.x = at[0];
      label.y = at[1];
      label.rotation = item.rotation;
      measureLabel(item);
    }
    separateBreakLabels(model, layout.rotation, this.labels);
    const avoid = model.get(['axisLabel', 'hideOverlap']);
    this.limitEnds(avoid);
    if (avoid) hideOverlaps(this.labels.filter(item => !item.label.ignore));
    this.measureOccupied();
  }
  private createLabels(list: ViewLabel[]): AxisLabel[] {
    const { axis, model, layout } = this, labelModel = model.getModel('axisLabel');
    const turned = alignBeside(layout.rotation, (retrieve(layout.labelRotate, labelModel.get('rotate')) || 0) * PI / 180, layout.labelDirection ?? 1);
    const categories = model.getCategories?.(true), silent = labelsAreSilent(model), triggerEvent = model.get('triggerEvent');
    const lineColor = model.get(['axisLine', 'lineStyle', 'color']);
    let topLevel = 0;
    const items = list.map((info, index): AxisLabel => {
      const { tick, formattedLabel, rawLabel } = info, value = outerValue(axis.scale, tick);
      const own = categories?.[value]?.textStyle, source = own ? new Model(own, labelModel, model.ecModel) : labelModel;
      const level = tick.time?.level || 0;
      topLevel = Math.max(topLevel, level);
      const color = source.getTextColor() || lineColor;
      const atEnd = index === 0 ? 'MinLabel' : index === list.length - 1 ? 'MaxLabel' : null;
      const align = source.getShallow('align', true) || turned.align;
      const verticalAlign = source.getShallow('verticalAlign', true) || source.getShallow('baseline', true) || turned.verticalAlign;
      const label = new Text({
        silent, z2: 10 + level,
        style: textStyle(source, {}, {
          text: formattedLabel,
          align: (atEnd && source.getShallow('align' + atEnd, true)) ?? align,
          verticalAlign: (atEnd && source.getShallow('verticalAlign' + atEnd, true)) ?? verticalAlign,
          fill: isFunction(color) ? color(axis.type === 'category' ? rawLabel : axis.type === 'value' ? `${value}` : value, index) : color,
        }),
      });
      label.key = `label_${value}`;
      if (!silent) {
        itemTooltip(label, model, formattedLabel, null, { isTruncated: () => (label as any).isTruncated, value: rawLabel, tickIndex: index });
        if (triggerEvent) {
          const data = ecData(label).eventData = { ...axisEventData(model), targetType: 'axisLabel', value: rawLabel, tickIndex: index };
          if (axis.type === 'category') data.dataIndex = value;
          if (tick.break) breakLabelEvent(model, this.api, label, data, tick.break.parsedBreak);
        }
      }
      this.group.add(label);
      return { label, info, rotation: screenAngle(layout.rotation, turned.rotation), priority: 0 };
    });
    for (const item of items) item.priority = item.label.z2 + (item.info.tick.break ? topLevel + 1 : 0);
    return items;
  }
  /** Drops the first or last label if it is not at a regular tick, or touches its neighbour. */
  private limitEnds(avoid: boolean) {
    const { axis, model, labels } = this;
    if (labels.length < 2 || showsAllLabels(axis)) return;
    const check = (option: any, end: AxisLabel, inner: AxisLabel) => {
      if (option == null) {
        if (!avoid && model.get(['axisLabel', 'customValues'])) return;
        const { tick } = end.info;
        if ((axis.scale.type === 'time' && tick.notNice) || (isOrdinal(axis.scale) && tick.offInterval)) { end.label.ignore = true; return; }
      }
      if (option === false || end.yields) { end.label.ignore = true; return; }
      if (inner.yields) { inner.label.ignore = true; return; }
      let a: LabelItem = end, b: LabelItem = inner;
      if (!avoid) {
        const marginForce = [0, 0, 0, 0];
        a = measureLabel({ label: end.label, marginForce });
        b = measureLabel({ label: inner.label, marginForce });
      }
      if (labelsOverlap(a, b, null, { touchThreshold: 0.1 })) (option ? inner : end).label.ignore = true;
    };
    check(model.get(['axisLabel', 'showMinLabel']), labels[0], labels[1]);
    check(model.get(['axisLabel', 'showMaxLabel']), labels[labels.length - 1], labels[labels.length - 2]);
  }
  private measureOccupied() {
    this.occupied = null;
    if (!this.nameText || !isCentered(this.nameLocation)) return;
    const back = matrix.invert([], this.transform);
    for (const item of this.labels) {
      if (item.label.ignore) continue;
      const rect = item.localRect.clone();
      rect.applyTransform(item.transform ? matrix.mul([], back, item.transform) : back);
      if (this.occupied) this.occupied.union(rect); else this.occupied = rect;
    }
    if (!this.occupied) return;
    const [a, b] = this.axis.getExtent();
    this.occupied.union(new BoundingRect(Math.min(a, b), 0, Math.abs(b - a), 1));
  }
  /** Labels in the order a name moving away from the axis meets them. */
  private labelsAlong(dx: number, dy: number): LabelItem[] {
    const [ax, ay] = this.direction, dim = Math.abs(ax) > 0.1 ? 'x' : 'y', origin = this.layout.position[dim === 'x' ? 0 : 1];
    const list = this.labels.filter(item => !item.label.ignore).sort((a, b) => Math.abs(a.label[dim] - origin) - Math.abs(b.label[dim] - origin));
    return dx * ax + dy * ay >= 0 ? list : list.reverse();
  }

  buildTicks() {
    const { axis, model, layout, group } = this, tickModel = model.getModel('axisTick');
    if (axis.scale.isBlank()) return;
    const lineColor = model.get(['axisLine', 'lineStyle', 'color']), direction = layout.tickDirection ?? 1, minor = model.get(['minorTick', 'show']);
    // A tick without its label would look like a mistake.
    const bare = new Set(minor ? [] : this.labels.filter(item => item.label.ignore).map(item => item.info.tick.value));
    const draw = (list: any[], length: number, style: any, prefix: string) => {
      for (const { coord, tickValue, onBand } of list) {
        const from = this.place(coord, 0), to = this.place(coord, direction * length);
        const tick = new Line({ shape: { x1: from[0], y1: from[1], x2: to[0], y2: to[1] }, style, z2: 2, silent: true, autoBatch: true });
        subPixelOptimizeLine(tick.shape, tick.shape, style);
        tick.key = `${prefix}_${tickValue}`;
        tick.ignore = !onBand && bare.has(tickValue);
        group.add(tick);
      }
    };
    let show = tickModel.get('show');
    if (show === 'auto') show = layout.axisTickAutoShow ?? true;
    if (show) draw(axis.getTicksCoords(), tickModel.get('length'), { stroke: lineColor, ...tickModel.getModel('lineStyle').getLineStyle() }, 'ticks');
    if (!minor) return;
    const minorModel = model.getModel('minorTick');
    const style = { stroke: lineColor, ...tickModel.getLineStyle(), ...minorModel.getModel('lineStyle').getLineStyle() };
    axis.getMinorTicksCoords().forEach((list, i) => draw(list, minorModel.get('length'), style, `minorticks_${i}`));
  }

  /** `level` grows with the size of the grid: small charts put the name close to the labels. */
  buildName(level = 0, others?: AxisBuilder[]) {
    const { axis, model, layout, group } = this, text = this.nameText;
    if (this.name) group.remove(this.name.label);
    this.name = null;
    if (!text) return;
    const location = this.nameLocation, centered = isCentered(location), direction = layout.nameDirection ?? 1;
    const styleModel = model.getModel('nameTextStyle'), gap = model.get('nameGap') || 0, extent = axis.getExtent(), sign = axis.inverse ? -1 : 1;
    let along: number, across = 0, away: number[];
    if (location === 'start') { along = extent[0] - sign * gap; away = [-sign, 0]; }
    else if (centered) { along = (extent[0] + extent[1]) / 2; across = (layout.labelOffset || 0) + direction * gap; away = [0, direction]; }
    else { along = extent[1] + sign * gap; away = [sign, 0]; }
    const rotate = model.get('nameRotate'), turn = rotate != null ? rotate * PI / 180 : null;
    const placed = centered ? alignBeside(layout.rotation, turn ?? layout.rotation, direction) : alignAtEnd(layout.rotation, location, turn || 0, extent);
    let available: number = null;
    if (!centered && layout.axisNameAvailableWidth != null) {
      available = Math.abs(layout.axisNameAvailableWidth / Math.sin(placed.rotation));
      if (!isFinite(available)) available = null;
    }
    const truncate = model.get('nameTruncate', true) || {}, at = this.place(along, across);
    const label: any = new Text({
      x: at[0], y: at[1], rotation: screenAngle(layout.rotation, placed.rotation), silent: labelsAreSilent(model), z2: 1,
      style: textStyle(styleModel, {}, {
        text, font: styleModel.getFont(), overflow: 'truncate', width: retrieve(layout.nameTruncateMaxWidth, truncate.maxWidth, available), ellipsis: truncate.ellipsis,
        fill: styleModel.getTextColor() || model.get(['axisLine', 'lineStyle', 'color']),
        align: styleModel.get('align') || placed.align, verticalAlign: styleModel.get('verticalAlign') || placed.verticalAlign,
      }),
    });
    itemTooltip(label, model, text);
    label.key = 'name';
    label.__fullText = text;
    if (model.get('triggerEvent')) ecData(label).eventData = { ...axisEventData(model), targetType: 'axisName', name: text };
    group.add(label);
    this.name = measureLabel({ label, priority: 1, marginDefault: (centered ? CENTER_NAME_MARGINS : END_NAME_MARGINS)[level] });

    let avoid = model.get('nameMoveOverlap');
    if (avoid == null || avoid === 'auto') avoid = layout.defaultNameMoveOverlap ?? true;
    if (!avoid || !this.labels) return;
    const c = Math.cos(layout.rotation), s = Math.sin(layout.rotation), dx = away[0] * c + away[1] * s, dy = away[1] * c - away[0] * s;
    if (centered) {
      if (this.occupied) moveOff(areaItem(this.occupied, this.transform), this.name, dx, dy);
      return;
    }
    for (const builder of [this, ...others || []]) for (const item of builder.labels ? builder.labelsAlong(dx, dy) : []) moveOff(item, this.name, dx, dy);
  }
}
