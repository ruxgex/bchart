// The core compiles at once where that is allowed, and in the background elsewhere.
import assert from 'node:assert/strict';
import { afterEach, test } from 'node:test';

const { Module } = WebAssembly;
afterEach(() => { WebAssembly.Module = Module; });
const refuse = make => { WebAssembly.Module = function () { throw make(); }; };
const option = { animation: false, xAxis: { data: ['a', 'b'] }, yAxis: {}, series: [{ type: 'bar', data: [1, 2] }] }, size = { renderer: 'svg', ssr: true, width: 200, height: 100 };

test('charts wait for a core that compiles in the background', async () => {
  refuse(() => new RangeError('WebAssembly.Compile is disallowed on the main thread, if the buffer size is larger than 4KB.'));
  const bchart = await import('../dist/bchart.mjs?waiting');
  const chart = bchart.init(null, null, size), gone = bchart.init(null, null, size), seen = [];
  chart.on('legendselectchanged', event => seen.push(event.name + event.selected.x));
  chart.setOption({ ...option, legend: { data: ['x'] }, series: [{ ...option.series[0], name: 'x' }] });
  chart.dispatchAction({ type: 'legendToggleSelect', name: 'x' });
  chart.setTheme('dark');
  chart.resize({ width: 300 });
  gone.setOption(option);
  gone.dispose();
  assert.equal(chart.getOption(), undefined);
  assert.match(chart.renderToSVGString(), /^<svg/);
  await new Promise(resolve => setTimeout(resolve, 300));
  assert.deepEqual(seen, ['xfalse']);
  assert.equal(chart.getOption().backgroundColor, 'rgba(4,8,16,1)');
  assert.match(chart.renderToSVGString(), /width="300"/);
  assert.match(chart.renderToSVGString(), /<text/);
  // Rows can be added right away as well.
  // Charts made later find the core ready.
  const next = bchart.init(null, null, size);
  next.setOption(option);
  assert.match(next.renderToSVGString(), /<text/);
});

test('a page that forbids WebAssembly gets to know why', async () => {
  refuse(() => new WebAssembly.CompileError(`WebAssembly.Module(): Refused to compile or instantiate WebAssembly module because 'unsafe-eval' is not an allowed source of script in the following Content Security Policy directive: "script-src 'self'". wasm-eval`));
  const bchart = await import('../dist/bchart.mjs?forbidden');
  assert.throws(() => bchart.init(null, null, size), /'wasm-unsafe-eval'` in the Content-Security-Policy/);
});
