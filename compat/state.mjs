// Compares what the API of both libraries says about every example: `getOption()`, conversions between data and pixels, item visuals.
//   node compat/state.mjs [example…] [--jobs=6] [--eval='js run before looking']
import { exampleFiles, examplesDir, HEIGHT, launch, loadCode, parseArguments, serve, WIDTH } from './lib.mjs';

const { flags, names: wanted } = parseArguments(), examples = examplesDir(), files = exampleFiles(examples);

/** Runs in the page. */
function look(before) {
  const { chart } = window;
  if (before) (0, eval)(before);
  const flat = {};
  const put = (path, value, depth) => {
    if (typeof value === 'function') flat[path] = 'function';
    else if (value == null || typeof value !== 'object') flat[path] = typeof value === 'number' ? (Number.isFinite(value) ? Math.round(value * 1e4) / 1e4 : String(value)) : value === undefined ? undefined : value;
    else if (ArrayBuffer.isView(value) || (value.constructor !== Object && !Array.isArray(value)) || depth > 9) flat[path] = `<${value.constructor?.name.length > 2 ? value.constructor.name : 'object'}>`;
    else {
      const keys = Object.keys(value);
      if (!keys.length) flat[path] = Array.isArray(value) ? '[]' : '{}';
      if (Array.isArray(value) && value.length > 40) flat[`${path}.length`] = value.length;
      for (const key of Array.isArray(value) ? keys.slice(0, 40) : keys) put(path ? `${path}.${key}` : key, value[key], depth + 1);
    }
  };
  put('', chart.getOption(), 0);
  const model = chart.getModel();
  model.eachSeries(series => {
    const data = series.getData(), count = data.count(), name = `~series${series.seriesIndex}`;
    put(`${name}.count`, count, 0);
    for (const i of new Set([0, count >> 1, count - 1])) {
      if (i < 0 || i >= count) continue;
      put(`${name}[${i}].params`, (({ seriesId, seriesName, name, dataIndex, value, percent, color, borderColor, marker, $vars }) => ({ seriesId, seriesName, name, dataIndex, value, percent, color, borderColor, marker, $vars }))(series.getDataParams(i)), 1);
      for (const key of ['symbol', 'symbolSize', 'style']) {
        const visual = data.getItemVisual(i, key);
        put(`${name}[${i}].${key}`, key === 'style' && visual ? { fill: visual.fill, stroke: visual.stroke, opacity: visual.opacity } : visual, 1);
      }
    }
  });
  const point = [chart.getWidth() / 2, chart.getHeight() / 2];
  for (const type of ['grid', 'geo', 'polar', 'singleAxis', 'calendar', 'matrix', 'series', 'xAxis', 'yAxis']) {
    const models = []; model.eachComponent({ mainType: type }, one => models.push(one));
    models.slice(0, 6).forEach((one, i) => {
      const finder = { [`${type}Index`]: one.componentIndex };
      let data, back, inside;
      try { data = chart.convertFromPixel(finder, type === 'xAxis' ? point[0] : type === 'yAxis' ? point[1] : point); } catch (error) { data = `threw ${error.message}`; }
      try { back = data == null || typeof data === 'string' ? null : chart.convertToPixel(finder, data); } catch (error) { back = `threw ${error.message}`; }
      try { inside = chart.containPixel(finder, point); } catch (error) { inside = `threw ${error.message}`; }
      put(`~${type}${i}.fromPixel`, data ?? null, 1); put(`~${type}${i}.toPixel`, back ?? null, 1); put(`~${type}${i}.contains`, inside, 1);
    });
  }
  return flat;
}

const server = await serve(examples), browser = await launch();
const matches = (name, pattern) => pattern.startsWith('=') ? name === pattern.slice(1) : name.includes(pattern);
const queue = Array.from(files.keys()).filter(name => !wanted.length || wanted.some(w => matches(name, w))), results = [];
await Promise.all(Array.from({ length: Math.min(+flags.jobs || 6, queue.length) }, async () => {
  const context = await browser.createBrowserContext(), tab = await context.newPage();
  await tab.setViewport({ width: WIDTH, height: HEIGHT, deviceScaleFactor: 1 });
  while (queue.length) {
    const name = queue.shift(), code = loadCode(files.get(name));
    try {
      const [theirs, ours] = [];
      const seen = {};
      for (const lib of ['echarts', 'bchart']) {
        await tab.goto(`${server.origin}/page?lib=${lib}`);
        await tab.evaluate(input => window.runExample(input), { code, theme: null, renderer: 'canvas', timers: 1 });
        await tab.evaluate(async () => { for (let i = 0; i < 5 && !window.chart.getModel(); i++) { window.nextTimer(); await new Promise(resolve => setTimeout(resolve, 200)); } });
        seen[lib] = await tab.evaluate(`(${look})(${JSON.stringify(flags.eval || '')})`);
      }
      const keys = new Set([...Object.keys(seen.echarts), ...Object.keys(seen.bchart)]);
      const same = (a, b) => a === b || (typeof a === 'number' && typeof b === 'number' && Math.abs(a - b) <= Math.max(0.02, Math.abs(a) * 1e-6));
      results.push({ name, total: keys.size, off: Array.from(keys).filter(key => !same(seen.echarts[key], seen.bchart[key])).map(key => [key, seen.echarts[key], seen.bchart[key]]) });
    } catch (error) { results.push({ name, total: 0, off: [['failed', '', String(error).split('\n')[0]]] }); }
  }
  await context.close();
}));
await browser.close();
server.close();
results.sort((a, b) => a.off.length - b.off.length);
for (const { name, total, off } of results) {
  if (!off.length) continue;
  console.log(`${name}: ${off.length} of ${total} differ`);
  for (const [key, a, b] of off.slice(0, wanted.length ? 60 : 12)) console.log(`    ${key}: ${JSON.stringify(a)?.slice(0, 90)} | ${JSON.stringify(b)?.slice(0, 90)}`);
}
console.log(`${results.filter(r => !r.off.length).length} of ${results.length} examples the same`);
