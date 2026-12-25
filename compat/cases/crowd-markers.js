// More markers than are worth an element each, in the ways they can differ from one another.
const n = 2400, cloud = (cx, cy) => Array.from({ length: n }, () => { const a = Math.random() * 7, r = Math.random() + Math.random(); return [cx + Math.cos(a) * r, cy + Math.sin(a) * r, Math.random() * 10]; });
const spot = (left, top) => ({ left, top, width: 270, height: 185 }), axis = i => ({ gridIndex: i, min: -2, max: 2 });
const outlined = cloud(0, 0);
outlined[1200] = { value: [0, 1.5, 3], itemStyle: { color: '#d33', borderColor: '#000' }, label: { show: true, formatter: 'here' }, symbolSize: 20 };
option = {
  legend: { top: 0 },
  tooltip: {},
  grid: [spot(40, 40), spot(390, 40), spot(40, 290), spot(390, 290)],
  xAxis: [0, 1, 2, 3].map(axis),
  yAxis: [0, 1, 2, 3].map(axis),
  visualMap: [
    { show: false, seriesIndex: 1, dimension: 2, min: 0, max: 10, inRange: { color: ['#39f', '#fc3', '#d22'] } },
    { show: false, seriesIndex: 2, dimension: 2, min: 0, max: 10, inRange: { symbolSize: [2, 14], opacity: [0.2, 0.9] } },
  ],
  series: [
    { name: 'plain', type: 'scatter', symbolSize: 6, data: cloud(0, 0), itemStyle: { opacity: 0.5 }, selectedMode: 'multiple' },
    { name: 'coloured', type: 'scatter', xAxisIndex: 1, yAxisIndex: 1, symbolSize: 5, symbol: 'diamond', data: cloud(0, 0), emphasis: { focus: 'series' } },
    { name: 'sized', type: 'scatter', xAxisIndex: 2, yAxisIndex: 2, data: cloud(0, 0) },
    { name: 'outlined', type: 'scatter', xAxisIndex: 3, yAxisIndex: 3, symbolSize: 9, symbol: 'triangle', data: outlined, itemStyle: { borderColor: '#444', borderWidth: 1, color: '#7c9' }, emphasis: { focus: 'self', label: { show: true, formatter: '{c}' } } },
  ],
};
