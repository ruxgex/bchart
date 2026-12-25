// More values than pixels, thinned out in every way there is.
const n = 6000, wave = [], rough = [];
for (let i = 0; i < n; i++) { wave.push([i, Math.sin(i / 300) * 40 + Math.random() * 30]); rough.push([i, Math.random() * 100]); }
const ways = ['average', 'min', 'max', 'minmax', 'sum', values => values[0]];
const spot = i => ({ left: 45 + i % 2 * 340, top: 30 + Math.floor(i / 2) * 165, width: 280, height: 110 });
option = {
  animation: false,
  tooltip: { trigger: 'axis' },
  title: ways.map((way, i) => ({ text: typeof way === 'string' ? way : 'function', textStyle: { fontSize: 11 }, left: spot(i).left, top: spot(i).top - 22 })),
  grid: ways.map((_, i) => spot(i)),
  xAxis: ways.map((_, i) => ({ gridIndex: i, type: 'value', max: n })),
  yAxis: ways.map((_, i) => ({ gridIndex: i, scale: true })),
  series: ways.map((sampling, i) => ({ type: i % 3 === 2 ? 'bar' : 'line', showSymbol: false, xAxisIndex: i, yAxisIndex: i, sampling, data: i % 2 ? rough : wave, lineStyle: { width: 1 } })),
};
