// The charts that are measured. Runs in the page; both libraries get the same data.
(() => {
  const random = seed => () => {
    seed = seed + 0x6D2B79F5 | 0;
    let t = Math.imul(seed ^ seed >>> 15, 1 | seed);
    t = t + Math.imul(t ^ t >>> 7, 61 | t) ^ t;
    return ((t ^ t >>> 14) >>> 0) / 4294967296;
  };
  const walk = (n, seed) => { const next = random(seed), out = new Array(n); let v = 100; for (let i = 0; i < n; i++) out[i] = v += next() - 0.5; return out; };
  const normal = next => Math.sqrt(-2 * Math.log(1 - next())) * Math.cos(2 * Math.PI * next());
  const cloud = (n, seed) => { const next = random(seed), out = new Float32Array(n * 2); for (let i = 0; i < n; i++) { out[i * 2] = normal(next) * 10; out[i * 2 + 1] = normal(next) * 10; } return out; };
  const pairs = flat => Array.from({ length: flat.length / 2 }, (_, i) => [flat[i * 2], flat[i * 2 + 1]]);
  const names = n => Array.from({ length: n }, (_, i) => 'c' + i);
  const xy = { xAxis: { type: 'value', scale: true }, yAxis: { type: 'value', scale: true } };
  const still = { animation: false };
  const line = (n, seed, extra) => ({ ...still, xAxis: { type: 'category', data: names(n) }, yAxis: { type: 'value', scale: true }, series: [{ type: 'line', data: walk(n, seed), showSymbol: false, ...extra }] });
  const candles = (n, seed) => { const next = random(seed), out = []; let v = 100; for (let i = 0; i < n; i++) { const open = v, close = v += (next() - 0.5) * 4; out.push([open, close, Math.min(open, close) - next() * 2, Math.max(open, close) + next() * 2]); } return out; };
  let serial = 0;
  const branch = (breadth, depth, next) => ({ name: 'n' + serial++, value: Math.ceil(next() * 100), ...depth ? { children: Array.from({ length: breadth }, () => branch(breadth, depth - 1, next)) } : {} });
  const tree = (breadth, depth, next) => { serial = 0; return branch(breadth, depth, next); };

  const routes = (n, seed) => { const next = random(seed + 1), out = new Float64Array(n * 5); for (let i = 0; i < n; i++) { const x = next() * 100, y = next() * 100; out.set([2, x, y, x + normal(next) * 3, y + normal(next) * 3], i * 5); } return out; };

  /** The option of round `i`: round 0 is the first drawing, the others are updates. With `more`, an update adds rows to those that are there. */
  window.CASES = {
    'bar 1k': i => ({ ...still, xAxis: { type: 'category', data: names(1000) }, yAxis: {}, series: [{ type: 'bar', data: walk(1000, i) }] }),
    'bar 10k': i => ({ ...still, xAxis: { type: 'category', data: names(1e4) }, yAxis: {}, series: [{ type: 'bar', data: walk(1e4, i) }] }),
    'coloured bar 10k': i => ({ ...still, visualMap: { min: 0, max: 200 }, xAxis: { type: 'category', data: names(1e4) }, yAxis: {}, series: [{ type: 'bar', data: walk(1e4, i) }] }),
    'bar 100k': i => ({ ...still, xAxis: { type: 'category', data: names(1e5) }, yAxis: {}, series: [{ type: 'bar', large: true, data: walk(1e5, i) }] }),
    'line 1k': i => line(1000, i),
    'line 1k with symbols': i => line(1000, i, { showSymbol: true, showAllSymbol: true }),
    'line 100k': i => line(1e5, i),
    'line 1M': i => ({ ...still, ...xy, series: [{ type: 'line', showSymbol: false, data: (() => { const y = walk(1e6, i), out = new Float64Array(2e6); for (let k = 0; k < 1e6; k++) { out[k * 2] = k; out[k * 2 + 1] = y[k]; } return out; })(), dimensions: ['x', 'y'] }] }),
    '20 lines of 10k': i => ({ ...still, xAxis: { type: 'category', data: names(1e4) }, yAxis: { scale: true }, series: Array.from({ length: 20 }, (_, k) => ({ type: 'line', showSymbol: false, data: walk(1e4, i * 20 + k) })) }),
    'area stack 5 × 2k': i => ({ ...still, xAxis: { type: 'category', data: names(2000) }, yAxis: {}, series: Array.from({ length: 5 }, (_, k) => ({ type: 'line', stack: 'a', areaStyle: {}, showSymbol: false, data: walk(2000, i * 5 + k) })) }),
    'scatter 1k': i => ({ ...still, ...xy, series: [{ type: 'scatter', data: pairs(cloud(1000, i)) }] }),
    'scatter 10k': i => ({ ...still, ...xy, series: [{ type: 'scatter', symbolSize: 5, data: pairs(cloud(1e4, i)) }] }),
    'scatter 100k': i => ({ ...still, ...xy, series: [{ type: 'scatter', symbolSize: 3, large: true, data: cloud(1e5, i) }] }),
    'scatter 1M': (i, count = 1e6) => ({ ...still, ...xy, series: [{ type: 'scatter', symbolSize: 2, large: true, data: cloud(count, i), itemStyle: { opacity: 0.4 } }] }),
    'coloured scatter 10k': i => ({ ...still, ...xy, visualMap: { min: -30, max: 30, dimension: 1 }, series: [{ type: 'scatter', symbolSize: 5, data: pairs(cloud(1e4, i)) }] }),
    'coloured scatter 100k': i => ({ ...still, ...xy, visualMap: { min: -30, max: 30, dimension: 1 }, series: [{ type: 'scatter', symbolSize: 4, dimensions: ['x', 'y'], data: cloud(1e5, i) }] }),
    'bubbles 10k': i => { const next = random(i + 9); return { ...still, ...xy, visualMap: { min: 0, max: 1, dimension: 2, inRange: { symbolSize: [4, 30] } }, series: [{ type: 'scatter', itemStyle: { opacity: 0.5 }, data: pairs(cloud(1e4, i)).map(row => [...row, next()]) }] }; },
    '25k more on 1M points': Object.assign(i => ({ ...still, ...xy, xAxis: { min: -60, max: 60 }, yAxis: { min: -60, max: 60 }, series: [{ type: 'scatter', symbolSize: 2, large: true, dimensions: ['x', 'y'], data: cloud(1e6, i), itemStyle: { opacity: 0.4 } }] }), { more: i => cloud(25000, i + 77) }),
    'routes 100k': i => ({ ...still, ...xy, series: [{ type: 'lines', coordinateSystem: 'cartesian2d', large: true, lineStyle: { width: 0.5, opacity: 0.5 }, data: routes(1e5, i) }] }),
    'candlestick 1k': i => ({ ...still, xAxis: { type: 'category', data: names(1000) }, yAxis: { scale: true }, series: [{ type: 'candlestick', data: candles(1000, i) }] }),
    'candlestick 200k': i => ({ ...still, xAxis: { type: 'category', data: names(2e5) }, yAxis: { scale: true }, series: [{ type: 'candlestick', large: true, data: candles(2e5, i) }] }),
    'heatmap 100 × 100': i => { const next = random(i + 1); return { ...still, xAxis: { type: 'category', data: names(100) }, yAxis: { type: 'category', data: names(100) }, visualMap: { min: 0, max: 1 }, series: [{ type: 'heatmap', data: Array.from({ length: 1e4 }, (_, k) => [k % 100, Math.floor(k / 100), next()]) }] }; },
    'heatmap 500 × 400': i => { const next = random(i + 1); return { ...still, xAxis: { type: 'category', data: names(500) }, yAxis: { type: 'category', data: names(400) }, visualMap: { min: 0, max: 1 }, series: [{ type: 'heatmap', data: Array.from({ length: 2e5 }, (_, k) => [k % 500, Math.floor(k / 500), next()]) }] }; },
    'pie 100': i => { const next = random(i + 1); return { ...still, series: [{ type: 'pie', data: names(100).map(name => ({ name, value: next() + 0.1 })) }] }; },
    'treemap 4k': i => ({ ...still, series: [{ type: 'treemap', animation: false, data: tree(8, 4, random(i + 1)).children }] }),
    'sunburst 600': i => ({ ...still, series: [{ type: 'sunburst', data: tree(8, 3, random(i + 1)).children }] }),
    'tree 1k': i => ({ ...still, series: [{ type: 'tree', initialTreeDepth: -1, data: [tree(10, 3, random(i + 1))] }] }),
    'sankey 500 links': i => {
      const next = random(i + 1), links = Array.from({ length: 500 }, () => { const layer = Math.floor(next() * 7); return { source: `l${layer}-${Math.floor(next() * 12)}`, target: `l${layer + 1}-${Math.floor(next() * 12)}`, value: next() * 10 + 1 }; });
      return { ...still, series: [{ type: 'sankey', data: Array.from({ length: 96 }, (_, k) => ({ name: `l${Math.floor(k / 12)}-${k % 12}` })), links }] };
    },
    'force graph 1k': i => {
      const next = random(i + 1);
      return { ...still, series: [{ type: 'graph', layout: 'force', force: { layoutAnimation: false }, data: Array.from({ length: 1000 }, (_, k) => ({ id: k + '', name: 'n' + k, symbolSize: 8, x: next() * 700, y: next() * 500 })), links: Array.from({ length: 1500 }, () => ({ source: Math.floor(next() * 1000), target: Math.floor(next() * 1000) })) }] };
    },
    'graph 4k, 12k edges': i => {
      const next = random(i + 1), n = 4000;
      return { ...still, series: [{ type: 'graph', layout: 'none', lineStyle: { opacity: 0.2 }, data: Array.from({ length: n }, (_, k) => ({ id: k + '', name: 'n' + k, symbolSize: 4, x: normal(next) * 300, y: normal(next) * 200, itemStyle: { color: ['#5470c6', '#91cc75', '#fac858'][k % 3] } })), links: Array.from({ length: 12000 }, () => ({ source: Math.floor(next() * n), target: Math.floor(next() * n) })) }] };
    },
    'parallel 2k × 8': i => { const next = random(i + 1); return { ...still, parallelAxis: Array.from({ length: 8 }, (_, dim) => ({ dim, name: 'd' + dim })), series: [{ type: 'parallel', lineStyle: { width: 1, opacity: 0.3 }, data: Array.from({ length: 2000 }, () => Array.from({ length: 8 }, next)) }] }; },
    'parallel 20k × 8': i => { const next = random(i + 1); return { ...still, parallelAxis: Array.from({ length: 8 }, (_, dim) => ({ dim, name: 'd' + dim })), series: [{ type: 'parallel', lineStyle: { width: 1, opacity: 0.05 }, data: Array.from({ length: 20000 }, () => Array.from({ length: 8 }, next)) }] }; },
    'radar 50': i => { const next = random(i + 1); return { ...still, radar: { indicator: names(8).map(name => ({ name, max: 1 })) }, series: [{ type: 'radar', data: Array.from({ length: 50 }, (_, k) => ({ name: 's' + k, value: Array.from({ length: 8 }, next) })) }] }; },
  };
})();
