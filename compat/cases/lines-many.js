// Thousands of lines without `large`: straight ones, bent ones, and lines with many points, some with a look of their own.
const random = (seed => () => { seed = (seed * 16807) % 2147483647; return seed / 2147483647; })(3);
const grid = [[40, 30], [380, 30], [40, 290], [380, 290]].map(([left, top]) => ({ left, top, width: 270, height: 200 }));
const places = Array.from({ length: 60 }, () => [random() * 100, random() * 100]), pick = () => places[Math.floor(random() ** 2 * 60)];
const flights = (n, extra) => Array.from({ length: n }, (_, i) => ({ fromName: `a${i}`, toName: `b${i}`, coords: [pick(), pick()].map(([x, y]) => [x + random() * 4, y + random() * 4]), value: i, ...extra?.(i) }));
const walk = () => { let [x, y] = pick(); return Array.from({ length: 12 }, () => [x += random() * 6 - 3, y += random() * 6 - 3]); };

option = {
  animation: false,
  tooltip: {},
  grid,
  xAxis: grid.map((_, i) => ({ gridIndex: i, min: 0, max: 100 })),
  yAxis: grid.map((_, i) => ({ gridIndex: i, min: 0, max: 100 })),
  visualMap: { show: false, seriesIndex: 1, min: 0, max: 2200, inRange: { color: ['#2166ac', '#b2182b'] } },
  series: [
    { name: 'straight', type: 'lines', coordinateSystem: 'cartesian2d', lineStyle: { width: 1, opacity: 0.2, color: '#a40' }, data: flights(2200) },
    { name: 'bent', type: 'lines', coordinateSystem: 'cartesian2d', xAxisIndex: 1, yAxisIndex: 1, lineStyle: { width: 1, opacity: 0.3, curveness: 0.3 }, data: flights(2200) },
    { name: 'walks', type: 'lines', coordinateSystem: 'cartesian2d', xAxisIndex: 2, yAxisIndex: 2, polyline: true, lineStyle: { width: 1.5, opacity: 0.25, color: '#063' }, emphasis: { focus: 'self' }, data: Array.from({ length: 2100 }, () => ({ coords: walk() })) },
    { name: 'special', type: 'lines', coordinateSystem: 'cartesian2d', xAxisIndex: 3, yAxisIndex: 3, lineStyle: { width: 1, opacity: 0.2, curveness: 0.2 }, data: flights(2200, i => i % 500 === 7 || i === 2199 ? { lineStyle: { color: '#c0f', width: 3, opacity: 1 } } : {}) }
  ]
};
