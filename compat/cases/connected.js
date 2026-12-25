// Two charts that do everything together.
const days = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'];
const make = (data, more) => ({
  tooltip: { trigger: 'axis' },
  legend: { top: 4 },
  grid: { left: 50, right: 60, top: 40, bottom: 50 },
  toolbox: { feature: { restore: {}, dataZoom: {}, magicType: { type: ['bar', 'line'] } }, right: 10 },
  dataZoom: [{ type: 'slider', height: 14, bottom: 6 }, { type: 'inside' }],
  xAxis: { type: 'category', data: days },
  yAxis: {},
  series: data.map((values, i) => ({ name: 'ab'[i], type: 'bar', data: values, emphasis: { focus: 'series' }, selectedMode: 'single', ...more })),
});
myChart.resize({ height: 262 });
const box = document.createElement('div');
box.style.cssText = 'position: absolute; left: 0; top: 262px; width: 700px; height: 262px';
document.body.append(box);
const other = window.other = echarts.init(box);
other.setOption(make([[5, 3, 4, 8, 6, 7, 2], [2, 6, 5, 3, 4, 1, 7]]));
other.group = 'both';
myChart.group = 'both';
echarts.connect('both');
option = make([[1, 2, 3, 4, 5, 6, 7], [7, 6, 5, 4, 3, 2, 1]]);
