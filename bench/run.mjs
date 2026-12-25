// Measures Bchart, ECharts and, where it has a plain counterpart, TanStack Charts in the same browser, on the same data.
//   node bench/run.mjs [case…] [--rounds=5] [--json]
// "first" is a new chart until its picture is complete, "update" the same for new or additional data in that chart. Both include
// everything the browser has to do for the drawing: the last step reads a pixel back, which waits for it. They also include
// waiting for the next frame, up to 17 ms, which is most of it for small charts. "work" leaves that out: it is how long the page
// was busy for both together. "block" is the longest time in which it could not react to anything.
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:http';
import { cpus } from 'node:os';
import { join } from 'node:path';
import { buildSync } from 'esbuild';
import { launch, parseArguments, root } from '../compat/lib.mjs';

const { flags, names: wanted } = parseArguments(), rounds = +flags.rounds || 5;
const files = {
  '/echarts.js': readFileSync(join(root, 'node_modules/echarts/dist/echarts.min.js')),
  '/bchart.js': readFileSync(join(root, 'dist/bchart.min.js')),
  '/tanstack.js': Buffer.from(buildSync({ entryPoints: [join(root, 'bench/tanstack.js')], bundle: true, minify: true, format: 'iife', write: false, define: { 'process.env.NODE_ENV': '"production"' } }).outputFiles[0].contents),
  '/cases.js': readFileSync(join(root, 'bench/cases.js')),
};
const page = lib => `<!doctype html><meta charset="utf-8"><style>body{margin:0}#main{width:1200px;height:700px}</style><div id="main"></div><script src="/cases.js"></script><script src="/${lib}.js"></script>`;
const server = createServer((request, response) => {
  const url = new URL(request.url, 'http://localhost'), body = files[url.pathname];
  response.writeHead(url.pathname === '/' || body ? 200 : 404, { 'content-type': body ? 'text/javascript' : 'text/html' });
  response.end(url.pathname === '/' ? page(url.searchParams.get('lib')) : body || '');
});
await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
const origin = `http://127.0.0.1:${server.address().port}`;

/** Runs in the page. */
async function measure(name, rounds) {
  const make = window.CASES[name], dom = document.getElementById('main'), first = [], update = [], work = [], blocked = [];
  const idle = () => new Promise(resolve => setTimeout(resolve, 60));
  const drawn = chart => { for (const canvas of dom.querySelectorAll('canvas')) if (canvas.width) canvas.getContext('2d').getImageData(0, 0, 1, 1); };
  const complete = (chart, change) => new Promise(resolve => {
    const start = performance.now();
    let last = start, longest = 0, busy = 0, running = true;
    // Messages follow each other closely unless the page has something else to do.
    const channel = new MessageChannel();
    channel.port1.onmessage = () => { const now = performance.now(), gap = now - last; longest = Math.max(longest, gap); if (gap > 0.2) busy += gap; last = now; if (running) channel.port2.postMessage(0); };
    const finished = () => {
      chart.off('finished', finished);
      drawn(chart);
      const end = performance.now();
      running = false;
      resolve([end - start, Math.max(longest, end - last), busy + end - last]);
    };
    chart.on('finished', finished);
    change();
    channel.port2.postMessage(0);
  });
  for (let round = 0; round < rounds; round++) {
    const prepare = window.echarts.prepare || (option => option);
    const options = [prepare(make(round * 2)), make.more ? null : prepare(make(round * 2 + 1))], more = make.more?.(round);
    await idle();
    let chart;
    chart = window.echarts.init(dom, null, { width: 1200, height: 700 });
    const [a, blockA, workA] = await complete(chart, () => chart.setOption(options[0]));
    first.push(a);
    await idle();
    const [b, blockB, workB] = await complete(chart, () => { if (more) chart.appendData({ seriesIndex: 0, data: more }); else chart.setOption(options[1]); });
    update.push(b);
    work.push(workA + workB);
    blocked.push(Math.max(blockA, blockB));
    chart.dispose();
  }
  const middle = list => list.slice().sort((p, q) => p - q)[list.length >> 1];
  return { first: middle(first), update: middle(update), work: middle(work), blocked: middle(blocked) };
}

const browser = await launch(), results = [];
const list = Object.keys(await (async () => { const tab = await browser.newPage(); await tab.goto(`${origin}/?lib=bchart`); const all = await tab.evaluate(() => Object.fromEntries(Object.keys(window.CASES).map(key => [key, 1]))); await tab.close(); return all; })());
const pad = (value, width) => (typeof value === 'number' ? value.toFixed(1) : value).padStart(width);
const COLUMNS = { first: 'first', update: 'update', work: 'work', blocked: 'block' }, LIBS = { echarts: 'ECharts', tanstack: 'TanStack', bchart: 'Bchart' };
console.log('milliseconds; × is how many times as long as Bchart');
console.log(''.padEnd(22) + Object.values(COLUMNS).map(title => pad(title, 8) + ''.padEnd(34)).join(''));
console.log(''.padEnd(22) + Object.keys(COLUMNS).map(() => pad('ECharts', 10) + pad('', 7) + pad('TanStack', 10) + pad('', 7) + pad('Bchart', 8)).join(''));
for (const name of list) {
  if (wanted.length && !wanted.some(w => name.includes(w))) continue;
  const row = { name };
  for (const lib of Object.keys(LIBS)) {
    if (flags.only && flags.only !== lib) continue;
    const tab = await browser.newPage();
    await tab.setViewport({ width: 1200, height: 700, deviceScaleFactor: 1 });
    tab.on('pageerror', error => console.log(`  ${lib}, ${name}: ${error.message.split('\n')[0]}`));
    await tab.goto(`${origin}/?lib=${lib}`);
    let timer;
    const tooLong = new Promise(resolve => { timer = setTimeout(() => resolve(null), 120000); });
    if (lib !== 'tanstack' || await tab.evaluate(name => window.SUPPORTED.includes(name), name))
      row[lib] = await Promise.race([tab.evaluate(measure, name, rounds), tooLong]).catch(error => { console.log(`  ${lib}, ${name}: ${error.message.split('\n')[0]}`); return null; });
    clearTimeout(timer);
    await tab.close();
  }
  results.push(row);
  const times = (x, y) => x && y ? `${(x / y).toFixed(1)}×` : '';
  console.log(name.padEnd(22) + Object.keys(COLUMNS).map(key => ['echarts', 'tanstack'].map(lib => pad(row[lib]?.[key] ?? '–', 10) + pad(times(row[lib]?.[key], row.bchart?.[key]), 7)).join('') + pad(row.bchart?.[key] ?? '–', 8)).join(''));
}
await browser.close();
server.close();
if (flags.json) {
  mkdirSync(join(root, 'bench/out'), { recursive: true });
  writeFileSync(join(root, 'bench/out/results.json'), JSON.stringify({ cpu: cpus()[0].model, rounds, results }, null, 1));
}
