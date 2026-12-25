// Rows, clipped rows, borders, gaps, negative values, rotated symbols and labels of pictorial bars.
const base = { type: 'pictorialBar', label: { show: true, position: 'outside' } };
option = {
  grid: [{ left: 40, width: '40%', top: 20, height: '40%' }, { right: 40, width: '40%', top: 20, height: '40%' }, { left: 40, width: '40%', bottom: 30, height: '38%' }, { right: 40, width: '40%', bottom: 30, height: '38%' }],
  xAxis: [{ type: 'category', data: ['a', 'b', 'c', 'd'] }, { type: 'value', gridIndex: 1 }, { type: 'category', data: ['a', 'b', 'c', 'd'], gridIndex: 2 }, { type: 'value', gridIndex: 3, inverse: true }],
  yAxis: [{}, { type: 'category', data: ['a', 'b', 'c', 'd'], gridIndex: 1 }, { gridIndex: 2 }, { type: 'category', data: ['a', 'b', 'c', 'd'], gridIndex: 3 }],
  series: [
    { ...base, symbol: 'rect', symbolSize: ['60%', 10], symbolRepeat: true, itemStyle: { borderWidth: 2, borderColor: '#a00' }, data: [10, -7, { value: 5, symbolRepeat: false, symbolSize: ['100%', '100%'] }, '-'] },
    { ...base, xAxisIndex: 1, yAxisIndex: 1, symbol: 'triangle', symbolRotate: 30, symbolRepeat: 'fixed', symbolClip: true, symbolMargin: '10%!', symbolSize: 20, data: [30, -12, 18, 7] },
    { ...base, xAxisIndex: 1, yAxisIndex: 1, symbol: 'triangle', symbolRotate: 30, symbolRepeat: 'fixed', symbolMargin: '10%!', symbolSize: 20, itemStyle: { opacity: 0.2 }, label: { show: false }, data: [30, -12, 18, 7] },
    { ...base, xAxisIndex: 2, yAxisIndex: 2, symbol: 'diamond', symbolPosition: 'end', symbolSize: 24, symbolOffset: [0, '-50%'], itemStyle: { borderWidth: 3, borderColor: '#080' }, data: [10, -7, 5, 0] },
    { ...base, xAxisIndex: 3, yAxisIndex: 3, symbol: 'roundRect', symbolRepeat: 4, symbolSize: ['20%', '70%'], symbolBoundingData: 40, symbolRepeatDirection: 'start', data: [30, 12, 18, 7] }
  ]
};
