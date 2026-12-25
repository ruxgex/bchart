// Where the tiles go. The squarifying itself is done by the core, for the whole tree at once.
import { MAX_SAFE_INTEGER } from '../../util/number.ts';
import { getLayoutRect, layoutReference } from '../../util/layout.ts';
import { conditionFromPayload } from '../../model/refer.ts';
import { registerLayout } from '../../core/registry.ts';
import { limitZoom } from '../../coord/view.ts';
import { breadthFirst, targetNode, type TreeNode } from '../../data/tree.ts';
import { BoundingRect } from '../../render/geom.ts';
import { core, scratch } from '../../wasm/core.ts';
import type { TreemapSeriesModel } from './model.ts';

/** Relative to the tile of the parent. */
export interface TileLayout {
  x: number; y: number; width: number; height: number;
  borderWidth: number;
  /** The space above the children: the border, or the header if that is taller. */
  upperHeight: number; upperLabelHeight: number;
  /** Has children that `leafDepth` keeps out of sight. */
  isLeafRoot: boolean;
  isInView?: boolean; isAboveViewRoot?: boolean;
  /** Outside the canvas. */
  invisible?: boolean;
}
interface Size { width: number; height: number }

export const ZOOMING = ['treemapZoomToNode', 'treemapRootToNode'];
/** The treemaps an action is about; all of them unless it names some. */
export const isMeant = (payload: any, series: any): boolean => !payload || series.ecModel.findComponents(conditionFromPayload(payload, 'series', 'treemap')).includes(series);
export const zoomOf = (box: Size, now: Size): number => now.width / box.width || now.height / box.height || 1;
export const clampZoom = (zoom: number, series: TreemapSeriesModel) => limitZoom(zoom, series.get('scaleLimit', true));

const headerOf = (model: any): number => (model.get(['upperLabel', 'show']) ? model.get(['upperLabel', 'height']) : 0);
const settingsOf = (model: any) => [model.get(['itemStyle', 'borderWidth']) || 0, model.get(['itemStyle', 'gapWidth']) || 0, headerOf(model), model.get('visibleMin') ?? 0, model.get('childrenVisibleMin') ?? NaN];

/** How much larger everything gets when a node is to cover `zoomToNodeRatio` of the chart. */
function zoomForNode(series: TreemapSeriesModel, node: TreeNode, { width, height }: Size): number {
  if (!node || node === series.getViewRoot()) return 1;
  const whole = width * height;
  let area = whole * series.get('zoomToNodeRatio');
  for (let parent = node.parentNode; parent; node = parent, parent = node.parentNode) {
    let sum = 0;
    for (const child of parent.children) sum += child.getValue();
    const value = node.getValue();
    if (!value) return 1;
    const [border, , header] = settingsOf(parent.getModel());
    area *= sum / value;
    area = Math.min(area + 4 * border * border + (3 * border + Math.max(border, header)) * Math.sqrt(area), MAX_SAFE_INTEGER);
  }
  return Math.sqrt(Math.max(area, whole) / whole);
}

type Order = 'asc' | 'desc' | null;
const orderOf = (sort: any): Order => (sort === 'asc' ? 'asc' : sort ? 'desc' : null);
function sorted(nodes: TreeNode[], order: Order): TreeNode[] {
  if (!order || nodes.length < 2) return nodes;
  const sign = order === 'asc' ? 1 : -1, keyed = nodes.map((node, i) => ({ node, i, value: node.getValue() }));
  return keyed.sort((a, b) => (a.value - b.value || a.i - b.i) * sign).map(item => item.node);
}

/** Lays out the view root and what is below it, in a rectangle of the given size. */
function squarify(series: TreemapSeriesModel, root: TreeNode, { width, height }: Size, order: Order) {
  const { nodes, first, count } = breadthFirst(root, node => node.children), n = nodes.length, leafDepth = series.get('leafDepth'), byDepth: number[][] = [];
  // Border, gap, header and the two thresholds; nodes without options of their own share those of their level.
  const settings = nodes.map(node => {
    const item = node.getRawItem(), own = item && (item.itemStyle || item.upperLabel || item.visibleMin != null || item.childrenVisibleMin != null);
    return own ? settingsOf(node.getModel()) : byDepth[node.depth] ||= settingsOf(node.getModel());
  });
  scratch(alloc => {
    const inputs = [alloc('u32', first), alloc('u32', count), alloc('f64', nodes.map(node => node.getValue())), ...settings[0].map((_, k) => alloc('f64', settings.map(values => values[k])))];
    const out = alloc('f64', 4 * n), state = alloc('u32', n);
    out.view.set([0, 0, width, height]);
    (core().bc_treemap as any)(...inputs.flatMap(buf => [buf.ptr, buf.len]), series.get('squareRatio'), order === 'asc' ? 2 : order ? 1 : 0, leafDepth == null ? 0xffffffff : leafDepth, out.ptr, out.len, state.ptr, state.len);
    const at = out.view, states = state.view;
    for (let i = 0; i < n; i++) {
      if (!states[i]) continue;
      const node = nodes[i], k = 4 * i, from = first[i], [borderWidth, , upperLabelHeight] = settings[i];
      node.setLayout({ x: at[k], y: at[k + 1], width: at[k + 2], height: at[k + 3], borderWidth, upperHeight: Math.max(borderWidth, upperLabelHeight), upperLabelHeight, isLeafRoot: states[i] === 2 });
      node.viewChildren = count[i] ? sorted(node.children.filter((_, j) => states[from + j]), order) : [];
    }
  });
}

function layout(series: TreemapSeriesModel, api: any, payload: any) {
  const box = series.layoutInfo = getLayoutRect(series.getBoxLayoutParams(), layoutReference(series, api).rect), { data, root } = series.getData().tree, type = payload?.type;
  const target = targetNode(payload, ZOOMING, series), rect = type === 'treemapRender' || type === 'treemapMove' ? payload.rootRect : null, viewRoot = series.getViewRoot(), above = viewRoot.getAncestors();
  if (type !== 'treemapMove' || !root.getLayout()) {
    const zoom = type === 'treemapZoomToNode' ? clampZoom(zoomForNode(series, target, box), series) : rect ? clampZoom(zoomOf(box, rect), series) : 1, order = orderOf(series.get('sort'));
    data.clearItemLayouts();
    squarify(series, viewRoot, { width: box.width * zoom, height: box.height * zoom }, order);
    above.forEach((node, i) => {
      if (!node.viewChildren.includes(above[i + 1] || viewRoot)) node.viewChildren = sorted(node.children, order);
      node.setLayout({ ...viewRoot.getLayout(), isLeafRoot: false });
    });
  }
  let x = 0, y = 0;
  if (rect) ({ x, y } = rect);
  else if (target?.getLayout()) {
    const { width, height } = target.getLayout();
    x = (box.width - width) / 2;
    y = (box.height - height) / 2;
    for (let node = target; node.parentNode; node = node.parentNode) { const at = node.getLayout(); x -= at.x; y -= at.y; }
  }
  Object.assign(root.getLayout(), { x, y });
  // What is outside the canvas need not be drawn.
  const prune = (node: TreeNode, clip: BoundingRect, depth: number) => {
    const at: TileLayout = node.getLayout(), up = above[depth];
    if (!at || (up ? up !== node : depth === above.length && node !== viewRoot)) return;
    at.isInView = true;
    at.isAboveViewRoot = !!up;
    at.invisible = !up && !clip.intersect(at as any);
    const inside = new BoundingRect(clip.x - at.x, clip.y - at.y, clip.width, clip.height);
    for (const child of node.viewChildren) prune(child, inside, depth + 1);
  };
  prune(root, new BoundingRect(-box.x, -box.y, api.getWidth(), api.getHeight()), 0);
}
registerLayout((ecModel: any, api: any, payload: any) => {
  ecModel.eachSeriesByType('treemap', (series: TreemapSeriesModel) => { if (isMeant(payload, series)) layout(series, api, payload); });
});
