// Markers that move aside instead of covering each other, on category and on single axes.
const values = Array.from({ length: 160 }, (_, i) => 5 + 3 * Math.sin(i * 12.9898) * Math.cos(i * 4.1414));
option = {
  grid: { left: 40, right: 260, top: 20, bottom: 30 },
  xAxis: { type: 'category', data: ['a', 'b', 'c'], jitter: 120, jitterOverlap: false },
  yAxis: {},
  singleAxis: [
    { type: 'value', left: 480, right: 20, top: 40, height: 180, jitter: 170, jitterOverlap: false, jitterMargin: 0 },
    { type: 'value', orient: 'vertical', position: 'left', left: 500, width: 170, top: 280, bottom: 30, jitter: 160, jitterOverlap: false, scale: true }
  ],
  series: [
    { type: 'scatter', symbolSize: 7, data: values.map((v, i) => [i % 3, v]) },
    { type: 'scatter', symbolSize: [9, 5], symbol: 'rect', data: values.slice(0, 40).map((v, i) => [i % 3, v + 0.1]) },
    { type: 'scatter', coordinateSystem: 'singleAxis', singleAxisIndex: 0, symbolSize: (v) => 3 + v, data: values.slice(0, 90) },
    { type: 'scatter', coordinateSystem: 'singleAxis', singleAxisIndex: 1, symbolSize: 8, data: values.slice(0, 90) }
  ]
};
