// Charts drawn without a browser: texts of SVG with animation and hover styles, and their client.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { hydrate } from '../dist/ssr-client.mjs';
import { bchart, make } from './helpers.mjs';

const bars = { xAxis: { data: ['a', 'b', 'c'] }, yAxis: {}, series: [{ type: 'bar', data: [1, 2, 3] }] };
const draw = (option, how, size) => { const chart = make(bchart, option, size), svg = chart.renderToSVGString(how); chart.dispose(); return svg; };

test('the text is well formed', () => {
  const svg = draw({ ...bars, title: { text: 'A & B <c> "d"' }, legend: {} });
  assert.match(svg, /^<svg [^>]*xmlns="http:\/\/www\.w3\.org\/2000\/svg"[^>]*>/);
  assert.match(svg, /viewBox="0 0 400 300"/);
  // Tags close in the order they were opened.
  const open = [];
  for (const [, end, name, self] of svg.replace(/<style[^>]*>[^]*?<\/style>/g, '').matchAll(/<(\/?)([\w:]+)[^>]*?(\/?)>/g)) {
    if (end) assert.equal(open.pop(), name);
    else if (!self) open.push(name);
  }
  assert.deepEqual(open, []);
  assert.ok(svg.includes('A &amp; B &lt;c&gt; &quot;d&quot;'));
});

test('names from outside cannot break out of texts, attributes or style sheets', () => {
  const nasty = ['</style><script>alert(1)</script>', ']]><script>', '" onload="alert(1)', "'); fill: url(x", '<!--', '\u2028'];
  for (const name of nasty) {
    const svg = draw({
      title: { text: name, subtext: name, link: name }, legend: {}, xAxis: { data: nasty }, yAxis: { name },
      series: [{ type: 'bar', name, data: nasty.map((name, i) => ({ name, value: i + 1 })), label: { show: true, formatter: '{b}', fontFamily: name }, itemStyle: { color: name }, emphasis: { itemStyle: { color: name } } }, { type: 'pie', data: [{ name, value: 1 }], label: { formatter: `{${name}|${name}}` } }],
    });
    assert.ok(!/<script|<!--|\sonload="/.test(svg), name);
    assert.equal(svg.match(/<style/g)?.length ?? 0, svg.match(/<\/style>/g)?.length ?? 0, name);
  }
});

test('animation and hover styles can be left out', () => {
  const full = draw(bars), still = draw(bars, { cssAnimation: false }), plain = draw(bars, { cssAnimation: false, cssEmphasis: false, useViewBox: false });
  assert.match(full, /@keyframes/);
  assert.match(full, /:hover/);
  assert.doesNotMatch(still, /@keyframes/);
  assert.match(still, /:hover/);
  assert.doesNotMatch(plain, /<style|viewBox/);
  assert.doesNotMatch(draw({ ...bars, animation: false }), /@keyframes/);
});

test('the same option gives the same text', () => {
  const option = { ...bars, series: [{ type: 'bar', data: [1, 2, 3] }, { type: 'graph', layout: 'force', data: [{}, {}, {}], links: [{ source: 0, target: 1 }] }, { type: 'scatter', data: [1, 2, 3], jitter: 10, itemStyle: { color: { type: 'linear', x: 0, y: 0, x2: 1, y2: 1, colorStops: [{ offset: 0, color: 'red' }, { offset: 1, color: 'blue' }] } } }] };
  const first = draw(option);
  draw(bars);
  assert.equal(draw(option), first);
  // Two charts of one page do not share names unless they are the same.
  const names = svg => new Set(svg.match(/zr\w+-/g));
  assert.equal([...names(first)].filter(name => names(draw(bars)).has(name)).length, 0);
  assert.equal(names(first).size, 1);
});

test('a network has found its form', () => {
  const places = option => [...draw(option, { cssAnimation: false }).matchAll(/transform="matrix\([^)]*,([\d.-]+),([\d.-]+)\)"/g)].map(m => [+m[1], +m[2]]);
  const [a, b, c] = places({ series: [{ type: 'graph', layout: 'force', force: { repulsion: 300, edgeLength: 20 }, data: [{}, {}, {}], links: [{ source: 0, target: 1 }] }] });
  const far = (p, q) => Math.hypot(p[0] - q[0], p[1] - q[1]);
  assert.ok(far(a, b) < far(a, c) && far(a, b) < far(b, c), JSON.stringify([a, b, c]));
});

test('all renderers work without a browser', () => {
  const chart = bchart.init(null, null, { renderer: 'svg', ssr: true, width: 120, height: 80 });
  chart.setOption(bars);
  assert.equal(chart.getWidth(), 120);
  assert.equal(chart.getHeight(), 80);
  assert.match(chart.getDataURL(), /^data:image\/svg\+xml/);
  chart.resize({ width: 300, height: 200 });
  assert.match(chart.renderToSVGString(), /width="300" height="200"/);
  chart.dispose();
  assert.equal(chart.isDisposed(), true);
});

test('nothing keeps the process alive', () => {
  const active = () => process.getActiveResourcesInfo().filter(name => /Timeout|Immediate/.test(name)).length, before = active();
  const chart = make(bchart, { ...bars, timeline: { data: ['1', '2'], autoPlay: true, playInterval: 1000 }, series: [{ type: 'effectScatter', data: [1, 2, 3] }, { type: 'bar', data: [1, 2, 3] }] });
  chart.renderToSVGString();
  assert.equal(active(), before);
  chart.dispose();
});

test('items can be found again in the page', () => {
  const svg = draw({ ...bars, legend: {}, series: [{ type: 'bar', name: 'one', data: [1, 2, 3] }, { type: 'bar', name: 'two', data: [3, 2, 1], silent: true }] });
  const marks = [...svg.matchAll(/ecmeta_series_index="(\d)" ecmeta_data_index="(\d)" ecmeta_ssr_type="chart"/g)].map(m => m.slice(1).join());
  assert.ok(['0,0', '0,1', '0,2', '1,0'].every(mark => marks.includes(mark)), marks.join(' '));
  assert.match(svg, /ecmeta_ssr_type="legend"/);
  assert.match(svg, /ecmeta_silent="true"/);
});

test('hydrate tells which item an event was on', () => {
  const listeners = {}, svg = { addEventListener: (name, handler) => { listeners[name] = handler; } };
  const dom = { querySelector: () => svg }, seen = [];
  hydrate(dom, { on: { click: event => seen.push(event), mouseover: event => seen.push(event), mouseout: event => seen.push(event) } });
  const target = attributes => ({ getAttribute: name => attributes[name] ?? null }), event = { target: target({ ecmeta_series_index: '1', ecmeta_data_index: '2', ecmeta_ssr_type: 'chart' }) };
  listeners.click(event);
  listeners.mouseover({ target: target({ ecmeta_ssr_type: 'legend', ecmeta_data_index: '0' }) });
  listeners.click({ target: target({}) });
  assert.equal(seen.length, 2);
  assert.deepEqual([seen[0].type, seen[0].ssrType, seen[0].seriesIndex, seen[0].dataIndex, seen[0].event], ['click', 'chart', 1, 2, event]);
  assert.deepEqual([seen[1].type, seen[1].ssrType, seen[1].dataIndex], ['mouseover', 'legend', 0]);
});

test('a canvas of the server is used', () => {
  // Enough of a 2D context to see that things are drawn on it.
  const calls = {}, context = new Proxy({}, {
    get: (_, name) => name === 'measureText' ? text => ({ width: String(text).length * 6 }) : name === 'createLinearGradient' ? () => ({ addColorStop() {} }) : name === 'getTransform' ? () => null : (...args) => { calls[name] = (calls[name] || 0) + 1; return args.length && undefined; },
    set: () => true,
  });
  const canvas = { width: 300, height: 200, getContext: () => context };
  context.canvas = canvas;
  const chart = bchart.init(canvas, null, { width: 300, height: 200 });
  chart.setOption(bars);
  assert.ok(calls.fill >= 3 && calls.fillText > 3, JSON.stringify(calls));
  chart.dispose();
});
