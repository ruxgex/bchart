// Ripples and travelling marks.
const box = (left, top) => ({ left, top, width: 270, height: 180 });
option = {
  grid: [box(40, 30), box(400, 30), box(40, 290), box(400, 290)],
  xAxis: [0, 1, 2, 3].map(i => ({ gridIndex: i, min: 0, max: 10 })),
  yAxis: [0, 1, 2, 3].map(i => ({ gridIndex: i, min: 0, max: 10 })),
  series: [
    { type: 'effectScatter', symbolSize: 15, data: [[2, 3], [5, 8], [8, 4]], rippleEffect: { scale: 4, period: 2, brushType: 'stroke' } },
    { type: 'effectScatter', xAxisIndex: 1, yAxisIndex: 1, symbol: 'rect', symbolSize: 15, showEffectOn: 'emphasis', data: [[2, 3], [5, 8], [8, 4]], rippleEffect: { number: 2, period: 3 }, emphasis: { scale: 2 } },
    { type: 'lines', coordinateSystem: 'cartesian2d', xAxisIndex: 2, yAxisIndex: 2, data: [{ coords: [[1, 1], [9, 8]] }, { coords: [[1, 8], [8, 1]], lineStyle: { curveness: 0.3 } }], symbol: ['none', 'arrow'], effect: { show: true, period: 2, symbol: 'arrow', symbolSize: 10, trailLength: 0 }, lineStyle: { width: 2 }, emphasis: { lineStyle: { width: 5 } } },
    { type: 'lines', coordinateSystem: 'cartesian2d', xAxisIndex: 3, yAxisIndex: 3, polyline: true, data: [{ coords: [[1, 1], [4, 8], [9, 5]] }, { coords: [[2, 9], [5, 2], [9, 9]] }], effect: { show: true, constantSpeed: 60, symbolSize: 6, roundTrip: true, color: '#d33' }, lineStyle: { width: 1 } },
  ],
};
