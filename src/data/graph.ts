// Nodes and the edges between them, on top of the data of a series.
import { isNumber } from '../util/util.ts';
import type { SeriesData } from './series-data.ts';

type Key = 'data' | 'edgeData';
export interface Related { node: number[]; edge: number[] }

/** What nodes and edges have in common: a row of data with visuals and a layout. */
abstract class Part {
  dataIndex: number;
  /** Position in the option, which filtering does not change. */
  readonly index: number;
  constructor(readonly hostGraph: Graph, private readonly key: Key, index: number) { this.index = this.dataIndex = index; }
  private get rows(): SeriesData { return this.hostGraph[this.key]; }
  getModel(path?: any): any { return this.dataIndex < 0 ? undefined : path == null ? this.rows.getItemModel(this.dataIndex) : this.rows.getItemModel(this.dataIndex).getModel(path); }
  getValue(dimension: any = 'value'): any { return this.rows.get(this.rows.getDimension(dimension), this.dataIndex); }
  setVisual(key: any, value?: any) { if (this.dataIndex >= 0) this.rows.setItemVisual(this.dataIndex, key, value); }
  getVisual(key: string): any { return this.rows.getItemVisual(this.dataIndex, key); }
  setLayout(layout: any, merge?: boolean) { if (this.dataIndex >= 0) this.rows.setItemLayout(this.dataIndex, layout, merge); }
  getLayout(): any { return this.rows.getItemLayout(this.dataIndex); }
  getGraphicEl(): any { return this.rows.getItemGraphicEl(this.dataIndex); }
  getRawIndex(): number { return this.rows.getRawIndex(this.dataIndex); }
}

/** Edges and nodes that lead to or away from the given ones, found by walking up and down from them. */
function trajectory(edges: GraphEdge[]): Related {
  const seenEdges = new Set<number>(), seenNodes = new Set<number>();
  const walk = (start: GraphEdge, end: 'node1' | 'node2', list: 'inEdges' | 'outEdges') => {
    const queue = [start[end]];
    for (const node of queue) {
      seenNodes.add(node.dataIndex);
      for (const edge of node[list]) {
        if (edge.dataIndex < 0 || seenEdges.has(edge.dataIndex)) continue;
        seenEdges.add(edge.dataIndex);
        queue.push(edge[end]);
      }
    }
  };
  for (const edge of edges) {
    if (edge.dataIndex < 0) continue;
    seenEdges.add(edge.dataIndex);
    walk(edge, 'node1', 'inEdges');
    walk(edge, 'node2', 'outEdges');
  }
  return { edge: [...seenEdges], node: [...seenNodes] };
}

export class GraphNode extends Part {
  inEdges: GraphEdge[] = [];
  outEdges: GraphEdge[] = [];
  edges: GraphEdge[] = [];
  constructor(graph: Graph, readonly id: string, index: number) { super(graph, 'data', index); }
  degree() { return this.edges.length; }
  inDegree() { return this.inEdges.length; }
  outDegree() { return this.outEdges.length; }
  getAdjacentDataIndices(): Related {
    const edges = this.edges.filter(edge => edge.dataIndex >= 0);
    return { edge: edges.map(edge => edge.dataIndex), node: edges.flatMap(({ node1, node2 }) => [node1.dataIndex, node2.dataIndex]) };
  }
  getTrajectoryDataIndices(): Related { return trajectory(this.edges); }
}
export class GraphEdge extends Part {
  constructor(graph: Graph, readonly node1: GraphNode, readonly node2: GraphNode, index: number) { super(graph, 'edgeData', index); }
  getAdjacentDataIndices(): Related { return { edge: [this.dataIndex], node: [this.node1.dataIndex, this.node2.dataIndex] }; }
  getTrajectoryDataIndices(): Related { return trajectory([this]); }
}

export class Graph {
  type = 'graph';
  readonly nodes: GraphNode[] = [];
  readonly edges: GraphEdge[] = [];
  data: SeriesData;
  edgeData: SeriesData;
  private byId = new Map<string, GraphNode>();
  private byEnds = new Map<string, GraphEdge>();
  constructor(private directed = false) {}
  isDirected() { return this.directed; }

  addNode(id: any, index: number): GraphNode {
    id = id == null ? `${index}` : `${id}`;
    const node = new GraphNode(this, id, index);
    this.nodes.push(node);
    if (this.byId.has(id)) console.error(`Graph nodes have duplicate name or id: ${id}`); else this.byId.set(id, node);
    return node;
  }
  getNodeByIndex(i: number): GraphNode { return this.nodes[this.data.getRawIndex(i)]; }
  getNodeById(id: any): GraphNode { return this.byId.get(`${id}`); }
  private find(node: any): GraphNode { return node instanceof GraphNode ? node : isNumber(node) ? this.nodes[node] : this.byId.get(`${node}`); }
  /** Ends are nodes, positions or ids. An edge to a node that doesn't exist is left out. */
  addEdge(from: any, to: any, index: number): GraphEdge {
    const a = this.find(from), b = this.find(to);
    if (!a || !b) return undefined;
    const edge = new GraphEdge(this, a, b, index);
    if (this.directed) { a.outEdges.push(edge); b.inEdges.push(edge); }
    a.edges.push(edge);
    if (a !== b) b.edges.push(edge);
    this.edges.push(edge);
    this.byEnds.set(`${a.id}-${b.id}`, edge);
    return edge;
  }
  getEdgeByIndex(i: number): GraphEdge { return this.edges[this.edgeData.getRawIndex(i)]; }
  getEdge(from: any, to: any): GraphEdge {
    const a = from instanceof GraphNode ? from.id : from, b = to instanceof GraphNode ? to.id : to;
    return this.byEnds.get(`${a}-${b}`) || (this.directed ? undefined : this.byEnds.get(`${b}-${a}`));
  }
  /** Visits the nodes that are not filtered out. */
  eachNode(visit: (node: GraphNode, index: number) => void, context?: any) { for (const node of this.nodes) if (node.dataIndex >= 0) visit.call(context, node, node.index); }
  eachEdge(visit: (edge: GraphEdge, index: number) => void, context?: any) {
    for (const edge of this.edges) if (edge.dataIndex >= 0 && edge.node1.dataIndex >= 0 && edge.node2.dataIndex >= 0) visit.call(context, edge, edge.index);
  }
  breadthFirstTraverse(visit: (node: GraphNode, from: GraphNode) => boolean | void, start: any, direction: 'none' | 'in' | 'out' = 'none', context?: any) {
    const first = start instanceof GraphNode ? start : this.byId.get(`${start}`), list = direction === 'out' ? 'outEdges' : direction === 'in' ? 'inEdges' : 'edges';
    if (!first || visit.call(context, first, null)) return;
    const seen = new Set<GraphNode>(), queue = [first];
    for (const node of queue) {
      for (const { node1, node2 } of node[list]) {
        const other = node1 === node ? node2 : node1;
        if (seen.has(other)) continue;
        if (visit.call(context, other, node)) return;
        seen.add(other);
        queue.push(other);
      }
    }
  }
  /** Follows the data after it was filtered: edges need both their ends. */
  update() {
    const { data, edgeData, nodes, edges } = this;
    if (!data || !edgeData) return;
    for (const node of nodes) node.dataIndex = -1;
    for (let i = 0; i < data.count(); i++) nodes[data.getRawIndex(i)].dataIndex = i;
    edgeData.filterSelf((i: number) => { const { node1, node2 } = edges[edgeData.getRawIndex(i)]; return node1.dataIndex >= 0 && node2.dataIndex >= 0; });
    for (const edge of edges) edge.dataIndex = -1;
    for (let i = 0; i < edgeData.count(); i++) edges[edgeData.getRawIndex(i)].dataIndex = i;
  }
  clone(): Graph {
    const out = new Graph(this.directed);
    for (const { id, dataIndex } of this.nodes) out.addNode(id, dataIndex);
    for (const { node1, node2, dataIndex } of this.edges) out.addEdge(node1.id, node2.id, dataIndex);
    return out;
  }
}
