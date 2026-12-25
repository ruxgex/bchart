// What fades when something is highlighted: nearby, in the same axes, or everywhere.
const box = (left, top) => ({ left, top, width: 270, height: 180 }), names = ['a', 'b', 'c', 'd'];
const bar = (name, i, data, focus, blurScope, more) => ({ name, type: 'bar', xAxisIndex: i, yAxisIndex: i, data, emphasis: { focus, blurScope }, ...more });
option = {
  legend: { top: 0 },
  grid: [box(40, 40), box(400, 40), box(40, 300)],
  xAxis: [0, 1, 2].map(i => ({ gridIndex: i, data: names })),
  yAxis: [0, 1, 2].map(i => ({ gridIndex: i })),
  series: [
    bar('own axes', 0, [1, 2, 3, 4], 'series', 'coordinateSystem'), bar('self', 0, [4, 3, 2, 1], 'self', 'series'),
    bar('everywhere', 1, [2, 5, 3, 4], 'series', 'global'), { ...bar('line', 1, [3, 1, 4, 2], 'series', 'coordinateSystem'), type: 'line', areaStyle: {}, blur: { lineStyle: { opacity: 0.4 }, areaStyle: { opacity: 0.05 } } },
    bar('self everywhere', 2, [3, 2, 4, 1], 'self', 'global', { label: { show: true }, blur: { itemStyle: { opacity: 0.4 }, label: { color: '#c33' } } }), bar('none', 2, [1, 3, 2, 2], 'none', 'coordinateSystem', { select: { itemStyle: { color: '#222' } }, selectedMode: 'series' }),
    { name: 'pie', type: 'pie', radius: 70, center: [540, 390], data: [{ name: 'x', value: 1 }, { name: 'y', value: 2 }, { name: 'z', value: 3 }], emphasis: { focus: 'self' } },
  ],
};
