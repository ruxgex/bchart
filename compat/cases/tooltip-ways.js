// Tooltips by callback, as DOM nodes, at fixed places, for components, and on click only.
const box = (left, top) => ({ left, top, width: 250, height: 170 });
option = {
  title: [{ text: 'hover me', left: 10, top: 5, tooltip: { show: true, formatter: 'of the title' }, triggerEvent: true }],
  tooltip: { trigger: 'item', order: 'valueDesc' },
  legend: { top: 5, tooltip: { show: true, formatter: p => 'legend ' + p.name } },
  grid: [box(50, 50), box(400, 50), box(50, 300), box(400, 300)],
  xAxis: [0, 1, 2, 3].map(i => ({ gridIndex: i, type: 'category', data: ['a', 'b', 'c', 'd'], name: 'x' + i, tooltip: { show: i === 0, formatter: p => 'axis ' + p.name }, triggerEvent: true })),
  yAxis: [0, 1, 2, 3].map(i => ({ gridIndex: i })),
  series: [
    { name: 'later', type: 'bar', data: [1, 2, 3, 4], tooltip: { formatter: (p, ticket, done) => { setTimeout(() => done(ticket, 'arrived ' + p.name), 1); return 'loading ' + p.name; } } },
    { name: 'node', type: 'bar', xAxisIndex: 1, yAxisIndex: 1, data: [4, 3, 2, 1], tooltip: { formatter: p => { const el = document.createElement('b'); el.textContent = p.seriesName + ' ' + p.value; return el; }, position: ['50%', '50%'], extraCssText: 'box-shadow: none; border-radius: 0', className: 'mine' } },
    { name: 'inside', type: 'bar', xAxisIndex: 2, yAxisIndex: 2, data: [2, 4, 1, 3], tooltip: { position: 'inside', formatter: '{a}: {b}={c}', textStyle: { fontSize: 11 }, padding: 3, borderColor: '#c00' } },
    { name: 'corner', type: 'bar', xAxisIndex: 3, yAxisIndex: 3, data: [{ value: 3, tooltip: { formatter: 'only this one' } }, 1, 2, { value: 5, tooltip: { show: false } }], tooltip: { position: (point, params, dom, rect, size) => [size.viewSize[0] - size.contentSize[0] - 5, 5], backgroundColor: 'rgba(50, 50, 80, 0.9)', textStyle: { color: '#fff' } } },
  ],
};
