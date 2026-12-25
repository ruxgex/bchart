// Lines with more markers than are worth an element each.
const n = 2300, walk = v => Array.from({ length: n }, () => Math.round((v += Math.random() - 0.5) * 100) / 100);
option = {
  legend: {},
  tooltip: { trigger: 'axis' },
  xAxis: { data: Array.from({ length: n }, (_, i) => `d${i}`) },
  yAxis: { scale: true },
  dataZoom: [{ type: 'inside' }],
  series: [
    { name: 'dots', type: 'line', showAllSymbol: true, symbolSize: 5, data: walk(20) },
    { name: 'filled', type: 'line', showAllSymbol: true, symbol: 'circle', symbolSize: 6, areaStyle: { opacity: 0.2 }, data: walk(5), emphasis: { focus: 'series' } },
  ],
};
