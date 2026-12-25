// Chord diagrams: nodes share a ring and ribbons across it show what goes from one to another.
import { isString } from '../util/util.ts';
import { parsePercent } from '../util/number.ts';
import { getCircleLayout } from '../util/layout.ts';
import { defaultItemEmphasis } from '../model/compat.ts';
import { registerModel } from '../model/component.ts';
import { SeriesModel } from '../model/series.ts';
import { PRIORITY, registerChartView, registerLayout } from '../core/registry.ts';
import { enableHover, stateStyles } from '../core/states.ts';
import { ChartView } from '../core/view.ts';
import { nameValue } from '../component/tooltip-markup.ts';
import type { Graph, GraphEdge } from '../data/graph.ts';
import type { SeriesData } from '../data/series-data.ts';
import { filterItemsByLegend, LegendItems } from '../processor/basic.ts';
import { Group, Path } from '../render/element.ts';
import { normalizeArc } from '../render/path.ts';
import { LinearGradient, Sector } from '../render/shapes.ts';
import { Text } from '../render/text.ts';
import { sectorRadius } from '../label/sector.ts';
import { labelModels, setLabel } from '../label/style.ts';
import { asEdge, createGraph, focusOf } from './helper/graph-data.ts';

export class ChordSeriesModel extends SeriesModel {
  static type = 'series.chord';
  legendVisualProvider = new LegendItems(() => this.getData(), () => this.getRawData());
  getInitialData(option: any) {
    const nodes = option.data || option.nodes || [], edges = option.edges || option.links || [];
    defaultItemEmphasis(edges);
    return createGraph(nodes, edges, this, true, (_nodeData, edgeData) => { edgeData.wrapMethod('getItemModel', asEdge); }).data;
  }
  getGraph(): Graph { return this.getData().graph; }
  getEdgeData(): SeriesData { return this.getGraph().edgeData; }
  formatTooltip(dataIndex: number, _multipleSeries?: boolean, dataType?: string) {
    const { name, value } = this.getDataParams(dataIndex, dataType), data = this.getData();
    const ends = () => { const { node1, node2 } = data.graph.getEdgeByIndex(dataIndex); return [node1, node2].map((node: any) => data.getName(node.dataIndex)).join(' > '); };
    return nameValue({ name: dataType === 'edge' ? ends() : name, value, noValue: value == null });
  }
  getDataParams(dataIndex: number, dataType?: string) {
    const params = super.getDataParams(dataIndex, dataType);
    if (dataType === 'node') params.value ??= this.getGraph().getNodeByIndex(dataIndex).getLayout()?.value;
    return params;
  }
}
registerModel(ChordSeriesModel);
filterItemsByLegend('chord');

/** Gives angles below `least` what they lack, taken from the others in proportion to their size. */
function widen(spans: number[], ratios: number[], least: number) {
  let lacking = 0, spare = 0, wide = 0;
  for (const span of spans) {
    if (span < least) lacking += least - span;
    else { spare += span - least; wide += span; }
  }
  if (!lacking) return;
  if (lacking > spare) {
    const scale = lacking / spare;
    spans.forEach((span, i) => {
      if (span >= least) { spans[i] = span * scale; ratios[i] = scale; } else { spans[i] = least; ratios[i] = span / least; }
    });
  }
  const taken = (span: number) => Math.min(span / wide, 1), greedy = lacking <= spare && spans.some(span => span - taken(span) * lacking < least);
  let left = lacking;
  spans.forEach((span, i) => {
    if (left <= 0) return;
    if (span > least) {
      const take = Math.min(span - least, left, lacking * (greedy ? 1 : taken(span)));
      left -= take;
      spans[i] = span - take;
      ratios[i] = spans[i] / span;
    } else { spans[i] = least; ratios[i] = span ? least / span : 1; }
  });
}

registerLayout(PRIORITY.VISUAL.POST_CHART_LAYOUT, (ecModel: any, api: any) => {
  ecModel.eachSeriesByType('chord', (series: ChordSeriesModel) => {
    const data = series.getData(), edgeData = series.getEdgeData(), graph = series.getGraph(), count = data.count();
    if (!edgeData.count()) return;
    const { cx, cy, r, r0 } = getCircleLayout(series, api), radian = (key: string) => Math.max((series.get(key) || 0) * Math.PI / 180, 0), clockwise = series.get('clockwise'), turn = clockwise ? 1 : -1;
    const from = -series.get('startAngle') * Math.PI / 180, [start, end] = normalizeArc(from, from + Math.PI * 2, !clockwise), circle = Math.abs(end - start);
    const allZero = data.getSum('value') === 0 && edgeData.getSum('value') === 0, weigh = (edge: GraphEdge): number => allZero ? 1 : +edge.getValue() || 0;

    const values: number[] = new Array(count).fill(0);
    graph.eachEdge(edge => { for (const { dataIndex } of [edge.node1, edge.node2]) values[dataIndex] += weigh(edge); });
    let sum = 0, shown = 0, least = radian('minAngle'), gap = radian('padAngle');
    graph.eachNode(({ dataIndex: i }) => { const own = data.get('value', i) as number; if (own === own) values[i] = Math.max(own, values[i]); });
    for (const value of values) { sum += value; if (value > 0 || least) shown++; }
    if (!shown || !sum) return;
    if (gap * shown >= circle) gap = Math.max(0, (circle - least * shown) / shown);
    if ((gap + least) * shown >= circle) least = (circle - gap * shown) / shown;
    const unit = (circle - gap * shown) / sum, spans = values.map(value => value * unit), ratios: number[] = new Array(count).fill(1);
    if (least > 0) widen(spans, ratios, least);

    const reached: number[] = [];
    let angle = start;
    graph.eachNode(node => {
      const i = node.dataIndex, span = Math.max(spans[i], least);
      node.setLayout({ value: values[i], angle: spans[i], cx, cy, r0, r, startAngle: angle, endAngle: angle + span * turn, clockwise });
      reached[i] = angle;
      angle += (span + gap) * turn;
    });
    /** The next free part of a node's arc. */
    const dock = (i: number, span: number) => {
      const a = reached[i], b = reached[i] = a + span * ratios[i] * turn, at = (t: number) => [cx + r0 * Math.cos(t), cy + r0 * Math.sin(t)];
      return { a, b, from: at(a), to: at(b) };
    };
    graph.eachEdge(edge => {
      const value = weigh(edge), s = dock(edge.node1.dataIndex, value * unit), t = dock(edge.node2.dataIndex, value * unit);
      edge.setLayout({ s1: s.from, s2: s.to, sStartAngle: s.a, sEndAngle: s.b, t1: t.from, t2: t.to, tStartAngle: t.a, tEndAngle: t.b, cx, cy, r: r0, value, clockwise });
    });
  });
});

/** A ribbon from one part of the ring to another. */
class Ribbon extends Path {
  getDefaultShape() { return { s1: [0, 0], s2: [0, 0], sStartAngle: 0, sEndAngle: 0, t1: [0, 0], t2: [0, 0], tStartAngle: 0, tEndAngle: 0, cx: 0, cy: 0, r: 0, clockwise: true }; }
  buildPath(ctx: any, { s1, s2, sStartAngle, sEndAngle, t1, t2, tStartAngle, tEndAngle, cx, cy, r, clockwise }: any) {
    const inward = ([x, y]: number[]) => [(cx - x) * 0.7 + x, (cy - y) * 0.7 + y], across = (from: number[], to: number[]) => ctx.bezierCurveTo(...inward(from), ...inward(to), to[0], to[1]);
    ctx.moveTo(s1[0], s1[1]);
    ctx.arc(cx, cy, r, sStartAngle, sEndAngle, !clockwise);
    across(s2, t1);
    ctx.arc(cx, cy, r, tStartAngle, tEndAngle, !clockwise);
    across(t2, s1);
    ctx.closePath();
  }
}
Ribbon.prototype.type = 'chord-ribbon';

class ChordView extends ChartView {
  static type = 'chord';
  render(series: ChordSeriesModel, _ecModel: any, api: any) {
    const center = series.get('center'), main: any = new Group({ originX: parsePercent(center[0], api.getWidth()), originY: parsePercent(center[1], api.getHeight()) });
    main.key = 'main';
    main.enter = { scaleX: 0.01, scaleY: 0.01 };
    for (const el of [...this.pieces(series), ...this.ribbons(series)]) main.add(el);
    this.paint([main]);
  }
  private pieces(series: ChordSeriesModel): any[] {
    const data = series.getData(), keys = data.keys(), out: any[] = [];
    series.getGraph().eachNode(node => {
      const i = node.dataIndex, layout = node.getLayout();
      if (!layout || isNaN(layout.startAngle)) return;
      const { cx, cy, r0, r, startAngle, endAngle, clockwise } = layout, model = node.getModel(), style = node.getVisual('style'), emphasis = model.getModel('emphasis');
      const el: any = new Sector({ shape: { cx, cy, r0, r, startAngle, endAngle, clockwise, cornerRadius: sectorRadius(model.getModel('itemStyle'), layout) || 0 }, z2: 2 });
      el.useStyle(style);
      el.key = `node ${keys[i]}`;
      el.buildStates = () => stateStyles(el, model);

      const label: any = new Text(), models = labelModels(model), { normal } = models, outside = (normal.get('position') || 'outside') === 'outside', middle = (startAngle + endAngle) / 2, dx = Math.cos(middle), dy = Math.sin(middle);
      const away = outside ? r + (normal.get('distance') || 0) : (r + r0) / 2;
      el.setTextContent(label);
      setLabel(label, models, { labelFetcher: series, dataType: 'node', labelDataIndex: i, defaultText: model.get('name') ?? `${i}`, inheritColor: style.fill, defaultOpacity: style.opacity });
      el.setTextConfig({ inside: !outside });
      label.attr({
        x: dx * away + cx, y: dy * away + cy,
        style: outside ? { align: dx > 0 ? 'left' : 'right', verticalAlign: dy > 0 ? 'top' : 'bottom' } : { align: normal.get('align') || 'center', verticalAlign: normal.get('verticalAlign') || 'middle' },
      });
      enableHover(el, focusOf(node, emphasis.get('focus')), emphasis.get('blurScope'), emphasis.get('disabled'));
      data.setItemGraphicEl(i, el);
      out.push(el);
    });
    return out;
  }
  private ribbons(series: ChordSeriesModel): any[] {
    const data = series.getEdgeData(), keys = data.keys(), out: any[] = [];
    series.getGraph().eachEdge(edge => {
      const i = edge.dataIndex, layout = edge.getLayout();
      if (!layout || isNaN(layout.sStartAngle) || isNaN(layout.tStartAngle)) return;
      const { value, ...shape } = layout, model = edge.getModel(), emphasis = model.getModel('emphasis'), el: any = new Ribbon({ shape });
      el.useStyle(this.fill(edge, model.getModel('lineStyle').getLineStyle(), shape));
      el.key = `edge ${keys[i]}`;
      el.buildStates = () => stateStyles(el, model, 'lineStyle');
      enableHover(el, focusOf(edge, emphasis.get('focus')), emphasis.get('blurScope'), emphasis.get('disabled'));
      data.setItemGraphicEl(i, el);
      out.push(el);
    });
    return out;
  }
  /** Ribbons are filled with the colour of their line, or of the nodes they join. */
  private fill({ node1, node2 }: GraphEdge, style: any, { s1, s2, t1, t2 }: any) {
    const { stroke } = style, [from, to] = [node1, node2].map(node => node.getVisual('style') || {});
    if (stroke === 'source' || stroke === 'target') {
      const { fill, decal } = stroke === 'source' ? from : to;
      return { ...style, fill, decal };
    }
    if (stroke !== 'gradient') return { ...style, fill: stroke };
    if (!isString(from.fill) || !isString(to.fill)) return style;
    const fill = new LinearGradient((s1[0] + s2[0]) / 2, (s1[1] + s2[1]) / 2, (t1[0] + t2[0]) / 2, (t1[1] + t2[1]) / 2, [{ offset: 0, color: from.fill }, { offset: 1, color: to.fill }], true);
    return { ...style, fill };
  }
  remove() { this.paint([], null); }
}
registerChartView(ChordView);
