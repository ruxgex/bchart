// Data of series made of nodes and edges: graph, sankey and chord.
import { retrieve } from '../../util/util.ts';
import { boxCoordinateSystems, coordinateSystems } from '../../core/registry.ts';
import { createDimensions } from '../../data/dimensions.ts';
import { Graph, type GraphEdge, type GraphNode } from '../../data/graph.ts';
import { SeriesData } from '../../data/series-data.ts';
import { sourceFromSeriesData } from '../../data/source.ts';
import { Model } from '../../model/model.ts';
import { createSeriesData } from '../../model/series.ts';

/** Edges find the settings of their labels under `edgeLabel` of the series. */
export class EdgeModel extends Model {
  resolveParentPath(path: readonly string[]) {
    if (path?.[0] === 'label') return ['edgeLabel', ...path.slice(1)];
    return path?.[1] === 'label' ? [path[0], 'edgeLabel', ...path.slice(2)] : path;
  }
  getModel(path?: any, parent?: any): any {
    const { option, parentModel, ecModel } = super.getModel(path, parent);
    return new EdgeModel(option, parentModel, ecModel);
  }
}
export const asEdge = (model: any) => new EdgeModel(model.option, model.parentModel, model.ecModel);

/** `dress` can change how the models of nodes and edges are made before anything reads them. */
export function createGraph(nodes: any[], edges: any[], series: any, directed: boolean, dress?: (nodeData: SeriesData, edgeData: SeriesData) => void): Graph {
  const graph = new Graph(directed), names: string[] = [], valid: any[] = [];
  nodes.forEach((node, i) => { graph.addNode(retrieve(node?.id, node?.name, i), i); });
  for (const edge of edges) {
    const { source, target, id } = edge;
    if (!graph.addEdge(source, target, valid.length)) continue;
    valid.push(edge);
    names.push(id != null ? `${id}` : `${source} > ${target}`);
  }
  const type = series.get('coordinateSystem');
  let nodeData: SeriesData;
  if (type === 'cartesian2d' || type === 'polar' || type === 'matrix') nodeData = createSeriesData(nodes, series);
  else {
    const coordDimensions = ((coordinateSystems.get(type) || boxCoordinateSystems.get(type)) as any)?.dimensions || [];
    nodeData = new SeriesData(createDimensions(sourceFromSeriesData(nodes), { coordDimensions, encodeDefine: series.getEncode() } as any), series);
    nodeData.initData(nodes);
  }
  const edgeData = new SeriesData(['value'], series);
  edgeData.initData(valid, names);
  dress?.(nodeData, edgeData);
  nodeData.link({ node: nodeData, edge: edgeData }, 'graph', graph);
  return graph;
}

/** What fades around a node or an edge, where a series can also ask for `'adjacency'` and `'trajectory'`. */
export const focusOf = (part: GraphNode | GraphEdge, focus: any) => focus === 'adjacency' ? part.getAdjacentDataIndices() : focus === 'trajectory' ? part.getTrajectoryDataIndices() : focus;
