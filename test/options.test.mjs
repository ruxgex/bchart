// What setOption makes of what it is given, compared with ECharts.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { bchart, compareRuns, make } from './helpers.mjs';

const same = (name, run, options) => test(name, () => {
  const [theirs, ours] = compareRuns(run, options);
  assert.deepEqual(ours, theirs);
});
const bars = (...data) => ({ xAxis: { data: ['a', 'b', 'c'] }, yAxis: {}, series: data.map((values, i) => ({ type: 'bar', name: 's' + i, data: values })) });
/** What is in the chart: series, their types and values, and which components there are. */
const content = chart => {
  const option = chart.getOption(), names = ['title', 'legend', 'grid', 'xAxis', 'yAxis', 'dataZoom', 'visualMap', 'tooltip'];
  return { series: option.series.map(s => s && [s.type, s.name, s.data, s.id]), parts: names.map(name => [name, (option[name] || []).map(part => part && [part.id, part.name, part.text, part.show, part.type])]) };
};

same('fills in defaults', chart => { chart.setOption({ ...bars([1, 2, 3]), title: { text: 'T' }, legend: {}, tooltip: {} }); return chart.getOption(); });
same('merges series by position', chart => { chart.setOption(bars([1, 2, 3], [4, 5, 6])); chart.setOption({ series: [{ data: [7] }] }); return content(chart); });
same('merges series by name', chart => { chart.setOption(bars([1, 2, 3], [4, 5, 6])); chart.setOption({ series: [{ name: 's1', data: [7] }, { name: 'new', type: 'line', data: [1] }] }); return content(chart); });
same('merges series by id', chart => {
  chart.setOption({ xAxis: {}, yAxis: {}, series: [{ id: 'x', type: 'line', data: [[1, 2]] }, { id: 'y', type: 'line', data: [[3, 4]] }] });
  chart.setOption({ series: [{ id: 'y', data: [[5, 6]] }, { id: 'z', type: 'scatter', data: [[7, 8]] }] });
  return content(chart);
});
same('fewer series leave the others', chart => { chart.setOption(bars([1], [2], [3])); chart.setOption(bars([4])); return content(chart); });
same('notMerge starts again', chart => { chart.setOption({ ...bars([1], [2]), title: { text: 'T' } }); chart.setOption(bars([4]), true); return content(chart); });
same('notMerge as an object', chart => { chart.setOption(bars([1], [2])); chart.setOption(bars([4]), { notMerge: true, silent: true }); return content(chart); });
same('replaceMerge keeps matching parts and drops others', chart => {
  chart.setOption({ xAxis: {}, yAxis: {}, series: [{ id: 'a', type: 'line', data: [[1, 1]] }, { id: 'b', type: 'line', data: [[2, 2]] }, { id: 'c', type: 'line', data: [[3, 3]] }] });
  chart.setOption({ series: [{ id: 'c', smooth: true }, { id: 'd', type: 'bar', data: [[4, 4]] }] }, { replaceMerge: 'series' });
  return content(chart);
});
same('replaceMerge with nothing left', chart => { chart.setOption(bars([1], [2])); chart.setOption({ series: [] }, { replaceMerge: ['series'] }); return content(chart); });
same('replaceMerge of axes that series refer to', chart => {
  chart.setOption({ grid: [{ id: 'g0' }, { id: 'g1' }], xAxis: [{ id: 'x0' }, { id: 'x1', gridIndex: 1 }], yAxis: [{ id: 'y0' }, { id: 'y1', gridIndex: 1 }], series: [{ type: 'line', xAxisId: 'x1', yAxisId: 'y1', data: [[1, 2]] }] });
  chart.setOption({ xAxis: [{ id: 'x1', max: 5 }, { id: 'x3' }] }, { replaceMerge: 'xAxis' });
  const option = chart.getOption();
  return [content(chart), option.xAxis.map(axis => [axis.id, axis.max, axis.gridIndex])];
});
same('nested options are merged, arrays replaced', chart => {
  chart.setOption({ ...bars([1]), title: { text: 'a', textStyle: { color: 'red', fontSize: 20 }, padding: [1, 2, 3, 4] } });
  chart.setOption({ title: { textStyle: { fontSize: 30 }, padding: [9] } });
  return chart.getOption().title;
});
same('old spellings', chart => {
  chart.setOption({
    ...bars([1]), color: undefined,
    series: [{ type: 'bar', data: [{ value: 1, itemStyle: { normal: { color: 'red' }, emphasis: { color: 'blue' } } }], label: { normal: { show: true }, emphasis: { show: false } }, hoverAnimation: false, itemStyle: { normal: { barBorderRadius: 4 } } }, { type: 'pie', clockWise: false, data: [1] }],
  });
  const { series } = chart.getOption();
  return [series[0].data, series[0].label, series[0].emphasis, series[0].itemStyle, series[1].clockwise];
});
same('a timeline of options', chart => {
  chart.setOption({ baseOption: { timeline: { data: ['1', '2'], currentIndex: 1 }, ...bars([1, 2, 3]) }, options: [{ title: { text: 'one' }, series: [{ data: [1] }] }, { title: { text: 'two' }, series: [{ data: [2, 2] }] }] });
  const first = content(chart);
  chart.dispatchAction({ type: 'timelineChange', currentIndex: 0 });
  return [first, content(chart)];
});
same('media queries', chart => {
  chart.setOption({ baseOption: { ...bars([1, 2, 3]), title: { text: 'wide' } }, media: [{ query: { maxWidth: 300 }, option: { title: { text: 'narrow' } } }, { query: { minWidth: 900 }, option: { title: { text: 'very wide' } } }, { option: { title: { text: 'other' } } }] });
  const seen = [chart.getOption().title[0].text];
  for (const width of [200, 1000, 500]) { chart.resize({ width }); seen.push(chart.getOption().title[0].text); }
  return seen;
});
same('datasets, dimensions and encode', chart => {
  chart.setOption({
    dataset: [{ source: [['day', 'x', 'y'], ['Mon', 1, 2], ['Tue', 3, 4]] }, { transform: { type: 'filter', config: { dimension: 'x', '>': 1 } } }, { transform: { type: 'sort', config: { dimension: 'y', order: 'desc' } } }],
    xAxis: { type: 'category' }, yAxis: {},
    series: [{ type: 'bar' }, { type: 'bar', encode: { x: 'day', y: 'y' } }, { type: 'line', datasetIndex: 1 }, { type: 'line', datasetIndex: 2, seriesLayoutBy: 'column' }],
  });
  return chart.getModel().getSeries().map(series => { const data = series.getData(); return [data.count(), data.mapDimensionsAll('y').map(d => data.mapArray(d, v => v)), data.mapArray(i => data.getName(i))]; });
});
same('datasets of objects, by row and by key', chart => {
  chart.setOption({
    dataset: [{ source: [{ k: 'a', v: 1 }, { k: 'b', v: 2 }] }, { source: { k: ['a', 'b', 'c'], v: [3, 4, 5] } }, { source: [['', 'p', 'q'], ['r', 1, 2], ['s', 3, 4]] }],
    xAxis: { type: 'category' }, yAxis: {}, series: [{ type: 'bar' }, { type: 'bar', datasetIndex: 1 }, { type: 'bar', datasetIndex: 2, seriesLayoutBy: 'row' }],
  });
  return chart.getModel().getSeries().map(series => { const data = series.getData(); return [series.name, data.count(), data.mapArray(data.mapDimension('y'), v => v)]; });
});
same('themes', (chart, lib) => {
  lib.registerTheme('mine', { color: ['#123456', '#abcdef'], title: { textStyle: { color: '#f00' } }, bar: { itemStyle: { borderRadius: 3 } }, categoryAxis: { axisLine: { show: false } } });
  const themed = make(lib, { ...bars([1], [2]), title: { text: 'T' } }, { theme: 'mine' }), option = themed.getOption();
  themed.dispose();
  return [option.color, option.title[0].textStyle.color, option.series[0].itemStyle, option.xAxis[0].axisLine.show];
});
test('the option object of the user is left alone', () => {
  const freeze = value => { if (value && typeof value === 'object') { Object.freeze(value); Object.values(value).forEach(freeze); } return value; };
  const option = freeze({
    title: { text: 'T' }, legend: {}, tooltip: {}, visualMap: { min: 0, max: 3, seriesIndex: 0 }, dataZoom: [{ type: 'inside' }], xAxis: { data: ['a', 'b', 'c'] }, yAxis: {},
    series: [{ type: 'bar', data: [1, { value: 2, itemStyle: { color: 'red' } }, null], markLine: { data: [{ type: 'average' }] } }, { type: 'line', data: [3, 2, 1], stack: 's', markPoint: { data: [{ type: 'max' }] } }, { type: 'pie', data: [{ name: 'x', value: 1 }], radius: 20 }, { type: 'treemap', data: [{ name: 'r', children: [{ name: 's', value: 1 }] }] }, { type: 'graph', data: [{ name: 'n' }], links: [] }],
  });
  const chart = make(bchart, option);
  chart.dispatchAction({ type: 'dataZoom', start: 10, end: 60 });
  chart.setOption(option);
  chart.renderToSVGString();
  chart.dispose();
});

test('options from JSON cannot reach a prototype', () => {
  const chart = make(bchart, JSON.parse('{"__proto__":{"polluted":1},"title":{"text":"T","__proto__":{"polluted":1}},"constructor":{"prototype":{"polluted":1}},"series":[{"type":"bar","__proto__":{"polluted":1},"data":[{"value":1,"__proto__":{"polluted":1}}]}],"xAxis":{},"yAxis":{}}'));
  assert.equal({}.polluted, undefined);
  assert.equal(chart.getOption().title[0].text, 'T');
  assert.equal(chart.getOption().title[0].polluted, undefined);
  chart.dispose();
});
