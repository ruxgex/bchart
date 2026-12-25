// Edges that take the colour of the node they start or end at, with colours given at every level.
option = {
  legend: {},
  series: [{
    type: 'graph', layout: 'none', symbolSize: 40, edgeSymbol: ['circle', 'arrow'], label: { show: true },
    categories: [{ name: 'a' }, { name: 'b', itemStyle: { color: '#0a0' }, symbol: 'rect' }],
    data: [
      { name: 'one', x: 0, y: 0, category: 0 },
      { name: 'two', x: 100, y: 0, category: 'b' },
      { name: 'three', x: 100, y: 100, category: 1 },
      { name: 'four', x: 0, y: 100 },
    ],
    links: [
      { source: 0, target: 1, lineStyle: { color: 'source' } },
      { source: 1, target: 2, lineStyle: { color: 'target' } },
      { source: 2, target: 3 },
      { source: 3, target: 0, lineStyle: { width: 5 } },
      { source: 'one', target: 'three', lineStyle: { color: '#000', type: 'dashed' }, label: { show: true, formatter: 'x' } },
    ],
    lineStyle: { color: 'source', width: 3 },
  }],
};
