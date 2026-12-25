// Tree charts: a hierarchy drawn as nodes and links, whose branches fold.
import { isNumber } from '../util/util.ts';
import { parsePercent } from '../util/number.ts';
import { getLayoutRect, layoutReference } from '../util/layout.ts';
import { registerModel } from '../model/component.ts';
import { Model } from '../model/model.ts';
import { conditionFromPayload } from '../model/refer.ts';
import { SeriesModel } from '../model/series.ts';
import { registerAction, registerChartView, registerLayout, registerVisual } from '../core/registry.ts';
import { BLUR, ecData, setDefaultStates, stateStyles } from '../core/states.ts';
import { ChartView } from '../core/view.ts';
import { motionOf } from '../core/motion.ts';
import { nameValue } from '../component/tooltip-markup.ts';
import { bindRoam, registerRoam, RoamController } from '../component/roam.ts';
import { createView, type View } from '../coord/view.ts';
import { breadthFirst, createTree, treeFocus, treePath, type TreeNode } from '../data/tree.ts';
import { COLORS } from '../model/theme.ts';
import { Group, Path } from '../render/element.ts';
import { BezierCurve } from '../render/shapes.ts';
import { core, scratch } from '../wasm/core.ts';
import { sharing } from './helper/sharing.ts';
import { buildSymbol, groupSymbol, symbolScopes } from './helper/symbols.ts';

/** In radial trees `rawX` is the angle and `rawY` the distance from the middle. */
interface Place { x: number; y: number; rawX?: number; rawY?: number }

export class TreeSeriesModel extends SeriesModel {
  static type = 'series.tree';
  static layoutMode = 'box';
  layoutInfo: any;

  getInitialData(option: any) {
    const leaves = new Model(option.leaves || {}, this, this.ecModel), root = { name: option.name, children: option.data };
    const tree = createTree(root, this, {
      dress: data => data.wrapMethod('getItemModel', (model, i) => {
        const node = tree?.getNodeByDataIndex(i);
        return node && isOpen(node) ? model : new Model(model.option, leaves, this.ecModel);
      }),
    });
    const depth = option.expandAndCollapse && option.initialTreeDepth >= 0 ? option.initialTreeDepth : Infinity;
    for (const node of tree.nodes) node.isExpand = node.getRawItem()?.collapsed != null ? !node.getRawItem().collapsed : node.depth <= depth;
    return tree.data;
  }
  getOrient(): 'LR' | 'RL' | 'TB' | 'BT' { const orient = this.get('orient'); return orient === 'horizontal' ? 'LR' : orient === 'vertical' ? 'TB' : orient; }
  formatTooltip(dataIndex: number) {
    const { tree } = this.getData(), node = tree.getNodeByDataIndex(dataIndex), value = node.getValue();
    return nameValue({ name: node.getAncestors(true).slice(1).map((part: TreeNode) => part.name).join('.'), value, noValue: value == null || isNaN(value) });
  }
  getDataParams(dataIndex: number, dataType?: string) {
    const params = super.getDataParams(dataIndex, dataType), node = this.getData().tree.getNodeByDataIndex(dataIndex);
    params.treeAncestors = treePath(node, this);
    params.collapsed = !node.isExpand;
    return params;
  }
  ownView(): View { return this.coordinateSystem as any; }
}
Object.assign(TreeSeriesModel.prototype, { hasSymbolVisual: true, ignoreStyleOnData: true });
registerModel(TreeSeriesModel);

/** Whether children of a node are on screen; the others have the look of leaves. */
const isOpen = (node: TreeNode): boolean => node.children.length > 0 && node.isExpand;
const branches = (node: TreeNode) => node.isExpand ? node.children : [];
const polar = (angle: number, r: number) => ({ x: r * Math.sin(angle), y: -r * Math.cos(angle) });

registerLayout((ecModel: any, api: any) => {
  ecModel.eachSeriesByType('tree', (series: TreeSeriesModel) => {
    const { width, height } = series.layoutInfo = getLayoutRect(series.getBoxLayoutParams(), layoutReference(series, api).rect), root: TreeNode = series.getData().tree.root.children[0];
    if (!root) return;
    const radial = series.get('layout') === 'radial', { nodes, first, count } = breadthFirst(root, branches), across = new Map<TreeNode, number>();
    scratch(alloc => {
      const from = alloc('u32', first), counts = alloc('u32', count), x = alloc('f64', nodes.length), depth = alloc('f64', nodes.length);
      core().bc_tree(from.ptr, from.len, counts.ptr, counts.len, radial ? 1 : 0, x.ptr, x.len, depth.ptr, depth.len);
      const { view } = x;
      nodes.forEach((node, i) => { across.set(node, view[i]); });
    });
    // The outermost nodes stay half a step away from the edge, or from each other where a circle closes.
    let least = root, most = root, deepest = 1;
    const visit = (node: TreeNode) => {
      if (across.get(node) < across.get(least)) least = node;
      if (across.get(node) > across.get(most)) most = node;
      deepest = Math.max(deepest, node.depth);
      return !node.isExpand;
    };
    root.eachNode(visit);
    const margin = least === most ? 1 : (least.parentNode === most.parentNode ? 1 : 2) / (radial ? least.depth : 1) / 2, shift = margin - across.get(least), whole = across.get(most) + margin + shift;
    const orient = series.getOrient(), upright = orient === 'TB' || orient === 'BT', back = orient === 'RL' || orient === 'BT', length = radial ? Math.min(width, height) / 2 : upright ? height : width, step = length / (deepest - 1 || 1);
    for (const node of nodes) {
      const share = (across.get(node) + shift) / whole, along = (node.depth - 1) * step;
      if (radial) { const angle = share * Math.PI * 2; node.setLayout({ ...polar(angle, along), rawX: angle, rawY: along }); continue; }
      const reach = back ? length - along : along;
      node.setLayout(upright ? { x: share * width, y: reach } : { x: reach, y: share * height });
    }
  });
});

registerVisual((ecModel: any) => {
  ecModel.eachSeriesByType('tree', (series: TreeSeriesModel) => {
    const { tree } = series.getData();
    const data = series.getData(), styleOf = sharing(data, ['itemStyle'], model => model.getModel('itemStyle').getItemStyle(), i => isOpen(tree.getNodeByDataIndex(i)));
    for (const { dataIndex: i } of tree.nodes) if (i >= 0) Object.assign(data.ensureUniqueItemVisual(i, 'style'), styleOf(i));
  });
});

/** The link of a node to its parent. */
function curveShape(from: Place, to: Place, radial: boolean, upright: boolean, bend: number) {
  if (radial) {
    const a = polar(from.rawX, from.rawY), b = polar(from.rawX, from.rawY + (to.rawY - from.rawY) * bend), c = polar(to.rawX, to.rawY + (from.rawY - to.rawY) * bend), d = polar(to.rawX, to.rawY);
    return { x1: a.x, y1: a.y, cpx1: b.x, cpy1: b.y, cpx2: c.x, cpy2: c.y, x2: d.x, y2: d.y };
  }
  const { x: x1, y: y1 } = from, { x: x2, y: y2 } = to;
  return upright ? { x1, y1, x2, y2, cpx1: x1, cpy1: y1 + (y2 - y1) * bend, cpx2: x2, cpy2: y2 + (y1 - y2) * bend } : { x1, y1, x2, y2, cpx1: x1 + (x2 - x1) * bend, cpy1: y1, cpx2: x2 + (x1 - x2) * bend, cpy2: y2 };
}
/** The links of a node to its children, forking at right angles. */
class Fork extends Path {
  getDefaultStyle(): any { return { stroke: COLORS.neutral99, fill: null }; }
  getDefaultShape() { return { parentPoint: [], childPoints: [], orient: 'LR', forkPosition: '50%' }; }
  buildPath(ctx: any, { parentPoint: parent, childPoints: points, orient, forkPosition }: any) {
    const last = points.length - 1;
    ctx.moveTo(parent[0], parent[1]);
    if (last === 0) { ctx.lineTo(points[0][0], points[0][1]); return; }
    const upright = orient === 'TB' || orient === 'BT', along = upright ? 1 : 0, bar = parent[along] + (points[last][along] - parent[along]) * parsePercent(forkPosition, 1);
    const onBar = ([x, y]: number[]) => { if (upright) ctx.lineTo(x, bar); else ctx.lineTo(bar, y); };
    onBar(parent);
    points.forEach((point: number[], i: number) => {
      if (i === last) return;
      ctx.moveTo(point[0], point[1]);
      onBar(point);
      if (i === 0) { onBar(points[last]); ctx.lineTo(points[last][0], points[last][1]); }
    });
  }
}
Fork.prototype.type = 'tree-fork';

class TreeView extends ChartView {
  static type = 'tree';
  private controller: RoamController;
  private main: any;
  private box: { x: number; y: number; width: number; height: number };
  /** What is on screen, by node id. */
  private shown = new Map<string, { node: TreeNode; el: any; edge: any; place: Place }>();
  init(_ecModel: any, api: any) { this.controller = new RoamController(api.getZr()); }

  render(series: TreeSeriesModel, _ecModel: any, api: any) {
    const { layoutInfo } = series, radial = series.get('layout') === 'radial', main: any = this.main = new Group();
    const inner: any = new Group({ x: layoutInfo.x + (radial ? layoutInfo.width / 2 : 0), y: layoutInfo.y + (radial ? layoutInfo.height / 2 : 0) });
    main.key = 'main';
    inner.key = 'inner';
    main.add(inner);
    const view: any = series.coordinateSystem = createView(series, api, this.box = this.extentOf(series)) as any;
    view.place(main, 'overall');
    bindRoam(this.controller, series, api, {
      inside: (_e, x, y) => { const rect = this.group.getBoundingRect().clone(); rect.applyTransform(this.group.getComputedTransform()); return rect.contain(x, y); },
    });
    for (const el of this.elements(series, api, radial)) inner.add(el);
    // Nodes and links move at the pace of updates from the start; only the markers themselves appear.
    const motion = motionOf(series);
    this.paint([main], motion ? { ...motion, enter: el => (el.isGroup || el.isLink ? motion.update(el) : motion.enter(el)), leave: el => motion.update(el) } : null);
  }
  /** What the nodes cover; where they stand in one line, as wide as before. */
  private extentOf(series: TreeSeriesModel) {
    const { box } = this;
    let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
    for (const node of series.getData().tree.nodes) {
      const place = node.getLayout();
      if (!place) continue;
      x0 = Math.min(x0, place.x); x1 = Math.max(x1, place.x); y0 = Math.min(y0, place.y); y1 = Math.max(y1, place.y);
    }
    if (x0 === Infinity) return box || { x: 0, y: 0, width: 1, height: 1 };
    if (x0 === x1) [x0, x1] = box ? [box.x, box.x + box.width] : [x0 - 1, x1 + 1];
    if (y0 === y1) [y0, y1] = box ? [box.y, box.y + box.height] : [y0 - 1, y1 + 1];
    return { x: x0, y: y0, width: x1 - x0, height: y1 - y0 };
  }

  private elements(series: TreeSeriesModel, api: any, radial: boolean): any[] {
    const data = series.getData(), { tree } = data, before = this.shown, shown: typeof before = this.shown = new Map(), out: any[] = [], root = tree.root.children[0], levelOf = (i: number) => isOpen(tree.getNodeByDataIndex(i));
    const scopeOf = symbolScopes(data, levelOf), edgeOf = sharing(data, ['lineStyle', 'emphasis', 'blur', 'select'], (model: any) => ({ model, style: model.getModel('lineStyle').getLineStyle() }), levelOf);
    const scale = series.ownView().nodeScale(series), folds = series.get('expandAndCollapse') === true;
    if (root?.getLayout()) root.eachNode((node: TreeNode) => {
      const i = node.dataIndex, place: Place = node.getLayout(), key = node.getId(), old = before.get(key);
      // New nodes start where their parent does.
      const up = node === root ? null : node.parentNode, origin: Place = old ? { ...old.place, x: old.el.x, y: old.el.y } : up ? shown.get(up.getId()).el.placeBefore : place;
      const symbol = buildSymbol(data, i, place.x, place.y, scopeOf(i), { useNameLabel: true, innerColor: !node.isExpand && node.children.length ? node.getVisual('style').fill : COLORS.neutral00 });
      const el = groupSymbol(symbol, place.x, place.y);
      el.key = `node ${key}`;
      el.scaleX = el.scaleY = scale;
      el.enter = { x: origin.x, y: origin.y };
      el.placeBefore = origin;
      symbol.fadesLabel = true;
      if (radial) this.turnLabel(symbol, node, root, scopeOf(i).labels.normal);
      ecData(el).focus = treeFocus(node, ecData(el).focus);
      if (folds) el.on('click', () => { api.dispatchAction({ type: 'treeExpandAndCollapse', seriesId: series.id, dataIndex: node.dataIndex }); });
      data.setItemGraphicEl(i, el);
      out.push(el);
      const edge = this.edge(series, node, up, radial, edgeOf(i), origin, up && shown.get(up.getId()));
      if (edge) {
        edge.key = `edge ${key}`;
        out.push(edge);
        el.onHoverStateChange = (state: number) => { if (state !== BLUR && !(up && up.getGraphicEl()?.hoverState === BLUR)) edge.hoverState = state; };
      }
      shown.set(key, { node, el, edge, place });
      return !node.isExpand;
    });
    for (const [key, { node, el, edge }] of before) if (!shown.has(key)) this.foldInto(series, node, el, edge, radial);
    return out;
  }
  private edge(series: TreeSeriesModel, node: TreeNode, up: TreeNode, radial: boolean, { model, style }: { model: any; style: any }, origin: Place, parent: any): any {
    const shape = series.get('edgeShape'), place: Place = node.getLayout(), orient = series.getOrient(), upright = orient === 'TB' || orient === 'BT', bend = series.get(['lineStyle', 'curveness']);
    let edge: any;
    if (shape === 'curve' && up) {
      edge = new BezierCurve({ shape: curveShape(up.getLayout(), place, radial, upright, bend) });
      const start: Place = parent.el.placeBefore;
      edge.enter = { shape: curveShape(start, start, radial, upright, bend) };
    } else if (shape === 'polyline' && !radial && isOpen(node)) {
      const point = ({ x, y }: Place) => [x, y], at = point(place);
      edge = new Fork({ shape: { parentPoint: at, childPoints: node.children.map(child => point(child.getLayout())), orient, forkPosition: series.get('edgeForkPosition') } });
      edge.enter = { shape: { parentPoint: point(origin), childPoints: node.children.map(() => point(origin)) } };
    }
    if (!edge) return null;
    edge.useStyle({ ...style, strokeNoScale: true, fill: null });
    edge.isLink = true;
    edge.buildStates = () => stateStyles(edge, model, 'lineStyle');
    setDefaultStates(edge);
    return edge;
  }
  /** Nodes that go away move into the closest ancestor that stays. */
  private foldInto(series: TreeSeriesModel, node: TreeNode, el: any, edge: any, radial: boolean) {
    let up = node.parentNode;
    while (up?.parentNode && !this.shown.has(up.getId())) up = up.parentNode;
    const { place } = this.shown.get(up?.getId()) || {}, orient = series.getOrient();
    if (!place) return;
    el.leave = { x: place.x + 1, y: place.y + 1 };
    if (!edge) return;
    const shape = edge.type === 'tree-fork' ? { parentPoint: [place.x, place.y], childPoints: edge.shape.childPoints.map(() => [place.x, place.y]) } : curveShape(place, place, radial, orient === 'TB' || orient === 'BT', series.get(['lineStyle', 'curveness']));
    edge.leave = { shape, style: { opacity: 0 } };
  }
  /** Labels around a circle point away from its middle, those of inner nodes towards it. */
  private turnLabel(symbol: any, node: TreeNode, root: TreeNode, model: any) {
    const { x: cx, y: cy } = root.getLayout(), { x, y } = node.getLayout(), { children } = root, open = isOpen(node), rotate = model.get('rotate');
    let dx = x - cx, dy = y - cy, left: boolean;
    if (x === cx && node.isExpand && children.length) {
      const a = children[0].getLayout(), b = children[children.length - 1].getLayout();
      dx = (a.x + b.x) / 2 - cx;
      dy = (a.y + b.y) / 2 - cy;
      left = dx < 0;
    } else left = open ? dx > 0 : dx < 0;
    let angle = Math.atan2(dy, dx);
    if (angle < 0) angle += Math.PI * 2;
    if (x === cx && node.isExpand && children.length ? left : open ? !left : left) angle -= Math.PI;
    symbol.setTextConfig({ position: model.get('position') || (left ? 'left' : 'right'), rotation: isNumber(rotate) ? rotate * Math.PI / 180 : -angle, origin: 'center' });
    symbol.getTextContent()?.setStyle('verticalAlign', 'middle');
  }

  roamed(payload: any, series: TreeSeriesModel, api: any) {
    if (!this.main) return;
    const view = series.ownView();
    view.place(this.main, 'overall');
    if (payload.zoom == null) return;
    const scale = view.nodeScale(series);
    series.getData().eachItemGraphicEl((el: any) => { el.attr({ scaleX: scale, scaleY: scale }); });
    api.updateLabelLayout();
  }
  remove() { this.controller.disable(); this.main = null; this.shown.clear(); this.paint([], null); }
  dispose() { this.controller.dispose(); }
}
registerChartView(TreeView);
registerRoam('tree');
registerAction({ type: 'treeExpandAndCollapse', event: 'treeExpandAndCollapse', update: 'update' }, (payload: any, ecModel: any) => {
  ecModel.eachComponent(conditionFromPayload(payload, 'series', 'tree'), (series: TreeSeriesModel) => {
    const node = series.getData().tree.getNodeByDataIndex(payload.dataIndex);
    if (node) node.isExpand = !node.isExpand;
  });
});
