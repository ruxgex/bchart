// Labels that can be moved by hand, and labels put elsewhere by a function.
option = {
  xAxis: { max: 10 },
  yAxis: { max: 10 },
  series: [
    { type: 'scatter', symbolSize: 20, data: [[2, 3], [5, 7], [8, 4]], label: { show: true, formatter: 'p{@[0]}', position: 'top', fontSize: 16 }, labelLayout: { draggable: true }, labelLine: { show: true, lineStyle: { color: '#c33' } }, emphasis: { label: { color: '#c33' } } },
    { type: 'pie', radius: 60, center: [520, 130], data: [{ name: 'one', value: 3 }, { name: 'two', value: 5 }, { name: 'three', value: 2 }], labelLayout: params => ({ dx: params.dataIndex === 1 ? 10 : 0, dy: 5, fontSize: 14, draggable: true }), label: { color: '#333' } },
    { type: 'scatter', symbolSize: 12, itemStyle: { color: '#5a5' }, data: [[3, 8], [3.3, 8.2], [3.6, 8.1], [3.9, 8.3]], label: { show: true, formatter: 'crowded {@[1]}', position: 'right' }, labelLayout: { moveOverlap: 'shiftY', hideOverlap: false }, labelLine: { show: true } },
    { type: 'scatter', symbolSize: 12, itemStyle: { color: '#a5a' }, data: [[1, 1], [1.3, 1.1], [1.6, 1], [1.9, 1.2]], label: { show: true, formatter: 'hidden {@[0]}', position: 'right' }, labelLayout: { hideOverlap: true } },
  ],
};
