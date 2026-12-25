// Tooltips drawn on the canvas.
const days = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri'];
option = {
  tooltip: { renderMode: 'richText', trigger: 'axis', axisPointer: { type: 'cross' }, borderWidth: 1, valueFormatter: v => v + ' kg', confine: true },
  legend: {},
  xAxis: { type: 'category', data: days, name: 'Day' },
  yAxis: [{ type: 'value' }, { type: 'value' }],
  series: [
    { name: 'bars', type: 'bar', data: [12, 20, 15, 8, 17] },
    { name: 'line', type: 'line', yAxisIndex: 1, data: [120, 200, 150, 80, 170], itemStyle: { color: '#c63' } },
    { name: 'dots', type: 'scatter', data: [5, 9, 13, 11, 4], tooltip: { valueFormatter: v => v + ' pieces' } },
    { name: 'share', type: 'pie', radius: 40, center: [520, 110], data: [{ name: 'x', value: 3 }, { name: 'y', value: 5, tooltip: { formatter: '{b|own} {c}\nsecond line', textStyle: { rich: { b: { color: '#c33', fontWeight: 'bold' } } } } }], tooltip: { trigger: 'item' } },
  ],
};
