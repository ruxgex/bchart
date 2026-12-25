// Sankey diagrams: bands as wide as what flows between nodes that stand in columns.
import { isObject, isString, logError, retrieve3 } from '../util/util.ts';
import { getLayoutRect, layoutReference } from '../util/layout.ts';
import { registerModel } from '../model/component.ts';
import { Model } from '../model/model.ts';
import { conditionFromPayload } from '../model/refer.ts';
import { SeriesModel } from '../model/series.ts';
import { registerAction, registerChartView, registerLayout, registerVisual } from '../core/registry.ts';
import { enableHover, stateStyles } from '../core/states.ts';
import { ChartView } from '../core/view.ts';
import { nameValue } from '../component/tooltip-markup.ts';
import { bindRoam, registerRoam, RoamController } from '../component/roam.ts';
import { createView, type View } from '../coord/view.ts';
import type { Graph, GraphEdge, GraphNode } from '../data/graph.ts';
import type { SeriesData } from '../data/series-data.ts';
import { Group, Path } from '../render/element.ts';
import { LinearGradient, Rect } from '../render/shapes.ts';
import { labelModels, setLabel } from '../label/style.ts';
import { VisualMapping } from '../visual/mapping.ts';
import { core, scratch } from '../wasm/core.ts';
import { openFromLeft } from './helper/clip.ts';
import { createGraph, focusOf } from './helper/graph-data.ts';
import { sharing } from './helper/sharing.ts';

export class SankeySeriesModel extends SeriesModel {
  static type = 'series.sankey';
  static layoutMode = 'box';
  /** Settings for the nodes of one column and the bands that leave it. */
  levelModels: Model[];
  layoutInfo: any;
  private nodes: any[];

  getInitialData(option: any) {
    // Dragged nodes are replaced in this copy, so the data the user handed over stays as it is.
    const key = option.data ? 'data' : 'nodes', nodes = this.nodes = option[key] = (option[key] || []).slice(), levels: Model[] = this.levelModels = [];
    for (const level of option.levels || []) {
      if (level.depth >= 0) levels[level.depth] = new Model(level, this, this.ecModel);
      else logError('levels[i].depth is mandatory and should be natural number');
    }
    const inLevel = (model: any, depth: number) => levels[depth] ? new Model(model.option, levels[depth], this.ecModel) : model;
    return createGraph(nodes, option.edges || option.links || [], this, true, (nodeData, edgeData) => {
      nodeData.wrapMethod('getItemModel', (model, i) => inLevel(model, this.getData().getItemLayout(i)?.depth));
      edgeData.wrapMethod('getItemModel', (model, i) => inLevel(model, this.getGraph().getEdgeByIndex(i).node1.getLayout()?.depth));
    }).data;
  }
  /** Remembers where a node was dragged to, as parts of the size of the diagram. */
  setNodePosition(rawIndex: number, [localX, localY]: number[]) { if (isObject(this.nodes[rawIndex])) this.nodes[rawIndex] = { ...this.nodes[rawIndex], localX, localY }; }
  getGraph(): Graph { return this.getData().graph; }
  getEdgeData(): SeriesData { return this.getGraph().edgeData; }
  formatTooltip(dataIndex: number, _multipleSeries?: boolean, dataType?: string) {
    const { value, name, data } = this.getDataParams(dataIndex, dataType);
    return nameValue({ name: dataType === 'edge' ? `${data.source} -- ${data.target}` : name, value, noValue: value == null || isNaN(value) });
  }
  getDataParams(dataIndex: number, dataType?: string) {
    const params = super.getDataParams(dataIndex, dataType);
    if (params.value == null && dataType === 'node') params.value = this.getGraph().getNodeByIndex(dataIndex).getLayout()?.value;
    return params;
  }
  ownView(): View { return this.coordinateSystem as any; }
}
registerModel(SankeySeriesModel);

const ALIGN: Record<string, number> = { left: 0, right: 1, justify: 2 };
registerLayout((ecModel: any, api: any) => {
  ecModel.eachSeriesByType('sankey', (series: SankeySeriesModel) => {
    const { width, height } = series.layoutInfo = getLayoutRect(series.getBoxLayoutParams(), layoutReference(series, api).rect), { nodes, edges } = series.getGraph();
    const thickness = series.get('nodeWidth'), vertical = series.get('orient') === 'vertical', n = nodes.length, m = edges.length;
    if (!n) return;
    scratch(alloc => {
      const value = alloc('f64', edges.map(edge => +edge.getValue())), own = alloc('f64', nodes.map(node => +node.getValue() || 0)), size = alloc('f64', own.view.slice());
      const fixed = alloc('f64', nodes.map(node => { const { depth } = Object(series.getData().getRawDataItem(node.dataIndex)); return depth >= 0 && depth != null ? depth : NaN; }));
      const from = alloc('u32', edges.map(edge => edge.node1.index)), to = alloc('u32', edges.map(edge => edge.node2.index));
      const depth = alloc('f64', n), along = alloc('f64', n), band = alloc('f64', m), sy = alloc('f64', m), ty = alloc('f64', m);
      const layers = core().bc_sankey(
        from.ptr, m, to.ptr, m, value.ptr, m, size.ptr, n, fixed.ptr, n, vertical ? width : height, series.get('nodeGap'), series.get('layoutIterations'),
        ALIGN[series.get('nodeAlign')] ?? 0, series.get('sort') === null ? 0 : 1, depth.ptr, n, along.ptr, n, band.ptr, m, sy.ptr, m, ty.ptr, m);
      if (!layers) { logError('Sankey is a DAG, the original data has cycle!'); return; }
      const totals = own.view.slice(), out = new Float64Array(n), into = new Float64Array(n), step = layers > 1 ? ((vertical ? height : width) - thickness) / (layers - 1) : 0;
      value.view.forEach((v, i) => { if (v === v) { out[from.view[i]] += v; into[to.view[i]] += v; } });
      nodes.forEach((node, i) => {
        const place = depth.view[i] * step, at = along.view[i], length = size.view[i], common = { value: Math.max(totals[i], out[i], into[i]), depth: depth.view[i] };
        node.setLayout(vertical ? { ...common, x: at, y: place, dx: length, dy: thickness } : { ...common, x: place, y: at, dx: thickness, dy: length });
      });
      edges.forEach((edge, i) => { edge.setLayout({ dy: band.view[i], sy: sy.view[i], ty: ty.view[i] }); });
    });
  });
});

registerVisual((ecModel: any) => {
  ecModel.eachSeriesByType('sankey', (series: SankeySeriesModel) => {
    const { nodes, edges } = series.getGraph(), values = nodes.map(node => node.getLayout()?.value ?? 0);
    const mapping = new VisualMapping({ type: 'color', mappingMethod: 'linear', dataExtent: [Math.min(...values), Math.max(...values)], visual: series.get('color') });
    nodes.forEach((node, i) => {
      const color = node.getModel().get(['itemStyle', 'color']) ?? mapping.map(values[i]);
      node.setVisual('color', color);
      node.setVisual('style', { fill: color });
    });
    for (const edge of edges) edge.setVisual('style', edge.getModel().get('lineStyle'));
  });
});

/** A band between two nodes. */
class SankeyPath extends Path {
  getDefaultShape() { return { x1: 0, y1: 0, x2: 0, y2: 0, cpx1: 0, cpy1: 0, cpx2: 0, cpy2: 0, extent: 0, orient: 'horizontal' }; }
  buildPath(ctx: any, { x1, y1, x2, y2, cpx1, cpy1, cpx2, cpy2, extent, orient }: any) {
    const [dx, dy] = orient === 'vertical' ? [extent, 0] : [0, extent];
    ctx.moveTo(x1, y1);
    ctx.bezierCurveTo(cpx1, cpy1, cpx2, cpy2, x2, y2);
    ctx.lineTo(x2 + dx, y2 + dy);
    ctx.bezierCurveTo(cpx2 + dx, cpy2 + dy, cpx1 + dx, cpy1 + dy, x1 + dx, y1 + dy);
    ctx.closePath();
  }
}
SankeyPath.prototype.type = 'sankey-band';

/** The look of a band, whose colour may come from the nodes at its ends. */
function bandStyle(own: any, vertical: boolean, { node1, node2 }: GraphEdge) {
  const style = { ...own }, { fill } = style;
  if (fill === 'source' || fill === 'target') {
    const node = fill === 'source' ? node1 : node2;
    style.fill = node.getVisual('color');
    style.decal = node.getVisual('style').decal;
  } else if (fill === 'gradient') {
    const from = node1.getVisual('color'), to = node2.getVisual('color');
    if (isString(from) && isString(to)) style.fill = new LinearGradient(0, 0, +!vertical, +vertical, [{ color: from, offset: 0 }, { color: to, offset: 1 }]);
  }
  return style;
}

/** What nodes and bands have in common with others of their column. */
function partScope(model: any) {
  const emphasis = model.getModel('emphasis');
  return { model, focus: emphasis.get('focus'), blurScope: emphasis.get('blurScope'), disabled: emphasis.get('disabled') };
}
const nodeScope = (model: any) => ({ ...partScope(model), style: model.getModel('itemStyle').getItemStyle(), radius: model.get(['itemStyle', 'borderRadius']) || 0, labels: labelModels(model), draggable: model.get('draggable') });
const bandScope = (model: any) => ({ ...partScope(model), style: model.getModel('lineStyle').getItemStyle(), bend: model.get(['lineStyle', 'curveness']), labels: labelModels(model, 'edgeLabel') });

class SankeyView extends ChartView {
  static type = 'sankey';
  private controller: RoamController;
  private main: any;
  init(_ecModel: any, api: any) { this.controller = new RoamController(api.getZr()); }

  render(series: SankeySeriesModel, _ecModel: any, api: any, payload: any) {
    const { x, y, width, height } = series.layoutInfo, main: any = this.main = new Group(), inner: any = new Group({ x, y }), view = series.coordinateSystem = createView(series, api, { x, y, width, height }) as any;
    main.key = 'main';
    inner.key = 'inner';
    main.add(inner);
    series.getGraph().eachNode(node => { if (node.getLayout()) node.setLayout({ at: this.placeOf(node, series) }, true); });
    for (const el of this.bands(series)) inner.add(el);
    for (const el of this.nodes(series, api)) inner.add(el);
    view.place(main, 'overall');
    bindRoam(this.controller, series, api, {
      inside: (_e, px, py) => { const rect = inner.getBoundingRect().clone(); rect.applyTransform(inner.getComputedTransform()); return rect.contain(px, py); },
    });
    inner.enter = openFromLeft(inner, 10);
    this.paint([main], payload?.type === 'dragNode' ? null : undefined);
  }
  /** Where a node is: where the layout has put it, or the user. */
  private placeOf(node: GraphNode, { layoutInfo }: SankeySeriesModel): number[] {
    const { x, y } = node.getLayout(), model = node.getModel(), localX = model.get('localX'), localY = model.get('localY');
    return [localX != null ? localX * layoutInfo.width : x, localY != null ? localY * layoutInfo.height : y];
  }
  private bands(series: SankeySeriesModel): any[] {
    const data = series.getEdgeData(), keys = data.keys(), vertical = series.get('orient') === 'vertical', out: any[] = [];
    const scopeOf = sharing(data, ['lineStyle', 'edgeLabel', 'emphasis', 'blur', 'select'], bandScope, i => series.getGraph().getEdgeByIndex(i).node1.getLayout()?.depth);
    series.getGraph().eachEdge(edge => {
      const i = edge.dataIndex, { dy, sy, ty } = edge.getLayout() || {};
      if (dy == null) return;
      const { model, style, bend, labels, focus, blurScope, disabled } = scopeOf(i), from = edge.node1.getLayout(), to = edge.node2.getLayout(), mix = (a: number, b: number) => a * (1 - bend) + b * bend;
      let [x1, y1] = from.at, [x2, y2] = to.at;
      if (vertical) { x1 += sy; y1 += from.dy; x2 += ty; } else { x1 += from.dx; y1 += sy; y2 += ty; }
      const middle = vertical ? { cpx1: x1, cpy1: mix(y1, y2), cpx2: x2, cpy2: mix(y2, y1) } : { cpx1: mix(x1, x2), cpy1: y1, cpx2: mix(x2, x1), cpy2: y2 };
      const el: any = new SankeyPath({ shape: { x1, y1, x2, y2, ...middle, extent: Math.max(1, dy), orient: vertical ? 'vertical' : 'horizontal' } });
      el.useStyle(bandStyle(style, vertical, edge));
      el.key = `edge ${keys[i]}`;
      el.buildStates = () => stateStyles(el, model, 'lineStyle', state => bandStyle(state.getItemStyle(), vertical, edge));
      const text = `${data.getRawDataItem(i).value}`;
      setLabel(el, labels, {
        labelDataIndex: i, defaultText: text,
        labelFetcher: {
          getFormattedLabel: (at: number, state: any, _type: any, dim: any, formatter: any, extra: any) => series.getFormattedLabel(at, state, 'edge', dim, retrieve3(formatter, labels.normal.get('formatter'), text), extra),
        },
      });
      el.setTextConfig({ position: 'inside' });
      enableHover(el, focusOf(edge, focus), blurScope, disabled);
      data.setItemGraphicEl(i, el);
      out.push(el);
    });
    return out;
  }
  private nodes(series: SankeySeriesModel, api: any): any[] {
    const data = series.getData(), keys = data.keys(), { width, height } = series.layoutInfo, out: any[] = [];
    const scopeOf = sharing(data, ['itemStyle', 'label', 'draggable', 'emphasis', 'blur', 'select'], nodeScope, i => data.getItemLayout(i)?.depth);
    series.getGraph().eachNode(node => {
      const i = node.dataIndex, layout = node.getLayout();
      if (!layout) return;
      const { model, style, radius, labels, draggable, focus, blurScope, disabled } = scopeOf(i), { at: [x, y], dx, dy } = layout, el: any = new Rect({ shape: { x, y, width: dx, height: dy, r: radius }, z2: 10 });
      el.useStyle({ ...style, fill: node.getVisual('color'), decal: node.getVisual('style').decal });
      el.key = `node ${keys[i]}`;
      el.buildStates = () => stateStyles(el, model);
      el.disableLabelAnimation = true;
      setLabel(el, labels, { labelFetcher: series, dataType: 'node', labelDataIndex: i, defaultText: node.id });
      enableHover(el, focusOf(node, focus), blurScope, disabled);
      if (draggable) {
        el.draggable = true;
        el.cursor = 'move';
        el.drift = (moveX: number, moveY: number) => {
          const { scaleX, scaleY } = series.ownView().overall, { shape } = el;
          shape.x += moveX / scaleX;
          shape.y += moveY / scaleY;
          el.dirtyShape();
          api.dispatchAction({ type: 'dragNode', seriesId: series.id, dataIndex: node.getRawIndex(), localX: shape.x / width, localY: shape.y / height });
        };
      }
      data.setItemGraphicEl(i, el);
      out.push(el);
    });
    return out;
  }
  roamed(_payload: any, series: SankeySeriesModel) { if (this.main) series.ownView().place(this.main, 'overall'); }
  remove() { this.controller.disable(); this.main = null; this.paint([], null); }
  dispose() { this.controller.dispose(); }
}
registerChartView(SankeyView);
registerRoam('sankey');
registerAction({ type: 'dragNode', event: 'dragnode', update: 'update' }, (payload: any, ecModel: any) => {
  ecModel.eachComponent(conditionFromPayload(payload, 'series', 'sankey'), (series: SankeySeriesModel) => { series.setNodePosition(payload.dataIndex, [payload.localX, payload.localY]); });
});
