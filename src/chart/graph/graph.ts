// Graph series: nodes joined by edges.
import { env } from '../../util/env.ts';
import { isString } from '../../util/util.ts';
import { getLayoutRect, applyPreserveAspect, layoutReference } from '../../util/layout.ts';
import { defaultEmphasis, defaultItemEmphasis } from '../../model/compat.ts';
import { registerModel } from '../../model/component.ts';
import { SeriesModel } from '../../model/series.ts';
import { PRIORITY, registerAction, registerChartView, registerCoordinateSystem, registerLayout, registerProcessor, registerVisual } from '../../core/registry.ts';
import { ecData } from '../../core/states.ts';
import { ChartView } from '../../core/view.ts';
import { nameValue } from '../../component/tooltip-markup.ts';
import { bindRoam, registerRoam, RoamController } from '../../component/roam.ts';
import type { Thumbnail } from '../../component/thumbnail.ts';
import { attach } from '../../coord/attach.ts';
import { createView, View } from '../../coord/view.ts';
import type { Graph, GraphEdge, GraphNode } from '../../data/graph.ts';
import { SeriesData } from '../../data/series-data.ts';
import { LegendItems } from '../../processor/basic.ts';
import { Group } from '../../render/element.ts';
import { createSymbol } from '../../render/symbol.ts';
import { asEdge, createGraph, EdgeModel, focusOf } from '../helper/graph-data.ts';
import { buildCloud, type Cloud } from '../helper/cloud.ts';
import { isCrowd, joinCrowd } from '../helper/crowd.ts';
import { buildLink, hasEnds, LinkPath, linkScope, linkScopes, linkShape, linkVisible, type LinkScope } from '../helper/link.ts';
import { buildStrands, linesFrom, type Strands } from '../helper/strands.ts';
import { buildSymbol, groupSymbol, symbolScopes, symbolShown, type SymbolScope } from '../helper/symbols.ts';
import { Curveness } from './curveness.ts';
import { Forces, layoutByPosition, layoutEdges, layoutInSystem, layoutOnCircle, nodeScaleOf, trimEdges } from './layout.ts';

export class GraphSeriesModel extends SeriesModel {
  static type = 'series.graph';
  static dependencies = ['grid', 'polar', 'geo', 'singleAxis', 'calendar'];
  categories: SeriesData;
  /** Set when edges between the same nodes keep apart by themselves. */
  curveness: Curveness;
  /** Where the simulation left the nodes, by id, so that an update goes on from there. */
  places: Map<string, number[]>;
  forces: Forces;
  /** Set while a thumbnail component shows this graph. */
  thumbnail: Thumbnail;
  legendVisualProvider = new LegendItems(() => this.categories, () => this.categories);

  mergeDefaultAndTheme(option: any, ecModel: any) {
    super.mergeDefaultAndTheme(option, ecModel);
    defaultEmphasis(option, 'edgeLabel', ['show']);
  }
  getInitialData(option: any) {
    const nodes = option.data || option.nodes || [], edges = option.edges || option.links || [];
    defaultItemEmphasis(edges);
    const categories = this.categories = new SeriesData(['value'], this);
    categories.initData((option.categories || []).map((category: any) => category.value != null ? category : { value: 0, ...category }));
    const graph = createGraph(nodes, edges, this, true, (nodeData, edgeData) => {
      nodeData.wrapMethod('getItemModel', model => {
        const category = this.categoryOf(model.getShallow('category', true));
        if (!(category >= 0)) return model;
        const between = categories.getItemModel(category);
        between.parentModel = model.parentModel;
        model.parentModel = between;
        return model;
      });
      edgeData.wrapMethod('getItemModel', asEdge);
    });
    this.curveness = option.autoCurveness ? new Curveness(option.autoCurveness, graph.edges) : null;
    return graph.data;
  }
  /** Items name their category or give its position. */
  categoryOf(category: any): number { return category == null ? -1 : isString(category) ? this.categories.indexOfName(category) : category < this.categories.count() ? category : -1; }
  getGraph(): Graph { return this.getData().graph; }
  getEdgeData(): SeriesData { return this.getGraph().edgeData; }
  getCategoriesData() { return this.categories; }
  formatTooltip(dataIndex: number, multipleSeries?: boolean, dataType?: string) {
    if (dataType !== 'edge') return super.formatTooltip(dataIndex, multipleSeries, dataType);
    const { value } = this.getDataParams(dataIndex, dataType), { node1, node2 } = this.getGraph().getEdgeByIndex(dataIndex), data = this.getData();
    return nameValue({ name: `${data.getName(node1.dataIndex)} > ${data.getName(node2.dataIndex)}`, value, noValue: value == null });
  }
  isAnimationEnabled() { return super.isAnimationEnabled() && !(this.get('layout') === 'force' && this.get(['force', 'layoutAnimation'])); }
  ownView(): View { const system: any = this.coordinateSystem; return system?.type === 'view' ? system : null; }
}
GraphSeriesModel.prototype.hasSymbolVisual = true;
registerModel(GraphSeriesModel);

registerProcessor((ecModel: any) => {
  const legends = ecModel.findComponents({ mainType: 'legend' });
  if (!legends.length) return;
  ecModel.eachSeriesByType('graph', (series: GraphSeriesModel) => {
    const { categories } = series, hidden = new Set<number>();
    categories.each((i: number) => { if (legends.some((legend: any) => !legend.isSelected(categories.getName(i)))) hidden.add(i); });
    if (!hidden.size) return;
    const data = series.getData();
    data.filterSelf((i: number) => !hidden.has(series.categoryOf(data.getRawDataItem(i)?.category)));
  });
});

registerCoordinateSystem('graphView', {
  dimensions: View.dimensions,
  create(ecModel: any, api: any) {
    const all: View[] = [];
    ecModel.eachSeriesByType('graph', (series: any) => {
      attach(series, 'view', () => {
        const data = series.getData();
        let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
        data.each((i: number) => {
          const model = data.getItemModel(i), x = +model.get('x'), y = +model.get('y');
          x0 = Math.min(x, x0);
          x1 = Math.max(x, x1);
          y0 = Math.min(y, y0);
          y1 = Math.max(y, y1);
        });
        if (x1 === x0) { x0 -= 1; x1 += 1; }
        if (y1 === y0) { y0 -= 1; y1 += 1; }
        const aspect = (x1 - x0) / (y1 - y0), rect = applyPreserveAspect(series, getLayoutRect({ ...series.getBoxLayoutParams(), aspect }, layoutReference(series, api).rect), aspect);
        const view = createView(series, api, isFinite(aspect) ? { x: x0, y: y0, width: x1 - x0, height: y1 - y0 } : rect, rect);
        all.push(view);
        return view;
      }, true);
    });
    return all;
  },
} as any);

const LOOKS = ['symbol', 'symbolSize', 'symbolKeepAspect'];
registerVisual((ecModel: any) => {
  const scope = {};
  ecModel.eachSeriesByType('graph', (series: GraphSeriesModel) => {
    const { categories } = series, data = series.getData();
    categories.each((i: number) => {
      const model = categories.getItemModel(i), style = model.getModel('itemStyle').getItemStyle();
      if (!style.fill) style.fill = series.getColorFromPalette(categories.getName(i), scope);
      categories.setItemVisual(i, 'style', style);
      for (const look of LOOKS) { const value = model.getShallow(look, true); if (value != null) categories.setItemVisual(i, look, value); }
    });
    if (!categories.count()) return;
    data.each((i: number) => {
      const category = series.categoryOf(data.getRawDataItem(i)?.category);
      if (category < 0) return;
      Object.assign(data.ensureUniqueItemVisual(i, 'style'), categories.getItemVisual(category, 'style'));
      for (const look of LOOKS) data.setItemVisual(i, look, categories.getItemVisual(category, look));
    });
  });
});

const pair = (value: any) => Array.isArray(value) ? value : [value, value], ENDS = ['from', 'to'];
/** Edges may take the colour of the node they come from or lead to, so they come last. */
registerVisual(PRIORITY.VISUAL.CHART_DATA_CUSTOM, (ecModel: any) => {
  ecModel.eachSeriesByType('graph', (series: GraphSeriesModel) => {
    const edges = series.getEdgeData(), graph = series.getGraph(), base = series.getModel('lineStyle').getLineStyle(), symbol = pair(series.get('edgeSymbol')), size = pair(series.get('edgeSymbolSize'));
    ENDS.forEach((end, k) => { edges.setVisual(`${end}Symbol`, symbol[k]); edges.setVisual(`${end}SymbolSize`, size[k]); });
    edges.setVisual('style', base);
    edges.each((i: number) => {
      const own = edges.getRawDataItem(i), { stroke } = own.lineStyle ? Object.assign(edges.ensureUniqueItemVisual(i, 'style'), edges.getItemModel(i).getModel('lineStyle').getLineStyle()) : base;
      if (stroke === 'source' || stroke === 'target') {
        const { node1, node2 } = graph.getEdgeByIndex(i);
        edges.ensureUniqueItemVisual(i, 'style').stroke = (stroke === 'source' ? node1 : node2).getVisual('style')?.fill;
      }
      const ownSymbol = pair(own.symbol), ownSize = pair(own.symbolSize);
      ENDS.forEach((end, k) => {
        if (ownSymbol[k]) edges.setItemVisual(i, `${end}Symbol`, ownSymbol[k]);
        if (ownSize[k]) edges.setItemVisual(i, `${end}SymbolSize`, ownSize[k]);
      });
    });
  });
});

registerLayout((ecModel: any) => {
  ecModel.eachSeriesByType('graph', (series: GraphSeriesModel) => {
    const layout = series.get('layout'), inSystem = series.coordinateSystem && !series.ownView();
    if (inSystem) layoutInSystem(series);
    else if (!layout || layout === 'none') layoutByPosition(series);
  });
});
/** The circle and the forces look at how big the symbols are, or at values, once those are known. */
registerLayout(PRIORITY.VISUAL.POST_CHART_LAYOUT, (ecModel: any) => {
  ecModel.eachSeriesByType('graph', (series: GraphSeriesModel) => {
    const layout = series.get('layout');
    series.forces = null;
    if (!series.ownView()) return;
    if (layout === 'circular') layoutOnCircle(series, 'symbolSize');
    if (layout !== 'force') return;
    const data = series.getData(), { places } = series;
    if (places) data.each((i: number) => { data.setItemLayout(i, places.get(data.getId(i)) || [NaN, NaN]); });
    else if (series.get(['force', 'initLayout']) === 'circular') layoutOnCircle(series, 'value');
    else layoutByPosition(series);
    series.places ||= new Map();
    series.forces = new Forces(series, series.places);
    series.forces.step();
  });
});

/** Where the nodes of a large graph are, one after the other. */
function spotsOf(data: SeriesData): Float32Array {
  const out = new Float32Array(data.count() * 2);
  for (let i = 0; i < data.count(); i++) {
    const place = data.getItemLayout(i);
    out[i * 2] = place ? place[0] : NaN;
    out[i * 2 + 1] = place ? place[1] : NaN;
  }
  return out;
}
/** What nodes are drawn with; those of a category that have no settings of their own share it. */
const nodeScopes = (series: GraphSeriesModel) => { const data = series.getData(); return symbolScopes(data, i => series.categoryOf(data.getRawDataItem(i)?.category)); };

class GraphView extends ChartView {
  static type = 'graph';
  /** Set when there are so many nodes, or edges, that they are drawn as one. */
  private nodeCrowd: { crowd: Cloud } = { crowd: null };
  private edgeCrowd: { crowd: Strands } = { crowd: null };
  private controller: RoamController;
  private main: any;
  private series: GraphSeriesModel;
  private timer: any;
  private moving = false;
  init(_ecModel: any, api: any) { this.controller = new RoamController(api.getZr()); }

  render(series: GraphSeriesModel, _ecModel: any, api: any) {
    this.series = series;
    this.rest();
    const view = series.ownView(), main: any = this.main = new Group();
    main.key = 'main';
    trimEdges(series);
    const cloud = this.cloud(series, api), strands = this.strands(series, api);
    for (const [key, children] of [['nodes', cloud || this.nodes(series)], ['edges', strands || this.edges(series)]] as [string, any[]][]) {
      const group: any = new Group();
      group.key = key;
      for (const child of children) group.add(child);
      main.add(group);
    }
    if (view) {
      view.place(main, 'overall');
      bindRoam(this.controller, series, api, { inside: (_e, x, y) => series.ownView().containPoint([x, y]) });
    } else this.controller.disable();
    this.paint([main]);
    joinCrowd(this.nodeCrowd, cloud?.[0]);
    joinCrowd(this.edgeCrowd, strands?.[0]);
    if (series.forces) this.run(); else this.summarize();
  }
  /** Draws the whole graph, without labels and at half the size of its nodes, for the thumbnail. */
  private summarize() {
    const { series } = this;
    if (!series.thumbnail || !series.ownView()) return;
    const data = series.getData(), picture: any = new Group();
    data.eachItemGraphicEl((el, i) => {
      const { scaleX: width, scaleY: height, style } = el.symbol, node = createSymbol(data.getItemVisual(i, 'symbol') || 'circle', el.x - width / 2, el.y - height / 2, width, height);
      if (node.type === 'image') node.setStyle({ opacity: style.opacity }); else node.useStyle({ ...style });
      picture.add(node);
    });
    series.getEdgeData().eachItemGraphicEl(({ line }) => picture.add(new LinkPath({ shape: { ...line.shape }, style: { ...line.style } })));
    series.thumbnail.show(picture);
  }
  /** Many nodes, or edges, as one element; null if there are only a few, or if they have more to them than one shape. */
  private cloud(series: GraphSeriesModel, api: any): Cloud[] {
    const data = series.getData(), { categories } = series, scopeOf = nodeScopes(series);
    // Labels and states that only some categories have are not for a crowd.
    for (let i = 0; i < categories.count(); i++) if (categories.hasOwn(i, ['label', 'emphasis', 'blur', 'select'])) return null;
    return series.thumbnail ? null : buildCloud(series, spotsOf(data), { scale: nodeScaleOf(series), make: i => this.node(series, i, scopeOf(i), true) }, api);
  }
  private strands(series: GraphSeriesModel, api: any): Strands[] {
    const data = series.getEdgeData(), scopeOf = linkScopes(data), { focus, blurScope, disabled, styles } = linkScope(new EdgeModel({}, series, series.ecModel));
    if (series.thumbnail || !isCrowd(series, api, data, 'edgeLabel') || hasEnds(data)) return null;
    return buildStrands(series, linesFrom(data), { make: i => this.edge(series, i, scopeOf(i)), states: styles, focus, blurScope, disabled }, 0, data);
  }
  private nodes(series: GraphSeriesModel): any[] {
    const data = series.getData(), keys = data.keys(), scopeOf = nodeScopes(series), out: any[] = [];
    series.getGraph().eachNode(({ dataIndex: i }) => {
      const el = this.node(series, i, scopeOf(i));
      if (!el) return;
      el.key = keys[i];
      data.setItemGraphicEl(i, el);
      out.push(el);
    });
    return out;
  }
  private node(series: GraphSeriesModel, i: number, scope: SymbolScope, still?: boolean): any {
    const data = series.getData(), node = series.getGraph().getNodeByIndex(i), place = node.getLayout();
    if (!place || !symbolShown(data, i, place[0], place[1], {})) return null;
    const model = node.getModel(), symbol = buildSymbol(data, i, place[0], place[1], scope, { still }), el = groupSymbol(symbol, place[0], place[1]);
    el.scaleX = el.scaleY = nodeScaleOf(series);
    ecData(el).focus = focusOf(node, ecData(el).focus);
    if (series.get('layout') === 'circular' && series.get(['circular', 'rotateLabel'])) turnLabel(symbol, place, data.getLayout('cx') as any, data.getLayout('cy') as any);
    else symbol.setTextConfig({ rotation: (model.get(['label', 'rotate']) || 0) * Math.PI / 180 });
    if (model.get('draggable')) {
      el.draggable = true;
      if (!model.get('cursor')) symbol.cursor = 'move';
      el.on('drag', (e: any) => { this.drag(node, el, e); });
      el.on('dragend', () => { if (series.forces) series.forces.release(node.dataIndex); else this.summarize(); });
    }
    return el;
  }
  private edges(series: GraphSeriesModel): any[] {
    const data = series.getEdgeData(), keys = data.keys(), scopeOf = linkScopes(data), out: any[] = [];
    series.getGraph().eachEdge(({ dataIndex: i }) => {
      if (!linkVisible(data.getItemLayout(i))) return;
      const link = this.edge(series, i, scopeOf(i));
      link.key = keys[i];
      data.setItemGraphicEl(i, link);
      out.push(link);
    });
    return out;
  }
  private edge(series: GraphSeriesModel, i: number, scope: LinkScope): any {
    const link = buildLink(series.getEdgeData(), i, scope);
    ecData(link).focus = focusOf(series.getGraph().getEdgeByIndex(i), ecData(link).focus);
    return link;
  }

  private drag(node: GraphNode, el: any, { offsetX, offsetY }: any) {
    const { series } = this, data = series.getData(), i = node.dataIndex, layout = series.get('layout'), { forces } = series;
    data.setItemLayout(i, [el.x, el.y]);
    if (forces) {
      forces.warmUp();
      forces.hold(i);
      if (!this.moving) this.run();
      return;
    }
    if (layout === 'circular') {
      node.setLayout({ fixed: true }, true);
      layoutOnCircle(series, 'symbolSize', node, [offsetX, offsetY]);
      if (series.get(['circular', 'rotateLabel'])) turnLabel(el.symbol, node.getLayout(), data.getLayout('cx') as any, data.getLayout('cy') as any);
    } else layoutEdges(series);
    this.follow();
  }
  /** Runs the simulation, step by step before the eyes of the reader unless told not to. */
  private run() {
    const { series } = this, { forces } = series;
    if (!series.get(['force', 'layoutAnimation']) || env.node || series.ecModel.ssr) {
      forces.step(100000);
      this.follow();
      this.summarize();
      return;
    }
    let first = true;
    const tick = () => {
      this.moving = !forces.step();
      this.follow();
      if (first || !this.moving) this.summarize();
      first = false;
      if (this.moving) this.timer = setTimeout(tick, 16);
    };
    tick();
  }
  private rest() {
    clearTimeout(this.timer);
    this.moving = false;
  }
  /** Moves what is drawn to where the layout now has it. */
  private follow() {
    const { series } = this;
    trimEdges(series);
    this.nodeCrowd.crowd?.place(spotsOf(series.getData()), nodeScaleOf(series));
    series.getGraph().eachNode((node: GraphNode) => {
      const el = node.getGraphicEl(), place = node.getLayout();
      if (el && place) { el.x = place[0]; el.y = place[1]; el.markRedraw(); }
    });
    this.followEdges();
  }
  private followEdges() {
    const { series } = this;
    this.edgeCrowd.crowd?.place(linesFrom(series.getEdgeData()));
    series.getGraph().eachEdge((edge: GraphEdge) => {
      const link = edge.getGraphicEl();
      if (!link) return;
      const { percent, ...shape } = linkShape(edge.getLayout());
      link.line.setShape(shape);
    });
  }
  roamed(payload: any, series: GraphSeriesModel, api: any) {
    if (!this.main) return;
    series.ownView().place(this.main, 'overall');
    series.thumbnail?.follow();
    if (payload.zoom == null) return;
    const scale = nodeScaleOf(series);
    series.getData().eachItemGraphicEl((el: any) => { el.attr({ scaleX: scale, scaleY: scale }); });
    this.nodeCrowd.crowd?.resize(scale);
    if (!this.edgeCrowd.crowd) {
      trimEdges(series);
      this.followEdges();
    }
    api.updateLabelLayout();
  }
  remove() {
    this.rest();
    this.controller.disable();
    this.main = this.nodeCrowd.crowd = this.edgeCrowd.crowd = null;
    this.paint([]);
  }
  dispose() { this.rest(); this.controller.dispose(); }
}
registerChartView(GraphView);
registerRoam('graph');
for (const type of ['focusNodeAdjacency', 'unfocusNodeAdjacency']) registerAction({ type, event: type, update: `series:${type}` }, () => {});

/** Labels around a circle point away from its middle. */
function turnLabel(symbol: any, [x, y]: number[], cx: number, cy: number) {
  const left = x < cx, angle = (Math.atan2(y - cy, x - cx) + Math.PI * 2) % (Math.PI * 2) - (left ? Math.PI : 0), position = left ? 'left' : 'right';
  symbol.setTextConfig({ rotation: -angle, position, origin: 'center' });
  const build = symbol.buildStates, dress = () => { const emphasis = symbol.ensureState('emphasis'); emphasis.textConfig = { ...emphasis.textConfig, position }; };
  if (build) symbol.buildStates = () => { build(); dress(); }; else dress();
}
