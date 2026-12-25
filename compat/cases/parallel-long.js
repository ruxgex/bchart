// Thousands of lines: a plain series with some items of their own look, and one with colours by value.
const random = (seed => () => { seed = (seed * 16807) % 2147483647; return seed / 2147483647; })(11);
const lines = (n, shift) => Array.from({ length: n }, (_, i) => { const base = random(); return [i % 50, base * 80 + random() * 20, 100 - base * 60 + random() * 30 + shift, random() ** 2 * 100, ['low', 'middle', 'high'][Math.floor(random() * 3)]]; });
const axes = parallelIndex => [0, 1, 2, 3].map(dim => ({ dim, parallelIndex, name: `d${dim}` })).concat({ dim: 4, parallelIndex, name: 'kind', type: 'category', data: ['low', 'middle', 'high'] });
const first = lines(2400, 0);
first[1200] = { value: first[1200], lineStyle: { color: '#d00', width: 4, opacity: 1 } };
first[2399] = { value: [25, 95, 5, 95, 'high'], name: 'outlier', lineStyle: { width: 3, opacity: 1 }, emphasis: { lineStyle: { width: 6 } } };

option = {
  animation: false,
  parallel: [{ left: 60, right: 60, top: 40, height: 180 }, { left: 60, right: 100, top: 290, height: 190 }],
  parallelAxis: [...axes(0), ...axes(1)],
  visualMap: { type: 'continuous', min: 0, max: 100, dimension: 1, seriesIndex: 1, right: 5, bottom: 40, itemHeight: 90, calculable: true, inRange: { color: ['#2166ac', '#f7f7f7', '#b2182b'] } },
  series: [
    { name: 'plain', type: 'parallel', parallelIndex: 0, lineStyle: { width: 1, opacity: 0.15 }, emphasis: { lineStyle: { width: 3, opacity: 1 } }, selectedMode: 'multiple', select: { lineStyle: { color: '#0a0', width: 4, opacity: 1 } }, data: first },
    { name: 'coloured', type: 'parallel', parallelIndex: 1, smooth: true, lineStyle: { width: 1.5, opacity: 0.1 }, inactiveOpacity: 0.02, activeOpacity: 0.4, data: lines(3500, 10) }
  ]
};
