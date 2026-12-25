// The `labelLayout` option: lets users place labels freely, moves them apart, hides overlapping
// ones, and keeps the lines to their elements attached.
import { isFunction } from '../util/util.ts';
import { parsePercent } from '../util/number.ts';
import { registerUpdateLifecycle } from '../core/registry.ts';
import { ecData } from '../core/states.ts';
import { motionOf } from '../core/motion.ts';
import { Element } from '../render/element.ts';
import { hideOverlaps, measureLabel, spreadLabels, type LabelItem } from './layout.ts';
import { connectLabel, setGuideLine } from './line.ts';
import { STATES, labelModels } from './style.ts';

const STYLES = ['align', 'verticalAlign', 'width', 'height', 'fontSize'];

interface Placed extends LabelItem {
  series: any;
  host: any;
  layout: any;
  hostRect: any;
  labelRect: any;
  /** How the label was before the option was applied. */
  plain: any;
}

function place(series: any, host: any, label: any, layout: any): Placed {
  const transform = label.getComputedTransform(), labelRect = label.getBoundingRect().clone(), hostRect = host.getBoundingRect().clone();
  const around = host.getComputedTransform(), at = Object.create(Element.prototype), config = host.textConfig || {};
  if (transform) {
    labelRect.applyTransform(transform);
    at.setLocalTransform(transform);
  }
  if (around) hostRect.applyTransform(around);
  const { x, y, rotation, scaleX, scaleY } = at;
  const plain: any = { ignore: label.ignore, cursor: label.cursor, position: config.position, turn: config.rotation, x, y, rotation, scaleX, scaleY, style: {} };
  for (const key of ['x', 'y', ...STYLES]) plain.style[key] = label.style[key];
  return { series, host, label, line: host.getTextGuideLine(), layout, hostRect, labelRect, plain, priority: hostRect.width * hostRect.height };
}

function applyOption(item: Placed, width: number, height: number) {
  const { label, host, plain, series } = item, { dataIndex, dataType } = ecData(host);
  const option = item.option = (isFunction(item.layout) ? item.layout({
    dataIndex, dataType, seriesIndex: series.seriesIndex, text: label.style.text, rect: item.hostRect, labelRect: item.labelRect,
    align: label.style.align, verticalAlign: label.style.verticalAlign,
    labelLinePoints: item.line?.shape.points?.map((point: number[]) => point.slice()),
  }) : item.layout) || {};
  const free = option.x != null || option.y != null, turn = option.rotate != null ? option.rotate * Math.PI / 180 : null;
  host.setTextConfig({ local: false, position: free ? null : plain.position, rotation: turn ?? plain.turn, offset: [option.dx || 0, option.dy || 0] });
  label.x = option.x != null ? parsePercent(option.x, width) : plain.x;
  label.y = option.y != null ? parsePercent(option.y, height) : plain.y;
  label.rotation = turn ?? plain.rotation;
  label.scaleX = plain.scaleX;
  label.scaleY = plain.scaleY;
  const style: any = { x: option.x != null ? 0 : plain.style.x, y: option.y != null ? 0 : plain.style.y };
  for (const key of STYLES) style[key] = option[key] ?? plain.style[key];
  label.setStyle(style);
  label.ignore = plain.ignore;
  label.adrift = free;
  if (option.labelLinePoints && item.line) {
    item.line.setShape({ points: option.labelLinePoints });
    label.adrift = false;
  }
  if (label.dragHandler) label.off('drag', label.dragHandler);
  label.dragHandler = null;
  label.draggable = !!option.draggable;
  label.cursor = option.draggable ? 'move' : plain.cursor;
  if (option.draggable) {
    const model = (dataIndex != null ? series.getData(dataType).getItemModel(dataIndex) : series).getModel('labelLine');
    label.on('drag', label.dragHandler = () => connectLabel(host, model));
  }
}

function arrange(items: Placed[], width: number, height: number) {
  for (const item of items) applyOption(item, width, height);
  const shown = items.filter(item => !item.plain.ignore);
  shown.forEach(measureLabel);
  const moving = (way: string) => shown.filter(item => item.option.moveOverlap === way);
  spreadLabels(moving('shiftX'), 'x', 0, width);
  spreadLabels(moving('shiftY'), 'y', 0, height);
  hideOverlaps(shown.filter(item => item.option.hideOverlap));
}

/** Draws the lines of a series' labels, and moves labels and lines from where they were before. */
function finish(series: any, view: any, laidOut: boolean) {
  const lines = !view.ignoreLabelLineUpdate && (series.getData()?.hasItemOption || [[], ...STATES.map(state => [state])].some(path => series.get([...path, 'labelLine', 'show'])));
  if (!laidOut && !lines) return;
  const motion = motionOf(series);
  view.group.traverse((host: any) => {
    if (host.ignore) return true;
    const label = host.getTextContent(), before = host.labelBefore, { dataIndex, dataType } = ecData(host);
    if (!label) return;
    if (dataIndex != null && (lines || (view.ignoreLabelLineUpdate && label.adrift))) {
      const data = series.getData(dataType), item = data.getItemModel(dataIndex), look = data.getItemVisual(dataIndex, 'style'), drawn = host.getTextGuideLine();
      setGuideLine(host, labelModels(item, 'labelLine'), look && { stroke: look[data.getVisual('drawType')] });
      connectLabel(host, item.getModel('labelLine'));
      const line = host.getTextGuideLine(), config = line && !line.ignore && (before ? motion?.update(host) : motion?.enter(host));
      if (config && !before?.points) { if (line !== drawn) line.animateFrom({ style: { strokePercent: 0 } }, config); }
      else if (config) line.animateFrom({ shape: { points: before.points } }, config);
    }
    if (laidOut && before && !label.ignore && !host.disableLabelAnimation) {
      const config = motion?.update(host), { x, y, rotation } = before;
      if (config) label.animateFrom({ x, y, rotation }, config);
    }
  });
}

/** What the option was last applied to, per chart, so that it can be applied again. */
const placed = new WeakMap<any, { items: Placed[]; series: any[] }>();

registerUpdateLifecycle('series:layoutlabels', (_ecModel: any, api: any, params: any) => {
  let last = placed.get(api);
  if (params.updatedSeries.length || !last) {
    placed.set(api, last = { items: [], series: params.updatedSeries });
    for (const series of last.series) {
      const layout = series.get('labelLayout'), view = api.getViewOfSeriesModel(series);
      if (!view || !layout || !(isFunction(layout) || Object.keys(layout).length)) continue;
      view.group.traverse((host: any) => {
        if (host.ignore) return true;
        const label = host.getTextContent();
        if (label && !label.disableLabelLayout) last.items.push(place(series, host, label, layout));
      });
    }
  }
  arrange(last.items, api.getWidth(), api.getHeight());
  const laidOut = new Set(last.items.map(item => item.series));
  for (const series of last.series) {
    const view = api.getViewOfSeriesModel(series);
    if (view) finish(series, view, laidOut.has(series));
  }
});
