// Marks of every kind, in all the ways to say where they are, with tooltips and looks of their own.
const days = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'];
option = {
  tooltip: { trigger: 'item' },
  legend: { data: ['High', 'Low'] },
  grid: { left: 60, right: 90, top: 60, bottom: 70 },
  dataZoom: [{ type: 'inside' }, { type: 'slider', height: 20, bottom: 15 }],
  xAxis: { type: 'category', data: days },
  yAxis: { type: 'value', max: 40 },
  series: [
    {
      name: 'High', type: 'line', data: [20, 32, 21, 34, 29, 33, 28],
      markPoint: {
        data: [{ type: 'max', name: 'top' }, { type: 'min', name: 'bottom', tooltip: { formatter: 'the lowest: {c}' } }, { name: 'fixed', coord: ['Wed', 10], value: 'here', symbol: 'rect', symbolSize: [50, 24] }, { name: 'corner', x: 100, y: 90, symbol: 'circle', symbolSize: 30, value: 7 }],
        tooltip: { backgroundColor: '#fe8' },
        emphasis: { itemStyle: { color: '#c33' } },
      },
      markLine: {
        data: [{ type: 'average', name: 'mean' }, { yAxis: 36, name: 'limit', lineStyle: { color: '#c33' }, label: { formatter: 'limit {c}' } }, [{ name: 'trend', coord: ['Mon', 5], symbol: 'circle' }, { coord: ['Sun', 25] }], [{ type: 'min', name: 'low to high' }, { type: 'max' }]],
        emphasis: { lineStyle: { width: 5 }, label: { fontWeight: 'bold' } },
      },
    },
    {
      name: 'Low', type: 'line', data: [8, 6, 12, 9, 14, 11, 7],
      markArea: {
        itemStyle: { color: 'rgba(120, 180, 90, 0.3)' },
        emphasis: { itemStyle: { color: 'rgba(120, 180, 90, 0.7)' }, label: { color: '#000' } },
        data: [[{ name: 'midweek', xAxis: 'Tue' }, { xAxis: 'Thu' }], [{ name: 'band', yAxis: 2 }, { yAxis: 5 }], [{ name: 'corner to corner', coord: ['Fri', 16], itemStyle: { color: 'rgba(90, 120, 220, 0.3)' }, tooltip: { formatter: 'own words' } }, { coord: ['Sat', 24] }]],
      },
    },
  ],
};
