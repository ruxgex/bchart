// Goes through the options in the documentation of ECharts and draws a small chart with each of them, in ECharts and in
// Bchart.
//   node compat/options.mjs [component|component:path…] [--jobs=8] [--limit=30] [--values=3] [--show]
//   node compat/options.mjs --data [series-bar|series-bar:gaps…]   awkward data instead of options
// `--show` writes the pictures of the given options to compat/out/options.
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { examplesDir, launch, parseArguments, root, serve, stopClock } from './lib.mjs';

const { flags, names: wanted } = parseArguments(), docs = join(root, 'compat/cache/option-docs'), out = join(root, 'compat/out/options');
mkdirSync(docs, { recursive: true });
mkdirSync(out, { recursive: true });

const PARTS = ['title', 'legend', 'grid', 'xAxis', 'yAxis', 'polar', 'radiusAxis', 'angleAxis', 'radar', 'dataZoom-inside', 'dataZoom-slider', 'visualMap-continuous', 'visualMap-piecewise',
  'tooltip', 'axisPointer', 'toolbox', 'geo', 'parallel', 'parallelAxis', 'singleAxis', 'timeline', 'calendar', 'matrix', 'thumbnail',
  ...['line', 'bar', 'pie', 'scatter', 'effectScatter', 'radar', 'tree', 'treemap', 'sunburst', 'boxplot', 'candlestick', 'heatmap', 'map', 'parallel', 'lines', 'graph', 'sankey', 'funnel', 'gauge',
    'pictorialBar', 'themeRiver', 'chord', 'custom'].map(type => 'series-' + type)];

/** The documentation as the website of ECharts has it: descriptions, and what the controls next to the examples offer. */
async function describe(part) {
  const file = join(docs, `option.${part}.js`);
  if (!existsSync(file)) {
    const response = await fetch(`https://echarts.apache.org/en/documents/option-parts/option.${part}.js`);
    if (!response.ok) throw new Error(`${response.status} for the documentation of ${part}`);
    writeFileSync(file, await response.text());
  }
  const text = readFileSync(file, 'utf8');
  return JSON.parse(text.slice(text.indexOf('=') + 1).trim().replace(/;$/, ''));
}

const numbers = (text, fallback) => text == null || text === '' ? fallback : String(text).split(',').map(Number).filter(Number.isFinite);
/** Values worth trying for an option. */
function valuesFor({ type, default: normal, min, max, step, options, dims }, path) {
  const lo = min == null ? undefined : +min, hi = max == null ? undefined : +max, unit = +step || 1, usual = numbers(normal, [])[0];
  switch (type) {
    case 'boolean': return [true, false];
    case 'enum': return String(options).split(',').map(text => text.trim()).filter(Boolean).map(text => /^-?[\d.]+$/.test(text) ? +text : text === 'true' ? true : text === 'false' ? false : text);
    case 'color': return ['rgba(200,40,90,0.7)'];
    case 'angle': return [30, -45];
    case 'percent': return ['30%', 12];
    case 'percentvector': return dims?.split(',').length === 2 ? [['30%', '60%']] : ['40%'];
    case 'icon': return ['diamond', 'emptyCircle', 'arrow', 'path://M0 0L10 0L10 10L5 5Z'];
    case 'text': return ['color: red'];
    case 'vector': {
      const count = dims ? dims.split(',').length : numbers(normal, [0, 0]).length || 2, one = /[Rr]adius/.test(path) ? 6 : /[Oo]ffset/.test(path) ? 8 : 12;
      return [Array.from({ length: count }, (_, i) => Math.max(lo ?? -Infinity, Math.min(hi ?? Infinity, one + i * 4))), one];
    }
    case 'number': {
      const base = Number.isFinite(usual) ? usual : lo ?? 0, more = base + Math.max(unit * 3, Math.abs(base) * 0.6), list = [more, lo, base + unit * 9];
      return Array.from(new Set(list.filter(v => v !== undefined).map(v => Math.max(lo ?? -Infinity, Math.min(hi ?? Infinity, +v.toFixed(4))))));
    }
  }
  return [];
}
/** Nothing to see in a still picture, or needs more than a value. */
const SKIPPED = /(^|\.)(animation\w*|progressive\w*|cursor|zlevel|large\w*|coordinateSystem|renderMode|universalTransition|hoverLayerThreshold|stateAnimation|throttle|triggerEvent|transitionDuration|hideDelay|showDelay|sampling)(\.|$)/;

/** With `--data`, the series get awkward data instead of options; see `options-page.js`. */
const ODDITIES = {
  '@data': ['none', 'null', 'empty', 'one', 'repeated', 'gaps', 'gap in the middle', 'empty values', 'texts', 'zeros', 'negative', 'some negative', 'huge', 'tiny', 'same', 'extra values', 'missing values', 'names', 'ids'],
  '@links': ['none', 'null', 'empty', 'one', 'repeated', 'texts', 'zeros', 'negative', 'huge', 'tiny'],
  '@categories': ['none', 'empty', 'gaps', 'numbers', 'repeated', 'blank', 'objects', 'fewer', 'long'],
};
const known = {}, cases = [], limitValues = +flags.values || 3;
for (const name of PARTS) {
  const filters = wanted.filter(w => w === name || w.startsWith(name + ':') || (w.endsWith('*') && name.startsWith(w.slice(0, -1))));
  if (wanted.length && !filters.length) continue;
  const doc = await describe(name);
  known[name] = Object.keys(doc);
  if (flags.data) {
    if (name.startsWith('series-')) for (const [path, values] of Object.entries(ODDITIES)) for (const value of values) if (!filters.some(w => w.includes(':')) || filters.some(w => w === `${name}:${value}`)) cases.push({ name, path, value });
    continue;
  }
  for (const path of Object.keys(doc)) {
    const { uiControl } = doc[path];
    if (!uiControl || SKIPPED.test(path)) continue;
    if (filters.length && !filters.some(w => !w.includes(':') || (w.endsWith('$') ? path === w.slice(name.length + 1, -1) : path.startsWith(w.slice(name.length + 1))))) continue;
    for (const value of valuesFor(uiControl, path).slice(0, uiControl.type === 'enum' ? 12 : limitValues)) cases.push({ name, path, value });
  }
}
console.log(`${cases.length} cases`);

const server = await serve(examplesDir()), browser = await launch(), script = readFileSync(join(root, 'compat/options-page.js'), 'utf8'), found = [];
const batches = [];
for (let i = 0; i < cases.length; i += 60) batches.push(cases.slice(i, i + 60));
let done = 0;
await Promise.all(Array.from({ length: Math.min(+flags.jobs || 8, batches.length) }, async () => {
  const context = await browser.createBrowserContext();
  let tab, used = 0;
  const open = async () => {
    await tab?.close().catch(() => {});
    tab = await context.newPage();
    await tab.setViewport({ width: 900, height: 700 });
    await tab.evaluateOnNewDocument(stopClock, true);
    await tab.goto(`${server.origin}/page?lib=echarts`);
    await tab.addScriptTag({ url: '/lib/bchart.js' });
    await tab.addScriptTag({ content: script });
    await tab.evaluate(() => window.prepareSweep());
    used = 0;
  };
  await open();
  while (batches.length) {
    const batch = batches.shift(), names = Object.fromEntries(Array.from(new Set(batch.map(c => c.name)), name => [name, known[name]]));
    try { found.push(...await tab.evaluate((list, table, keep) => window.sweep(list, table, keep), batch, names, !!flags.show)); }
    catch (error) { found.push({ name: batch[0].name, path: batch[0].path, error: `batch failed: ${String(error).slice(0, 200)}` }); await open(); }
    if (++used > 40) await open();
    done += batch.length;
  }
  await context.close();
}));
await browser.close();
server.close();

const limit = +flags.limit || 30, text = value => JSON.stringify(value);
const weight = f => f.differing + f.faint / 5, bad = found.filter(f => f.error || f.tips || weight(f) > limit);
if (flags.show) {
  for (const { name, path, value, which, pictures, differing, faint } of found) {
    if (!pictures) continue;
    const base = `${name}-${path}-${text(value)}-${which}`.replace(/[^\w.-]+/g, '_').slice(0, 120);
    pictures.forEach((url, i) => writeFileSync(join(out, `${base}-${i ? 'bchart' : 'echarts'}.png`), Buffer.from(url.slice(url.indexOf(',') + 1), 'base64')));
    console.log(`${differing} ${faint} ${base}`);
  }
} else {
  bad.sort((a, b) => (weight(b) || 1e6) - (weight(a) || 1e6));
  writeFileSync(join(out, 'report.json'), JSON.stringify(bad, null, 1));
  // The same option in different places is one line.
  const groups = new Map();
  for (const f of bad) {
    const key = f.path.split('.').slice(-2).join('.') + (f.error ? ' ' + f.error.slice(0, 90) : f.tips && !f.differing ? ' tooltip' : '');
    if (!groups.has(key)) groups.set(key, []);
    groups.get(key).push(f);
  }
  const rows = Array.from(groups).sort((a, b) => b[1].length - a[1].length);
  for (const [key, list] of rows.slice(0, +flags.rows || 60)) {
    const [f] = list;
    console.log(`${String(list.length).padStart(5)}  ${key.padEnd(44)} ${f.error ? '-' : `${f.differing}/${f.faint}`}  ${f.name}:${f.path}=${text(f.value)} #${f.which}`);
  }
  console.log(`${bad.length} of ${cases.length} cases differ`);
}
