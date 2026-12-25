// Few and tiny values with a smallest angle, turned the other way round; colours of ribbons.
const data = ['A', 'B', 'C', 'D', 'E'].map((name, i) => ({ name, value: i === 3 ? 40 : undefined }));
const links = [['A', 'B', 30], ['A', 'C', 1], ['B', 'C', 12], ['C', 'D', 0.5], ['D', 'A', 6], ['E', 'E', 0.2]].map(([source, target, value]) => ({ source, target, value }));
option = {
  legend: {},
  series: [
    { type: 'chord', center: ['27%', '50%'], radius: ['40%', '46%'], minAngle: 12, padAngle: 5, clockwise: false, startAngle: 30, data, links, lineStyle: { color: 'target' } },
    { type: 'chord', center: ['75%', '50%'], radius: ['30%', '40%'], data, links, label: { position: 'inside' }, lineStyle: { color: 'gradient', opacity: 0.6 }, itemStyle: { borderRadius: 4, borderColor: '#000' } },
  ],
};
