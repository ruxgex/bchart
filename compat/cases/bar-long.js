// More bars than are worth an element each: stacks, negative values, a border, colours by value and of single items.
const n = 2600, walk = (from, step) => { let v = from; return Array.from({ length: n }, () => Math.round((v += (Math.random() - 0.5) * step) * 10) / 10); };
const names = Array.from({ length: n }, (_, i) => `day ${i}`);
const first = walk(10, 6), second = walk(20, 4).map(Math.abs);
first[40] = '-';
first[1300] = { value: 60, itemStyle: { color: '#d33' } };
option = {
  legend: {},
  tooltip: { trigger: 'item' },
  grid: [{ top: 40, height: 180 }, { bottom: 40, height: 180, left: 60 }],
  xAxis: [{ data: names }, { gridIndex: 1 }],
  yAxis: [{}, { gridIndex: 1, data: names, inverse: true }],
  visualMap: { show: false, seriesIndex: 3, min: 0, max: 40, inRange: { color: ['#9cf', '#036'] } },
  series: [
    { name: 'a', type: 'bar', stack: 's', data: first },
    { name: 'b', type: 'bar', stack: 's', data: second, itemStyle: { opacity: 0.6 } },
    { name: 'c', type: 'bar', data: walk(5, 2), itemStyle: { color: '#aaa', borderColor: '#000', borderWidth: 0.1 } },
    { name: 'd', type: 'bar', xAxisIndex: 1, yAxisIndex: 1, data: second },
  ],
};
