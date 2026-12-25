// A network with its small picture in the corner.
const points = Array.from({ length: 40 }, (_, i) => ({ name: 'n' + i, x: Math.random() * 600, y: Math.random() * 400, symbolSize: 8 + i % 5 * 4, symbol: ['circle', 'rect', 'diamond'][i % 3], category: i % 3 }));
option = {
  legend: {},
  tooltip: {},
  thumbnail: { right: 10, bottom: 10, width: 180, height: 130, windowStyle: { color: 'rgba(80, 120, 240, 0.2)', borderColor: '#48f' } },
  series: [{ type: 'graph', roam: true, zoom: 2, center: ['40%', '50%'], categories: [{ name: 'A' }, { name: 'B' }, { name: 'C' }], data: points, links: Array.from({ length: 50 }, (_, i) => ({ source: i % 40, target: Math.floor(Math.random() * 40) })), draggable: true }],
};
