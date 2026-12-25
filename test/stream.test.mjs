// Data that keeps coming: `appendData` leaves the same behind as if all rows had been there from the start.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { bchart, compareRuns, make } from './helpers.mjs';
import { SeriesData, wasmBytesInUse } from './.built/internals.mjs';

/** Numbers without a pattern, the same ones every time. */
const noise = i => ((Math.imul(i + 1, 2654435761) >>> 0) % 10007) / 100;
/** The first portion is short, one goes past the length from which columns live in the memory of the core. */
const PORTIONS = [3, 1, 700, 5000, 2, 3000], TOTAL = PORTIONS.reduce((a, b) => a + b);
const rows = make => Array.from({ length: TOTAL }, (_, i) => make(i)), plane = { xAxis: {}, yAxis: {} };
const flat = (Type, dims, make) => Type.from({ length: TOTAL * dims }, (_, k) => make(Math.floor(k / dims), k % dims));

const CASES = {
  'typed arrays': [plane, { type: 'scatter', dimensions: ['x', 'y'] }, flat(Float32Array, 2, (i, k) => noise(i * 2 + k)), 2],
  'typed arrays in order': [plane, { type: 'line', dimensions: ['x', 'y'] }, flat(Float64Array, 2, (i, k) => k ? noise(i) : i), 2],
  rows: [plane, { type: 'scatter' }, rows(i => [noise(i), -noise(i + 9), i % 7])],
  'rows out of order at the end': [plane, { type: 'line' }, rows(i => [i < TOTAL - 1 ? i : 0, noise(i)])],
  'gaps and texts': [plane, { type: 'scatter' }, rows(i => i % 5 ? [noise(i), i % 3 ? noise(i + 1) : '-'] : i % 10 ? null : [`${noise(i)}`, 1])],
  'items with settings': [plane, { type: 'scatter' }, rows(i => i > 4000 && i % 9 === 0 ? { value: [noise(i), noise(i + 1)], name: `n${i % 50}`, id: i % 2 ? `i${i}` : undefined } : [noise(i), noise(i + 1)])],
  'one value each': [{ xAxis: { type: 'category' }, yAxis: {} }, { type: 'line' }, rows(noise)],
  'categories learned from the rows': [{ xAxis: { type: 'category' }, yAxis: {} }, { type: 'scatter' }, rows(i => [`c${i % 977}`, noise(i)])],
  'known categories': [{ xAxis: { data: Array.from({ length: 31 }, (_, i) => `c${i}`) }, yAxis: {} }, { type: 'scatter' }, rows(i => [`c${i % 33}`, noise(i)])],
  dates: [{ xAxis: { type: 'time' }, yAxis: {} }, { type: 'line' }, rows(i => [new Date(Date.UTC(2024, 0, 1, i)).toISOString(), noise(i)])],
  logarithms: [{ xAxis: { type: 'log' }, yAxis: { type: 'log' } }, { type: 'scatter' }, rows(i => [noise(i), noise(i + 3) - 5])],
};

/** Everything a chart may ask its data for. */
function describe(chart) {
  const series = chart.getModel().getSeriesByIndex(0), data = series.getData(), dims = data.dimensions.slice(0, 2), some = [0, 3, 4, 704, 4500, 5703, TOTAL - 1];
  return {
    count: data.count(),
    values: dims.map(dim => data.mapArray(dim, v => v)),
    extents: dims.map(dim => [data.getDataExtent(dim), data.getDataExtent(dim, 0), data.getApproximateExtent(dim)]),
    sorted: dims.map(dim => data.isSorted?.(dim)),
    items: some.map(i => [data.getRawIndex(i), data.getId(i), data.getName(i), data.getRawDataItem(i), series.getRawValue(i), data.getItemModel(i).get('value')]),
    nearest: data.indicesOfNearest(dims[1], 50, 1),
    axes: ['xAxis', 'yAxis'].map(type => { const { axis } = chart.getModel().getComponent(type); return [axis.scale.getExtent(), axis.model.getCategories()?.length]; }),
    points: Array.from(data.getLayout('points') || []),
  };
}

test('rows that come bit by bit', () => {
  for (const [name, [around, series, all, dims = 1]] of Object.entries(CASES)) {
    const cut = (from, to) => ArrayBuffer.isView(all) ? all.slice(from * dims, to * dims) : all.slice(from, to), copy = JSON.stringify(all);
    const option = data => ({ ...around, animation: false, series: [{ ...series, symbolSize: 4, data }] });
    const whole = make(bchart, option(cut(0, TOTAL))), stream = make(bchart, option(cut(0, PORTIONS[0])));
    let at = PORTIONS[0];
    const steps = PORTIONS.slice(1).map(count => cut(at, at += count));
    for (const [k, data] of steps.entries()) {
      stream.appendData({ seriesIndex: 0, data });
      // Two portions may come between two frames.
      if (k !== 1) stream.renderToSVGString();
    }
    assert.deepEqual(describe(stream), describe(whole), name);
    assert.equal(JSON.stringify(all), copy, `${name}: the user's rows`);
    for (const chart of [whole, stream]) chart.dispose();
  }
});

test('rows added to each kind of source', () => {
  const read = data => [data.count(), ...data.dimensions.map(dim => data.mapArray(dim, v => v))];
  const sources = {
    'rows with a header': [[['x', 'y'], [1, 2]], [[3, 4], [5, 6]]],
    objects: [[{ x: 1, y: 2 }], [{ x: 3, y: 4 }, { x: 5, y: 6 }]],
    columns: [{ x: [1], y: [2] }, { x: [3, 5], y: [4, 6] }],
  };
  for (const [name, [source, more]] of Object.entries(sources)) {
    const before = JSON.stringify(source), chart = make(bchart, { ...plane, dataset: { source }, series: [{ type: 'scatter' }] });
    chart.appendData({ seriesIndex: 0, data: more });
    chart.renderToSVGString();
    assert.deepEqual(read(chart.getModel().getSeriesByIndex(0).getData()), [3, [1, 3, 5], [2, 4, 6]], name);
    assert.equal(JSON.stringify(source), before, name);
    chart.dispose();
  }
  const cases = { 'an empty list, then typed': [[], new Float32Array([1, 2, 3, 4])], 'typed, then rows': [new Float64Array([1, 2]), [[3, 4]]], 'half a row too much': [new Float64Array([1, 2, 9]), new Float64Array([3, 4])] };
  for (const [name, [first, more]] of Object.entries(cases)) {
    const chart = make(bchart, { ...plane, series: [{ type: 'scatter', dimensions: ['x', 'y'], data: first }] });
    chart.appendData({ seriesIndex: 0, data: more });
    chart.renderToSVGString();
    assert.deepEqual(read(chart.getModel().getSeriesByIndex(0).getData()), [2, [1, 3], [2, 4]], name);
    chart.dispose();
  }
});

test('added rows are there after other options have changed', () => {
  const [theirs, ours] = compareRuns(chart => {
    chart.setOption({ ...plane, animation: false, series: [{ type: 'scatter', data: [[1, 2]] }] });
    chart.appendData({ seriesIndex: 0, data: [[3, 4], [5, 6]] });
    chart.renderToSVGString();
    const count = () => chart.getModel().getSeriesByIndex(0).getData().count(), out = [count(), chart.getOption().series[0].data];
    chart.setOption({ series: [{ itemStyle: { color: 'red' } }] });
    out.push(count());
    chart.setOption({ series: [{ encode: { x: 1, y: 0 } }] });
    out.push(count(), chart.getModel().getSeriesByIndex(0).getData().getDataExtent('x'));
    return out;
  });
  assert.deepEqual(ours, theirs);
});

test('columns share their memory and give it back', () => {
  const start = wasmBytesInUse(), n = 5000, make = from => Float64Array.from({ length: n * 2 }, (_, k) => k % 2 ? noise(from + (k >> 1)) : from + (k >> 1));
  const raw = new SeriesData(['x', 'y'], null), old = [];
  raw.initData(make(0));
  for (let k = 0; k < 40; k++) {
    const shown = raw.cloneShallow();
    shown.getDataExtent('y');
    assert.equal(shown.isSorted('x'), true);
    old.push(shown);
    raw.appendData(make((k + 1) * n));
    if (k > 1) old[k - 2].release(new Set(raw.columns()));
    assert.ok(wasmBytesInUse() - start <= 5 * 16 * raw.count(), `${k}: ${wasmBytesInUse() - start} bytes for ${raw.count()} rows`);
  }
  const last = raw.cloneShallow();
  assert.deepEqual([last.count(), last.getDataExtent('x'), last.get('x', 123456), last.get('y', 123456)], [41 * n, [0, 41 * n - 1], 123456, noise(123456)]);
  // Those from before still show what they showed, whether their memory is gone or not.
  for (const k of [0, 5, 39]) assert.deepEqual([old[k].count(), old[k].getDataExtent('x'), old[k].get('y', 4999), old[k].column('x').view.length], [(k + 1) * n, [0, (k + 1) * n - 1], noise(4999), (k + 1) * n], `${k}`);
  for (const data of [...old, last, raw]) data.release();
  assert.equal(wasmBytesInUse(), start);
  assert.equal(raw.get('x', 200000), 200000);
});

test('widths of bars and the outline in a slider follow the rows', () => {
  const day = 864e5, start = Date.UTC(2024, 0, 1), option = data => ({ animation: false, xAxis: { type: 'time' }, yAxis: {}, dataZoom: [{ type: 'slider' }], series: [{ type: 'bar', data }] });
  const all = Array.from({ length: 40 }, (_, i) => [start + (i < 10 ? i * day : 10 * day + i * day / 4), i % 9]), stream = make(bchart, option(all.slice(0, 10))), whole = make(bchart, option(all));
  const before = stream.renderToSVGString();
  stream.appendData({ seriesIndex: 0, data: all.slice(10) });
  const after = stream.renderToSVGString();
  assert.notEqual(after, before);
  const width = chart => { const { width: w } = chart.getModel().getSeriesByIndex(0).getData().getItemLayout(3); return Math.round(w * 1e3); };
  assert.equal(width(stream), width(whole));
  const shadow = chart => { const paths = []; chart.getZr().storage.traverse(el => { if (el.type === 'polyline' && el.shape.points.length > 5) paths.push(el.shape.points.map(p => p.map(v => Math.round(v * 100)))); }); return paths; };
  assert.deepEqual(shadow(stream), shadow(whole));
  assert.ok(shadow(stream).length);
  for (const chart of [stream, whole]) chart.dispose();
});
