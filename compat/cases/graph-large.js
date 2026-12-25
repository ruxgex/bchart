// More nodes and edges than are worth an element each: bent edges, colours by category, some nodes and edges of their own look.
const random = (seed => () => { seed = (seed * 16807) % 2147483647; return seed / 2147483647; })(5);
const n = 2300, m = 5200, nodes = [], links = [];
for (let i = 0; i < n; i++) {
  const group = i % 6, angle = group / 6 * Math.PI * 2, r = Math.sqrt(-2 * Math.log(random() || 0.5)) * 60, a = random() * Math.PI * 2;
  nodes.push({ id: `${i}`, name: `n${i}`, category: group, symbolSize: i < 12 ? 24 : 4 + random() * 5, x: Math.cos(angle) * 260 + Math.cos(a) * r, y: Math.sin(angle) * 200 + Math.sin(a) * r, value: i });
}
Object.assign(nodes[3], { label: { show: true, position: 'right' }, itemStyle: { borderColor: '#000', borderWidth: 2 } });
for (let k = 0; k < m; k++) {
  const a = Math.floor(random() * n), hub = random() < 0.15;
  links.push({ source: `${a}`, target: `${hub ? k % 12 : (a + 6 * (1 + Math.floor(random() * 40))) % n}`, value: k });
}
Object.assign(links[17], { lineStyle: { color: '#d00', width: 3, opacity: 1, curveness: 0 } });

option = {
  animation: false,
  legend: { data: ['A', 'B', 'C', 'D', 'E', 'F'] },
  tooltip: {},
  series: [{
    type: 'graph', layout: 'none', roam: true, draggable: true, scaleLimit: { min: 0.4, max: 20 }, categories: ['A', 'B', 'C', 'D', 'E', 'F'].map(name => ({ name })),
    lineStyle: { color: 'source', opacity: 0.25, curveness: 0.25 }, emphasis: { focus: 'adjacency', lineStyle: { width: 2, opacity: 0.9 }, label: { show: true } }, data: nodes, links
  }]
};
