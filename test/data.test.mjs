// Data as it comes: gaps, texts for numbers, too few or too many values, awkward names.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { bchart, compareRuns, echarts, make } from './helpers.mjs';

const axes = { xAxis: { data: ['a', 'b', 'c', 'd'] }, yAxis: {} }, plane = { xAxis: {}, yAxis: {} };
/** Every kind of series with sensible data: what goes around it, and items of it. */
const KINDS = {
  line: [axes, [1, 3, 2, 4]], bar: [axes, [1, 3, 2, 4]], pictorialBar: [axes, [1, 3, 2, 4]],
  scatter: [plane, [[1, 2], [3, 4], [5, 3]]], effectScatter: [plane, [[1, 2], [3, 4], [5, 3]]],
  candlestick: [axes, [[1, 2, 0, 3], [2, 1, 0, 3], [1, 3, 1, 4]]], boxplot: [axes, [[1, 2, 3, 4, 5], [2, 3, 4, 5, 6]]],
  heatmap: [{ xAxis: { data: ['a', 'b'] }, yAxis: { data: ['p', 'q'] }, visualMap: { min: 0, max: 5 } }, [[0, 0, 1], [0, 1, 2], [1, 0, 3], [1, 1, 4]]],
  pie: [{}, [{ name: 'x', value: 1 }, { name: 'y', value: 2 }]], funnel: [{}, [{ name: 'x', value: 1 }, { name: 'y', value: 2 }]], gauge: [{}, [{ name: 'x', value: 40 }]],
  radar: [{ radar: { indicator: [{ name: 'p', max: 5 }, { name: 'q', max: 5 }, { name: 'r', max: 5 }] } }, [[1, 2, 3], [3, 2, 1]]],
  parallel: [{ parallelAxis: [{ dim: 0 }, { dim: 1 }, { dim: 2 }] }, [[1, 2, 3], [3, 2, 1]]],
  themeRiver: [{ singleAxis: { type: 'value' } }, [[1, 5, 'x'], [2, 6, 'x'], [1, 3, 'y'], [2, 4, 'y']]],
  lines: [plane, [{ coords: [[1, 1], [2, 2]] }, { coords: [[2, 1], [1, 2]] }]],
  tree: [{}, [{ name: 'r', children: [{ name: 's', value: 1 }, { name: 't', value: 2 }] }]],
  treemap: [{}, [{ name: 'r', value: 3, children: [{ name: 's', value: 1 }, { name: 't', value: 2 }] }, { name: 'u', value: 4 }]],
  sunburst: [{}, [{ name: 'r', value: 3, children: [{ name: 's', value: 1 }, { name: 't', value: 2 }] }, { name: 'u', value: 4 }]],
  graph: [{}, [{ name: 'x', x: 1, y: 1 }, { name: 'y', x: 5, y: 5 }], { links: [{ source: 'x', target: 'y' }] }],
  sankey: [{}, [{ name: 'x' }, { name: 'y' }], { links: [{ source: 'x', target: 'y', value: 3 }] }],
  chord: [{}, [{ name: 'x' }, { name: 'y' }], { links: [{ source: 'x', target: 'y', value: 3 }] }],
};
const ODD = {
  'no data': () => undefined, 'null': () => null, 'an empty list': () => [],
  'gaps': items => [null, items[0], undefined, items[1] ?? null, '-', NaN, {}],
  'empty values': items => [{ value: null }, { value: undefined }, { value: '-' }, { value: '' }, { value: NaN }, { value: [] }, { value: [null, null, null] }, items[0]],
  'texts': items => items.map(item => typeof item === 'number' ? String(item) : Array.isArray(item) ? item.map(v => typeof v === 'number' ? ` ${v} ` : v) : item).concat(['none', 'true']),
  'infinite': items => [Infinity, -Infinity, [Infinity, -Infinity, Infinity, 1, 2], items[0]],
  'zeros': items => JSON.parse(JSON.stringify(items).replace(/(?<=[:[,])-?\d+(\.\d+)?/g, '0')),
  'negative': items => JSON.parse(JSON.stringify(items).replace(/(?<=[:[,])(\d+)/g, '-$1')),
  'huge': items => JSON.parse(JSON.stringify(items).replace(/(?<=[:[,])(\d+)/g, '$1e300')),
  'one item': items => [items[0]],
  'the same item again': items => Array.from({ length: 5 }, () => items[0]),
  'too many values': items => items.map(item => Array.isArray(item) ? [...item, 7, 8, 9] : item).concat([[1, 2, 3, 4, 5, 6, 7, 8]]),
  'too few values': () => [[1], [], [2]],
  'booleans and dates': () => [true, false, new Date(0), [new Date(0), true]],
};

/** Attributes with something that is not a number show nothing, and an error in the console of the browser. */
const broken = svg => svg.match(/ [\w-]+="[^"]*(NaN|undefined|Infinity|null)[^"]*"/)?.[0];

for (const [type, [around, items, more]] of Object.entries(KINDS)) {
  test(`${type}: odd data is drawn as far as possible`, () => {
    for (const [what, odd] of Object.entries(ODD)) {
      const series = { type, label: { show: true }, ...more, data: odd(items) };
      const chart = make(bchart, { animation: false, tooltip: {}, legend: {}, ...around, series: [series] });
      const first = chart.renderToSVGString();
      assert.equal(broken(first), undefined, `${type} with ${what}`);
      // There and back again.
      chart.setOption({ series: [{ data: items }] });
      assert.equal(broken(chart.renderToSVGString()), undefined, `${type} after ${what}`);
      chart.setOption({ series: [series] });
      assert.equal(broken(chart.renderToSVGString()), undefined, `${type} again with ${what}`);
      chart.dispatchAction({ type: 'highlight', seriesIndex: 0 });
      chart.dispatchAction({ type: 'showTip', seriesIndex: 0, dataIndex: 0 });
      chart.dispose();
    }
  });
}

const NAMES = ['constructor', '__proto__', 'toString', 'hasOwnProperty', 'valueOf', ''];
test('names that objects already have', () => {
  const pairs = NAMES.map((name, i) => ({ name, value: i + 1 })), links = NAMES.slice(1).map((name, i) => ({ source: NAMES[i], target: name, value: 1 }));
  const options = [
    { legend: {}, xAxis: { data: NAMES }, yAxis: {}, series: NAMES.map((name, i) => ({ name, type: 'bar', stack: name, data: NAMES.map((_, j) => i + j + 1) })) },
    { legend: {}, series: [{ type: 'pie', data: pairs }] }, { legend: {}, series: [{ type: 'funnel', data: pairs }] },
    { series: [{ type: 'graph', layout: 'circular', categories: NAMES.map(name => ({ name })), data: pairs.map((item, i) => ({ ...item, category: i })), links }], legend: {} },
    { series: [{ type: 'sankey', data: pairs.slice(0, 5), links: links.slice(0, 4) }] }, { series: [{ type: 'chord', data: pairs, links }] },
    { series: [{ type: 'treemap', data: pairs }] }, { series: [{ type: 'sunburst', data: pairs }] }, { series: [{ type: 'tree', data: [{ name: 'root', children: pairs }] }] },
    { singleAxis: {}, legend: {}, series: [{ type: 'themeRiver', data: NAMES.flatMap(name => [[1, 2, name], [2, 3, name]]) }] },
    { radar: { indicator: NAMES.map(name => ({ name, max: 9 })) }, series: [{ type: 'radar', data: [{ name: 'constructor', value: [1, 2, 3, 4, 5, 6] }] }] },
    { visualMap: { type: 'piecewise', categories: NAMES, dimension: 1, inRange: { color: { constructor: '#f00', '': '#0f0' } } }, xAxis: {}, yAxis: {}, series: [{ type: 'scatter', encode: { x: 0, y: 0 }, data: NAMES.map((name, i) => [i, name]) }] },
    { dataset: { source: NAMES.map((name, i) => ({ constructor: name, toString: i })) }, xAxis: { type: 'category' }, yAxis: {}, series: [{ type: 'bar' }] },
    { title: { text: '{constructor|x}{toString|y}', textStyle: { rich: { toString: { color: 'red' } } } } },
  ];
  for (const [i, option] of options.entries()) {
    const chart = make(bchart, { animation: false, tooltip: {}, ...option });
    assert.equal(broken(chart.renderToSVGString()), undefined, `option ${i}`);
    for (const name of NAMES) {
      chart.dispatchAction({ type: 'legendToggleSelect', name });
      chart.dispatchAction({ type: 'highlight', name });
      if (option.legend && name && name !== '__proto__') assert.equal(chart.getOption().legend[0].selected[name], false, `legend ${i}: ${name}`);
    }
    assert.equal(broken(chart.renderToSVGString()), undefined, `option ${i} without its items`);
    chart.dispose();
  }
  assert.equal(Object.keys(Object.prototype).length, 0);
});

test('values are read as ECharts reads them', () => {
  const values = [1, '2', ' 3 ', '4px', '', '-', null, undefined, NaN, true, false, Infinity, -0, 1e300, '1e3', '0x10', [5], { value: 6 }, { value: '7' }, { value: [8, 9] }, new Date(1000)];
  for (const type of ['value', 'time', 'log', 'category']) {
    const [theirs, ours] = compareRuns(chart => {
      chart.setOption({ xAxis: { type: 'category' }, yAxis: { type }, series: [{ type: 'line', data: values }] });
      const data = chart.getModel().getSeriesByIndex(0).getData();
      return [data.count(), data.mapArray('y', v => String(v)), data.mapArray('x', v => String(v)), data.mapArray(i => String(data.getRawValue?.(i)))];
    });
    assert.deepEqual(ours, theirs, `${type} axis`);
  }
});

test('typed arrays, flat and nested', () => {
  const [theirs, ours] = compareRuns(chart => {
    chart.setOption({ xAxis: {}, yAxis: {}, series: [
      { type: 'scatter', dimensions: ['x', 'y'], data: new Float64Array([1, 2, 3, 4, 5, NaN]) }, { type: 'scatter', data: [new Float32Array([1, 2]), new Float32Array([3, 4])] }, { type: 'line', dimensions: ['x', 'y'], data: new Float32Array([1, 5, 2, 7]) },
    ] });
    return chart.getModel().getSeries().map(series => { const data = series.getData(); return [data.count(), ...['x', 'y'].map(d => data.mapArray(d, v => String(v)))]; });
  });
  assert.deepEqual(ours, theirs);
});

test('rows appended to a series', () => {
  const read = lib => {
    const chart = make(lib, { xAxis: {}, yAxis: {}, series: [{ type: 'scatter', data: [[1, 2]] }] });
    chart.appendData({ seriesIndex: 0, data: [[3, 4], [5, 6]] });
    chart.resize();
    const data = chart.getModel().getSeriesByIndex(0).getData(), result = [data.count(), data.mapArray('x', v => v), data.getDataExtent('y')];
    chart.dispose();
    return result;
  };
  assert.deepEqual(read(bchart), read(echarts));
});

test('items keep their identity: own ids, names, places', () => {
  const cases = {
    categories: { ...axes, series: [{ type: 'bar', data: [1, 2, 3, 4] }] },
    'repeated categories': { xAxis: { data: ['a', 'b', 'a', 'a'] }, yAxis: {}, series: [{ type: 'bar', data: [1, 2, 3, 4] }] },
    'points on categories': { ...axes, series: [{ type: 'scatter', data: [['a', 1], ['b', 2], ['a', 3], ['c', 4], ['b', 5]] }] },
    'after a filter': { ...axes, dataZoom: [{ type: 'inside', yAxisIndex: 0, startValue: 2.5, endValue: 9 }], series: [{ type: 'scatter', data: [['a', 1], ['b', 2], ['a', 3], ['c', 4], ['b', 5]] }] },
    'no names': { ...plane, series: [{ type: 'scatter', data: [[1, 2], [3, 4]] }] },
    'ids and names': { series: [{ type: 'pie', data: [{ id: 'one', name: 'x', value: 1 }, { name: 'x', value: 2 }, { name: 'x', value: 3 }, { value: 4 }, 5, { id: 7, value: 6 }] }] },
    'an id dimension': { dataset: { dimensions: ['key', 'v'], source: [['p', 1], ['q', 2], ['p', 3]] }, ...axes, series: [{ type: 'bar', encode: { y: 'v', itemId: 'key' } }] },
    'a name dimension': { dataset: { dimensions: ['key', 'x', 'v'], source: [['p', 1, 1], ['q', 2, 2], ['p', 3, 3]] }, ...plane, series: [{ type: 'scatter', encode: { x: 'x', y: 'v', itemName: 'key' } }] },
    'typed arrays': { ...axes, series: [{ type: 'bar', dimensions: ['x', 'y'], data: new Float64Array([0, 5, 1, 6, 1, 7]) }] },
    tree: { series: [{ type: 'tree', data: [{ name: 'r', children: [{ name: 's' }, { name: 's' }, { children: [{ name: 'r' }] }] }] }] },
    graph: { series: [{ type: 'graph', layout: 'none', data: [{ name: 'x', x: 1, y: 1 }, { id: 'k', name: 'x', x: 2, y: 2 }], links: [] }] },
  };
  for (const [name, option] of Object.entries(cases)) {
    const [theirs, ours] = compareRuns(chart => { chart.setOption(option); const data = chart.getModel().getSeriesByIndex(0).getData(); return Array.from({ length: data.count() }, (_, i) => data.getId(i)); });
    assert.deepEqual(ours, theirs, name);
  }
});

test('long data zoomed in one direction, then in the other', () => {
  // Above 4096 rows the core does the filtering.
  for (const n of [3000, 9000]) {
    const rows = Array.from({ length: n }, (_, i) => [i, (i * 7919) % n]), holes = rows.map(([x, y], i) => [x, i % 50 ? y : NaN]);
    for (const [name, data] of [['sorted', rows], ['mixed', rows.map(([x, y]) => [y, x])], ['with holes', holes]]) {
      for (const filterMode of ['filter', 'weakFilter', 'empty']) {
        const [theirs, ours] = compareRuns(chart => {
          const zoom = (axis, start, end) => ({ type: 'inside', [axis]: 0, start, end, filterMode });
          chart.setOption({ ...plane, animation: false, dataZoom: [zoom('xAxisIndex', 30, 60), zoom('yAxisIndex', 20, 90)], series: [{ type: 'scatter', data }] });
          const shown = chart.getModel().getSeriesByIndex(0).getData(), last = shown.count() - 1;
          return [shown.count(), ...[0, 1, 700, last].map(i => [shown.get('x', i), shown.get('y', i), shown.getRawIndex(i)]), shown.getDataExtent('x'), shown.getDataExtent('y')];
        });
        assert.deepEqual(ours, theirs, `${n} rows, ${name}, ${filterMode}`);
      }
    }
  }
});

test('replaced data can still be read by whoever kept it', () => {
  const chart = make(bchart, null), n = 6000, flat = Float64Array.from({ length: 2 * n }, (_, i) => i);
  const get = () => chart.getModel().getSeriesByIndex(0).getData();
  chart.setOption({ ...plane, series: [{ type: 'line', stack: 's', dimensions: ['x', 'y'], data: flat }, { type: 'line', stack: 's', dimensions: ['x', 'y'], data: flat }] });
  const kept = get(), upper = chart.getModel().getSeriesByIndex(1).getData(), stacked = upper.getCalculationInfo('stackResultDimension');
  const read = () => [kept.get('x', 5000), kept.get('y', 5000), kept.getDataExtent('y'), upper.get(stacked, 5000), kept.isSorted('x'), kept.count()];
  const before = read();
  chart.setOption({ series: [{ data: flat.map(v => -v) }, { data: flat.map(v => -2 * v) }] });
  assert.deepEqual(read(), before);
  assert.equal(get().get('y', 5000), -10001);
  chart.dispose();
  assert.deepEqual(read(), before);
});

test('extents of values within limits', () => {
  for (const data of [[[0, -3], [1, 0], [2, 5], [3, null], [4, 9]], Array.from({ length: 5000 }, (_, i) => [i, (i * 7919) % 101 - 50])]) {
    const [theirs, ours] = compareRuns(chart => {
      chart.setOption({ ...plane, animation: false, series: [{ type: 'scatter', data }] });
      const shown = chart.getModel().getSeriesByIndex(0).getData();
      return [undefined, null, { g: 0 }, { g: -3 }, { ge: 0 }, { ge: -3, l: 5 }, { le: 5 }, { g: 100 }].map(filter => shown.getStore().getDataExtent(shown.getDimensionIndex('y'), filter));
    });
    assert.deepEqual(ours, theirs);
  }
});
