// A hierarchy on top of the data of a series: tree, treemap and sunburst.
import { isArray, isFunction, isString } from '../util/util.ts';
import { createDimensions } from './dimensions.ts';
import { SeriesData } from './series-data.ts';
import { sourceFromSeriesData } from './source.ts';

type Order = 'preorder' | 'postorder';
type Visit = (node: TreeNode) => boolean | void;

export class TreeNode {
  depth = 0;
  /** Levels below and including this one. */
  height = 1;
  parentNode: TreeNode = null;
  dataIndex = -1;
  children: TreeNode[] = [];
  /** The children a treemap shows, in the order it lays them out. */
  viewChildren: TreeNode[] = [];
  isExpand = false;
  constructor(readonly name: string, readonly hostTree: Tree) {}
  private get rows(): SeriesData { return this.hostTree.data; }

  isRemoved() { return this.dataIndex < 0; }
  /** Visits this node and those below it; returning true from a preorder visit skips what is below. */
  eachNode(options: Order | { order?: Order; attr?: 'children' | 'viewChildren' } | Visit, visit?: any, context?: any) {
    if (isFunction(options)) { context = visit; visit = options; options = null; }
    const { order = 'preorder', attr = 'children' } = (isString(options) ? { order: options } : options || {}) as any, after = order === 'postorder';
    const stack: TreeNode[] = [this], visited: TreeNode[] = [];
    while (stack.length) {
      const node = stack.pop();
      if (after) visited.push(node);
      else if (visit.call(context, node)) continue;
      const next = node[attr as 'children'], n = next.length;
      for (let i = 0; i < n; i++) stack.push(next[after ? i : n - 1 - i]);
    }
    for (let i = visited.length - 1; i >= 0; i--) visit.call(context, visited[i]);
  }
  updateDepthAndHeight(depth: number) {
    this.depth = depth;
    this.eachNode((node: TreeNode) => { if (node !== this) node.depth = node.parentNode.depth + 1; });
    this.eachNode('postorder', (node: TreeNode) => { node.height = 1; for (const child of node.children) node.height = Math.max(node.height, child.height + 1); });
  }
  private find(test: (node: TreeNode) => boolean): TreeNode {
    let found: TreeNode;
    this.eachNode((node: TreeNode) => { if (!found && test(node)) found = node; return !!found; });
    return found;
  }
  getNodeById(id: string): TreeNode { return this.find(node => node.getId() === id); }
  contains(node: TreeNode): boolean { return node === this || this.isAncestorOf(node); }
  getAncestors(includeSelf?: boolean): TreeNode[] {
    const out: TreeNode[] = [];
    for (let node: TreeNode = includeSelf ? this : this.parentNode; node; node = node.parentNode) out.push(node);
    return out.reverse();
  }
  getAncestorsIndices(): number[] { return this.getAncestors(true).map(node => node.dataIndex); }
  getDescendantIndices(): number[] {
    const out: number[] = [];
    this.eachNode((node: TreeNode) => { out.push(node.dataIndex); });
    return out;
  }
  getValue(dimension: any = 'value'): any { return this.rows.get(this.rows.getDimension(dimension), this.dataIndex); }
  setLayout(layout: any, merge?: boolean) { if (this.dataIndex >= 0) this.rows.setItemLayout(this.dataIndex, layout, merge); }
  getLayout(): any { return this.rows.getItemLayout(this.dataIndex); }
  getModel(path?: any): any { return this.dataIndex < 0 ? undefined : path == null ? this.rows.getItemModel(this.dataIndex) : this.rows.getItemModel(this.dataIndex).getModel(path); }
  setVisual(key: any, value?: any) { if (this.dataIndex >= 0) this.rows.setItemVisual(this.dataIndex, key, value); }
  getVisual(key: string): any { return this.rows.getItemVisual(this.dataIndex, key); }
  getRawIndex(): number { return this.rows.getRawIndex(this.dataIndex); }
  getRawItem(): any { return this.rows.getRawDataItem(this.dataIndex); }
  getId(): string { return this.rows.getId(this.dataIndex); }
  getGraphicEl(): any { return this.rows.getItemGraphicEl(this.dataIndex); }
  getChildIndex(): number { return this.parentNode ? this.parentNode.children.indexOf(this) : -1; }
  isAncestorOf(node: TreeNode): boolean {
    for (let parent = node?.parentNode; parent; parent = parent.parentNode) if (parent === this) return true;
    return false;
  }
  isDescendantOf(node: TreeNode): boolean { return node !== this && node.isAncestorOf(this); }
}

export class Tree {
  type = 'tree';
  root: TreeNode;
  data: SeriesData;
  /** By raw position, parents before their children. */
  readonly nodes: TreeNode[] = [];
  constructor(readonly hostModel: any) {}
  eachNode(options: any, visit?: any, context?: any) { this.root.eachNode(options, visit, context); }
  getNodeByDataIndex(i: number): TreeNode { return this.nodes[this.data.getRawIndex(i)]; }
  getNodeById(id: string): TreeNode { return this.root.getNodeById(id); }
  update() {
    const { data, nodes } = this;
    if (!data) return;
    for (const node of nodes) node.dataIndex = -1;
    for (let i = 0; i < data.count(); i++) nodes[data.getRawIndex(i)].dataIndex = i;
  }
  clearLayouts() { this.data.clearItemLayouts(); }
}

const first = (value: any) => isArray(value) ? value[0] : value;

/**
 * Builds a tree from nested items. With `sum`, nodes without a value get the sum of those below them; items whose
 * value changes are copied, never written to. `dress` can change how item models are made before anything reads them.
 */
export function createTree(root: any, series: any, { sum, dress }: { sum?: boolean; dress?: (data: SeriesData) => void } = {}): Tree {
  const tree = new Tree(series), { nodes } = tree, items: any[] = [], parents: number[] = [], stack: [any, number][] = [[root, -1]];
  let width = 1;
  while (stack.length) {
    const [item, up] = stack.pop(), node = new TreeNode(item?.name == null ? '' : `${item.name}`, tree), children = item?.children, parent = nodes[up];
    if (parent) { node.parentNode = parent; node.depth = parent.depth + 1; parent.children.push(node); }
    if (isArray(item?.value)) width = Math.max(width, item.value.length);
    if (isArray(children)) for (let i = children.length - 1; i >= 0; i--) stack.push([children[i], nodes.length]);
    nodes.push(node);
    items.push(item);
    parents.push(up);
  }
  tree.root = nodes[0];
  // Children come after their parents, so going backwards meets them first.
  const sums = new Float64Array(nodes.length);
  for (let i = nodes.length - 1; i >= 0; i--) {
    const up = parents[i];
    if (up >= 0) nodes[up].height = Math.max(nodes[up].height, nodes[i].height + 1);
    if (!sum) continue;
    const item = items[i], given = first(item?.value);
    let value = given == null || isNaN(given) ? sums[i] : +given;
    if (value < 0) value = 0;
    if (value !== given) items[i] = { ...item, value: isArray(item?.value) ? [value, ...item.value.slice(1)] : value };
    if (up >= 0) sums[up] += value;
  }
  const data = new SeriesData(createDimensions(sourceFromSeriesData(items), { coordDimensions: ['value'], dimensionsCount: width } as any), series);
  data.initData(items);
  dress?.(data);
  data.link({ main: data }, 'tree', tree);
  return tree;
}

/** Numbers the nodes from `root` on level by level, so that the children of each are a run, as the layout kernels want it. */
export function breadthFirst(root: TreeNode, childrenOf: (node: TreeNode) => TreeNode[]): { nodes: TreeNode[]; first: number[]; count: number[] } {
  const nodes = [root], first: number[] = [], count: number[] = [];
  for (const node of nodes) {
    const children = childrenOf(node);
    first.push(nodes.length);
    count.push(children.length);
    for (const child of children) nodes.push(child);
  }
  return { nodes, first, count };
}

/** The way from the root to a node, for tooltips and events. */
export const treePath = (node: TreeNode, series: any) =>
  node ? node.getAncestors(true).map(({ name, dataIndex }) => ({ name, dataIndex, value: series.getRawValue(dataIndex) })) : [];

/** The node an action is about, given itself or by id. */
export function targetNode(payload: any, types: string[], series: any): TreeNode {
  if (!payload || !types.includes(payload.type)) return undefined;
  const { root } = series.getData().tree, { targetNode: target, targetNodeId: id } = payload;
  const node = isString(target) ? root.getNodeById(target) : target;
  return node && root.contains(node) ? node : id != null ? root.getNodeById(id) : undefined;
}

/** Nodes that stay visible while one is highlighted, for the values of `focus` that trees add. */
export const treeFocus = (node: TreeNode, focus: any) =>
  focus === 'relative' ? [...node.getAncestorsIndices(), ...node.getDescendantIndices()]
    : focus === 'ancestor' ? node.getAncestorsIndices() : focus === 'descendant' ? node.getDescendantIndices() : focus;
