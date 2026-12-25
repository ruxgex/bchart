// `echarts.dataTool`: helpers to prepare data, here part of the library.
import { prepareBoxplotData as boxplot, type BoxplotOptions } from './chart/boxplot.ts';
import type { Dict } from './util/util.ts';

const children = (parent: any, tag: string): any[] => parent ? Array.from<any>(parent.childNodes).filter(node => node.nodeName.toLowerCase() === tag) : [];
const child = (parent: any, tag: string) => children(parent, tag)[0];
const colorOf = (node: any) => 'rgb(' + ['r', 'g', 'b'].map(channel => node.getAttribute(channel) | 0).join(',') + ')';

/** Reads a graph in the GEXF format, https://gephi.org/gexf/1.2draft/gexf-12draft-primer.pdf */
function parse(xml: string | Document): { nodes: any[]; links: any[] } {
  const doc = typeof xml === 'string' ? new DOMParser().parseFromString(xml, 'text/xml') : xml;
  const root = !doc || doc.getElementsByTagName('parsererror').length ? null : child(doc, 'gexf');
  if (!root) return null;
  const graph = child(root, 'graph'), types = new Map(children(child(graph, 'attributes'), 'attribute').map(node => [node.getAttribute('id'), node.getAttribute('type')]));
  const valueOf = (text: string, type: string) => {
    if (type === 'integer' || type === 'long') return parseInt(text, 10);
    if (type === 'float' || type === 'double') return parseFloat(text);
    return type === 'boolean' ? text.toLowerCase() === 'true' : text;
  };
  return {
    nodes: children(child(graph, 'nodes'), 'node').map(node => {
      const [size, position, color, values] = ['viz:size', 'viz:position', 'viz:color', 'attvalues'].map(tag => child(node, tag));
      const out: any = { id: node.getAttribute('id'), name: node.getAttribute('label'), itemStyle: { normal: {} } };
      if (size) out.symbolSize = parseFloat(size.getAttribute('value'));
      if (position) {
        out.x = parseFloat(position.getAttribute('x'));
        out.y = parseFloat(position.getAttribute('y'));
      }
      if (color) out.itemStyle.normal.color = colorOf(color);
      if (values) {
        const attributes: Dict = out.attributes = {};
        for (const item of children(values, 'attvalue')) {
          const id = item.getAttribute('for');
          if (types.has(id)) attributes[id] = valueOf(item.getAttribute('value'), types.get(id));
        }
      }
      return out;
    }),
    links: children(child(graph, 'edges'), 'edge').map(edge => {
      const thickness = child(edge, 'viz:thickness'), color = child(edge, 'viz:color'), line: any = {};
      if (thickness) line.width = parseFloat(thickness.getAttribute('value'));
      if (color) line.color = colorOf(color);
      return { id: edge.getAttribute('id'), name: edge.getAttribute('label'), source: edge.getAttribute('source'), target: edge.getAttribute('target'), lineStyle: { normal: line } };
    }),
  };
}

/** Boxes and outliers for every row of numbers, for charts without a dataset; with one, use the transform `boxplot`. */
function prepareBoxplotData(rawData: number[][], { layout, ...options }: BoxplotOptions & { layout?: 'horizontal' | 'vertical' } = {}) {
  const { boxData, outliers } = boxplot(rawData, options);
  return {
    boxData: boxData.map(([, ...box]) => box),
    outliers: outliers.map(([name, value]) => layout === 'vertical' ? [value, +name] : [+name, value]),
    axisData: rawData.map((_, i) => i + ''),
  };
}

export const dataTool = { version: '1.0.0', gexf: { parse }, prepareBoxplotData };
