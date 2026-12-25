// The data as text, to read and to change.
option = {
  tooltip: {},
  legend: {},
  toolbox: { right: 20, feature: { dataView: { lang: ['The data', 'Shut', 'Apply'], backgroundColor: '#ffe', textColor: '#222', buttonColor: '#48c' }, restore: {} } },
  xAxis: { data: ['a', 'b', 'c', 'd'] },
  yAxis: [{}, { }],
  series: [{ name: 'one', type: 'bar', data: [1, 2, 3, 4] }, { name: 'two', type: 'line', data: [4, 3, 2, 1] }, { name: 'three', type: 'scatter', yAxisIndex: 1, data: [[0, 5], [1, 7], [2, 6]] }, { name: 'four', type: 'pie', radius: 40, center: [150, 100], data: [{ name: 'x', value: 2 }, { name: 'y', value: 3 }] }],
};
