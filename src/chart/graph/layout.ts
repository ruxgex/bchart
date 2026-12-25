// Where the nodes and edges of a graph go: by their coordinates, on a circle, or by simulated forces.
import { isArray, retrieve3 } from '../../util/util.ts';
import { chance, linearMap } from '../../util/number.ts';
import type { Graph, GraphEdge, GraphNode } from '../../data/graph.ts';
import { curve } from '../../render/geom.ts';
import { core, scratch } from '../../wasm/core.ts';

const hasOwnView = (series: any) => !series.coordinateSystem || series.coordinateSystem.type === 'view';
export const nodeScaleOf = (series: any): number => series.coordinateSystem?.type === 'view' ? series.coordinateSystem.nodeScale(series) : 1;
export const symbolSizeOfNode = (node: GraphNode): number => { const size = node.getVisual('symbolSize'); return +(isArray(size) ? (size[0] + size[1]) / 2 : size); };

/** The bend an edge asks for, or the one that keeps it apart from others between the same nodes. */
const curvenessOf = (series: any, edge: GraphEdge, mirrored?: boolean): number => {
  const own = edge.getModel().get(['lineStyle', 'curveness']);
  return +retrieve3(own, own == null && series.curveness ? (mirrored ? -1 : 1) * series.curveness.of(edge, mirrored) : null, 0);
};
const bent = ([x0, y0]: number[], [x1, y1]: number[], curveness: number): number[][] =>
  curveness ? [[(x0 + x1) / 2 - (y0 - y1) * curveness, (y0 + y1) / 2 - (x1 - x0) * curveness]] : [];

export function layoutEdges(series: any) {
  series.getGraph().eachEdge((edge: GraphEdge) => {
    const from = edge.node1.getLayout().slice(), to = edge.node2.getLayout().slice();
    edge.setLayout([from, to, ...bent(from, to, curvenessOf(series, edge, true))]);
  });
}
/** Nodes have an `x` and a `y`. */
export function layoutByPosition(series: any) {
  series.getGraph().eachNode((node: GraphNode) => { const model = node.getModel(); node.setLayout([+model.get('x'), +model.get('y')]); });
  layoutEdges(series);
}
/** Nodes have a place in the coordinate system of the series. */
export function layoutInSystem(series: any) {
  const data = series.getData(), system = series.coordinateSystem, dims: string[] = system.dimensions.flatMap((dim: string) => data.mapDimensionsAll(dim));
  for (let i = 0; i < data.count(); i++) {
    const value = dims.map(dim => data.get(dim, i));
    data.setItemLayout(i, value.some(v => !isNaN(v)) ? system.dataToPoint(value) : [NaN, NaN]);
  }
  layoutEdges(series);
}

/** Nodes share a circle, each getting room for its symbol, or for its value. */
export function layoutOnCircle(series: any, by: 'symbolSize' | 'value', dragged?: GraphNode, pointer?: number[]) {
  if (!hasOwnView(series)) return;
  const system = series.coordinateSystem, { x, y, width, height } = system.getBoundingRect(), data = series.getData(), graph: Graph = series.getGraph(), count = data.count();
  const cx = x + width / 2, cy = y + height / 2, r = Math.min(width, height) / 2;
  data.setLayout({ cx, cy });
  if (!count) return;
  if (dragged) {
    const at = system.pointToData(pointer), dx = at[0] - cx, dy = at[1] - cy, length = Math.hypot(dx, dy) || 1;
    dragged.setLayout([cx + dx / length * r, cy + dy / length * r], true);
  }
  let half: (node: GraphNode) => number;
  if (by === 'value') {
    const sum = data.getSum('value'), unit = Math.PI * 2 / (sum || count);
    half = node => unit * (sum ? node.getValue('value') : 1) / 2;
  } else {
    const scale = nodeScaleOf(series), halves = new Map<GraphNode, number>();
    let used = 0;
    graph.eachNode(node => {
      const size = symbolSizeOfNode(node), angle = Math.asin(Math.max(isNaN(size) ? 2 : size, 0) * scale / 2 / r), own = isNaN(angle) ? Math.PI / 2 : angle;
      halves.set(node, own);
      used += own * 2;
    });
    const spare = (2 * Math.PI - used) / count / 2;
    half = node => spare + halves.get(node);
  }
  let angle = 0;
  graph.eachNode(node => {
    const own = half(node);
    angle += own;
    if (!node.getLayout()?.fixed) node.setLayout([r * Math.cos(angle) + cx, r * Math.sin(angle) + cy]);
    angle += own;
  });
  graph.eachEdge(edge => {
    const from = edge.node1.getLayout().slice(), to = edge.node2.getLayout().slice(), curveness = curvenessOf(series, edge) * 3, points = [from, to];
    if (curveness) points.push([cx * curveness + (from[0] + to[0]) / 2 * (1 - curveness), cy * curveness + (from[1] + to[1]) / 2 * (1 - curveness)]);
    edge.setLayout(points);
  });
}

/** Springs along the edges, repulsion between nodes and gravity towards the middle, computed by the core. */
export class Forces {
  private at: Float64Array;
  private before: Float64Array;
  private repulsion: Float64Array;
  private held: Uint32Array;
  private pinned: Uint32Array;
  private ends: Uint32Array;
  private lengths: Float64Array;
  private bends: number[] = [];
  private nodes: GraphNode[] = [];
  private edges: GraphEdge[] = [];
  private middle: number[];
  private gravity: number;
  private friction: number;
  private left: number;

  constructor(series: any, private places: Map<string, number[]>) {
    const graph: Graph = series.getGraph(), { data, edgeData } = graph, model = series.getModel('force'), { x, y, width, height } = series.coordinateSystem.getBoundingRect();
    graph.eachNode(node => { this.nodes.push(node); });
    graph.eachEdge(edge => { this.edges.push(edge); });
    const n = this.nodes.length, m = this.edges.length, pair = (value: any) => isArray(value) ? value : [value, value];
    const repulsion = pair(model.get('repulsion')), [near, far] = pair(model.get('edgeLength')), values = data.getDataExtent('value'), weights = edgeData.getDataExtent('value');
    this.middle = [x + width / 2, y + height / 2];
    this.gravity = model.get('gravity') ?? 0.1;
    this.left = this.friction = model.get('friction') ?? 0.6;
    this.at = new Float64Array(n * 2);
    this.repulsion = new Float64Array(n);
    this.held = new Uint32Array(n);
    this.pinned = new Uint32Array(n);
    this.nodes.forEach((node, i) => {
      const place = node.getLayout(), known = place && !isNaN(place[0]) && !isNaN(place[1]), force = linearMap(node.getValue('value'), values, repulsion);
      // The same network always gives the same picture.
      this.at[i * 2] = known ? place[0] : width * chance(i * 2) + this.middle[0];
      this.at[i * 2 + 1] = known ? place[1] : height * chance(i * 2 + 1) + this.middle[1];
      this.repulsion[i] = isNaN(force) ? (repulsion[0] + repulsion[1]) / 2 : force;
      this.held[i] = this.pinned[i] = node.getModel().get('fixed') ? 1 : 0;
    });
    this.before = this.at.slice();
    this.ends = new Uint32Array(m * 2);
    this.lengths = new Float64Array(m);
    this.edges.forEach((edge, i) => {
      const length = linearMap(edge.getValue('value'), weights, [far, near]);
      this.ends[i * 2] = edge.node1.dataIndex;
      this.ends[i * 2 + 1] = edge.node2.dataIndex;
      this.lengths[i] = edge.getModel().get('ignoreForceLayout') ? NaN : isNaN(length) ? (near + far) / 2 : length;
      this.bends[i] = curvenessOf(series, edge, true);
    });
  }
  get settled() { return this.left < 0.01; }
  warmUp() { this.left = this.friction * 0.8; }
  hold(i: number) { this.held[i] = 1; }
  release(i: number) { this.held[i] = this.pinned[i]; }

  /** Runs some steps and gives nodes and edges their new places. */
  step(steps = 1): boolean {
    const { at, nodes, edges, held, middle } = this, n = nodes.length;
    for (let i = 0; i < n; i++) if (held[i]) { const place = nodes[i].getLayout(); at[i * 2] = place[0]; at[i * 2 + 1] = place[1]; }
    if (n) {
      scratch(alloc => {
        const p = alloc('f64', at), before = alloc('f64', this.before), repulsion = alloc('f64', this.repulsion), fixed = alloc('u32', held), ends = alloc('u32', this.ends), lengths = alloc('f64', this.lengths);
        this.left = core().bc_force(p.ptr, p.len, before.ptr, before.len, repulsion.ptr, n, fixed.ptr, n, ends.ptr, ends.len, lengths.ptr, lengths.len, middle[0], middle[1], this.gravity, this.left, steps);
        at.set(p.view);
        this.before.set(before.view);
      });
    } else this.left = 0;
    for (let i = 0; i < n; i++) {
      const place = [at[i * 2], at[i * 2 + 1]];
      if (!held[i]) nodes[i].setLayout(place);
      this.places.set(nodes[i].hostGraph.data.getId(nodes[i].dataIndex), place);
    }
    edges.forEach((edge, i) => {
      const a = edge.node1.dataIndex * 2, b = edge.node2.dataIndex * 2, from = [at[a], at[a + 1]], to = [at[b], at[b + 1]];
      edge.setLayout([from, to, ...bent(from, to, this.bends[i])]);
    });
    return this.settled;
  }
}

const { quadraticAt, quadraticSubdivide } = curve;
/** Where a curve that starts at its first point leaves the circle around `center`. */
function crossing([a, c, b]: number[][], center: number[], radius: number): number {
  const off = (t: number) => (quadraticAt(a[0], c[0], b[0], t) - center[0]) ** 2 + (quadraticAt(a[1], c[1], b[1], t) - center[1]) ** 2 - radius * radius;
  let best = Infinity, t = 0.1;
  for (let k = 1; k <= 9; k++) { const distance = Math.abs(off(k / 10)); if (distance < best) { best = distance; t = k / 10; } }
  for (let i = 0, step = 0.1; i < 32; i++) {
    const here = off(t), next = off(t + step);
    if (Math.abs(here) < 0.01) break;
    step /= 2;
    t += here < 0 === next >= 0 ? step : -step;
  }
  return t;
}
/** Edges with symbols end at the rim of the nodes, so that the arrows show. */
export function trimEdges(series: any) {
  const scale = nodeScaleOf(series) / 2, shown = (type: any) => type && type !== 'none';
  series.getGraph().eachEdge((edge: GraphEdge) => {
    const points = edge.getLayout(), from = shown(edge.getVisual('fromSymbol')), to = shown(edge.getVisual('toSymbol'));
    if (!points || (!from && !to)) return;
    /** As laid out, without the trimming. */
    const whole: number[][] = points.whole || points.map((point: number[]) => point.slice()), trimmed: any = whole.map(point => point.slice());
    trimmed.whole = whole;
    const near = symbolSizeOfNode(edge.node1) * scale, far = symbolSizeOfNode(edge.node2) * scale;
    if (whole[2]) {
      let [a, b, c] = trimmed;
      const cut = (t: number, first: boolean) => {
        const x = quadraticSubdivide(a[0], c[0], b[0], t), y = quadraticSubdivide(a[1], c[1], b[1], t), k = first ? 0 : 3;
        [a, c, b] = [[x[k], y[k]], [x[k + 1], y[k + 1]], [x[k + 2], y[k + 2]]];
      };
      if (from) cut(crossing([a, c, b], whole[0], near), false);
      if (to) cut(crossing([a, c, b], whole[1], far), true);
      trimmed[0] = a;
      trimmed[1] = b;
      trimmed[2] = c;
    } else {
      const [a, b] = trimmed, length = Math.hypot(b[0] - a[0], b[1] - a[1]) || 1, x = (b[0] - a[0]) / length, y = (b[1] - a[1]) / length;
      if (from) { a[0] += x * near; a[1] += y * near; }
      if (to) { b[0] -= x * far; b[1] -= y * far; }
    }
    edge.setLayout(trimmed);
  });
}
