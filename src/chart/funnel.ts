// Funnel charts: a stack of trapezoids as wide as their values.
import { isFunction } from '../util/util.ts';
import { linearMap, parsePercent } from '../util/number.ts';
import { getLayoutRect, layoutReference } from '../util/layout.ts';
import { defaultEmphasis } from '../model/compat.ts';
import { registerModel } from '../model/component.ts';
import { createNamedData, SeriesModel } from '../model/series.ts';
import { registerChartView, registerLayout } from '../core/registry.ts';
import { enableHover, stateStyles } from '../core/states.ts';
import { ChartView } from '../core/view.ts';
import { filterItemsByLegend, LegendItems } from '../processor/basic.ts';
import { Point } from '../render/geom.ts';
import { Polygon } from '../render/shapes.ts';
import { Text } from '../render/text.ts';
import { setGuideLine } from '../label/line.ts';
import { labelModels, setLabel } from '../label/style.ts';

export class FunnelSeriesModel extends SeriesModel {
  static type = 'series.funnel';
  legendVisualProvider = new LegendItems(() => this.getData(), () => this.getRawData());
  init(option: any, parent: any, ecModel: any) {
    super.init(option, parent, ecModel);
    defaultEmphasis(option, 'labelLine', ['show']);
    const { labelLine, label, emphasis } = option;
    labelLine.show = labelLine.show && label.show;
    emphasis.labelLine.show = emphasis.labelLine.show && emphasis.label.show;
  }
  getInitialData() { return createNamedData(this); }
  getDataParams(dataIndex: number, dataType?: string) {
    const data = this.getData(), params = super.getDataParams(dataIndex, dataType), dim = data.mapDimension('value'), sum = data.getSum(dim);
    params.percent = sum ? +(data.get(dim, dataIndex) / sum * 100).toFixed(2) : 0;
    params.$vars.push('percent');
    return params;
  }
}

interface Placed { points: number[][]; label: { x: number; y: number; align: string; inside: boolean; line: number[][] } }

function layoutFunnel(series: any, api: any) {
  const data = series.getData(), dim = data.mapDimension('value'), count = data.count(), horizontal = series.get('orient') === 'horizontal';
  const view = getLayoutRect(series.getBoxLayoutParams(), layoutReference(series, api).rect);
  // `along` is where the items follow one another, `across` where their size shows.
  const [along, length, across, breadth] = horizontal ? [view.x, view.width, view.y, view.height] : [view.y, view.height, view.x, view.width];
  const sizes = [parsePercent(series.get('minSize'), breadth), parsePercent(series.get('maxSize'), breadth)], [lo, hi] = data.getDataExtent(dim);
  const range = [series.get('min') ?? Math.min(lo, 0), series.get('max') ?? hi], align = series.get('funnelAlign'), share = align === 'center' ? 0.5 : align === 'right' || align === 'bottom' ? 1 : 0;

  const sort = series.get('sort'), values: number[] = data.mapArray(dim, (value: number) => value), order = values.map((_, i) => i), ascending = sort === 'ascending';
  if (isFunction(sort)) order.sort(sort);
  else if (sort !== 'none') order.sort((a, b) => values[b] - values[a]);
  const sign = ascending ? -1 : 1, gap = sign * series.get('gap'), step = sign * (length - series.get('gap') * (count - 1)) / count;
  const edge = (i: number, at: number) => {
    const size = linearMap(values[i] || 0, range, sizes, true), from = across + (breadth - size) * share;
    return horizontal ? [[at, from], [at, from + size]] : [[from, at], [from + size, at]];
  };
  let at = ascending ? along + length : along;
  order.forEach((i, k) => {
    const item = data.getItemModel(i), own = item.get(['itemStyle', horizontal ? 'width' : 'height']);
    const size = own == null ? step : sign * parsePercent(own, length), points = [...edge(i, at), ...edge(order[k + 1], at + size).reverse()];
    at += size + gap;
    const layout: Placed = { points, label: placeLabel(points, item.get(['label', 'position']), item.get(['labelLine', 'length']), horizontal) };
    data.setItemLayout(i, layout);
  });
}

function placeLabel(points: number[][], position: any, length: number, horizontal: boolean): Placed['label'] {
  const [a, b, c, d] = points, middle = (p: number[], q: number[]) => [(p[0] + q[0]) / 2, (p[1] + q[1]) / 2];
  const inside = (x: number, y: number, align: string) => ({ x, y, align, inside: true, line: [[x, y], [x, y]] });
  if (position === 'insideLeft') { const [x, y] = middle(a, d); return inside(x + 5, y, 'left'); }
  if (position === 'insideRight') { const [x, y] = middle(b, c); return inside(x - 5, y, 'right'); }
  if (position === 'inner' || position === 'inside' || position === 'center') {
    const [x, y] = middle(middle(a, b), middle(c, d));
    return inside(x, y, 'center');
  }
  if (horizontal ? position === 'left' || position === 'right' : position === 'top' || position === 'bottom') position = horizontal ? 'bottom' : 'left';
  // The side the line starts from, and whether it goes back (left or up) or on (right or down).
  let from: number[], back = false;
  switch (position) {
    case 'left': case 'top': from = middle(d, a); back = true; break;
    case 'rightTop': from = horizontal ? d : b; back = horizontal; break;
    case 'rightBottom': from = c; break;
    case 'leftTop': from = horizontal ? a : [a[0], b[1]]; back = true; break;
    case 'leftBottom': from = horizontal ? b : [d[0], c[1]]; back = !horizontal; break;
    default: from = middle(b, c);
  }
  const reach = back ? -length : length, to = horizontal ? [from[0], from[1] + reach] : [from[0] + reach, from[1]], away = back ? -5 : 5;
  return {
    x: to[0] + (horizontal ? 0 : away), y: to[1] + (horizontal ? away : 0), align: horizontal ? 'center' : back ? 'right' : 'left', inside: false, line: [from.slice(), to],
  };
}

class FunnelView extends ChartView {
  static type = 'funnel';
  ignoreLabelLineUpdate = true;
  render(series: any) {
    const data = series.getData(), keys = data.keys(), out: any[] = [];
    for (let i = 0; i < data.count(); i++) {
      const { points, label: place } = data.getItemLayout(i) as Placed, model = data.getItemModel(i), style = data.getItemVisual(i, 'style'), emphasis = model.getModel('emphasis');
      const el: any = new Polygon({ shape: { points } });
      el.useStyle(style);
      Object.assign(el.style, { lineJoin: 'round', opacity: model.get(['itemStyle', 'opacity']) ?? 1 });
      el.key = keys[i];
      el.enter = { style: { opacity: 0 } };
      el.animateStyle = ['opacity'];
      el.buildStates = () => stateStyles(el, model);

      const label: any = new Text({ x: place.x, y: place.y, z2: 10 }), labels = labelModels(model);
      el.setTextContent(label);
      setLabel(label, labels, {
        labelFetcher: series, labelDataIndex: i, defaultOpacity: style.opacity, defaultText: data.getName(i), specified: { normal: { align: place.align, verticalAlign: 'middle' } },
      });
      const color = labels.normal.get('color') === 'inherit' ? style.fill : null;
      el.setTextConfig({ local: true, inside: place.inside, insideStroke: color, outsideFill: color });
      setGuideLine(el, labelModels(model, 'labelLine'), { stroke: style.fill });
      el.getTextGuideLine()?.setShape({ points: place.line });
      el.textGuideLineConfig = { ...el.textGuideLineConfig, anchor: new Point(place.line[0][0], place.line[0][1]) };
      enableHover(el, emphasis.get('focus'), emphasis.get('blurScope'), emphasis.get('disabled'));
      data.setItemGraphicEl(i, el);
      out.push(el);
    }
    this.paint(out);
  }
  remove() { this.paint([], null); }
}
registerModel(FunnelSeriesModel);
registerChartView(FunnelView);
filterItemsByLegend('funnel');
registerLayout((ecModel: any, api: any) => ecModel.eachSeriesByType('funnel', (series: any) => layoutFunnel(series, api)));
