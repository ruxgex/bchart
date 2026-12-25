// Compares what is under the pointer: asks ECharts and Bchart for the element at a grid of points of every example.
//   node compat/hits.mjs [example…] [--step=5] [--jobs=6]
import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { PNG } from 'pngjs';
import { exampleFiles, examplesDir, HEIGHT, join3, launch, loadCode, parseArguments, root, serve, WIDTH } from './lib.mjs';

const { flags, names: wanted } = parseArguments(), examples = examplesDir(), files = exampleFiles(examples), step = +flags.step || 5;
const out = join(root, 'compat/out/hits');
mkdirSync(out, { recursive: true });

/** Runs in the page: what is at every point, as numbers into a list of names. Points are further apart where looking takes long. */
function probe(step) {
  const { chart } = window, { handler } = chart.getZr(), names = [''], known = new Map([['', 0]]), grid = [];
  const began = performance.now();
  if (!Array.isArray(step)) {
    for (let i = 0; i < 40; i++) handler.findHover(i * 17, i * 13);
    const each = (performance.now() - began) / 40, points = chart.getWidth() * chart.getHeight() / step / step;
    step = [Math.ceil(step * Math.max(1, Math.sqrt(each * points / 6000)))];
  }
  [step] = step;
  const info = el => {
    if (el.ec) return el.ec;
    for (const key of Object.keys(el)) if (key.startsWith('__ec_inner_') && el[key] && ('dataIndex' in el[key] || 'eventData' in el[key] || 'componentMainType' in el[key])) return el[key];
    return null;
  };
  const describe = target => {
    for (let el = target; el; el = el.__hostTarget || el.parent) {
      const data = info(el);
      if (data?.dataIndex != null && data.seriesIndex != null) return `item ${data.seriesIndex}:${data.dataType && data.dataType !== 'main' ? data.dataType : ''}:${data.dataIndex}${target.cursor === 'pointer' ? '' : ' ' + target.cursor}`;
      if (data?.eventData) return `${data.eventData.componentType} ${data.eventData.targetType || ''} ${data.eventData.name ?? data.eventData.value ?? ''}`.trim();
    }
    return target.cursor || 'default';
  };
  for (let y = 0; y < chart.getHeight(); y += step) {
    for (let x = 0; x < chart.getWidth(); x += step) {
      const { target } = handler.findHover(x, y), name = target ? describe(target) : '';
      if (!known.has(name)) { known.set(name, names.length); names.push(name); }
      grid.push(known.get(name));
    }
  }
  return { names, grid, step };
}

async function visit(tab, lib, code, step) {
  await tab.goto(`${server.origin}/page?lib=${lib}`);
  await tab.evaluate(input => window.runExample(input), { code, theme: null, renderer: 'canvas', timers: 0 });
  return tab.evaluate(probe, step);
}
/** A picture with one colour per element. */
function picture({ names, grid, step }, other) {
  const png = new PNG({ width: WIDTH, height: HEIGHT }), columns = Math.ceil(WIDTH / step);
  for (let y = 0; y < HEIGHT; y++) {
    for (let x = 0; x < WIDTH; x++) {
      const i = Math.floor(y / step) * columns + Math.floor(x / step), name = names[grid[i]] || '';
      let hash = 7;
      for (let k = 0; k < name.length; k++) hash = (hash * 31 + name.charCodeAt(k)) >>> 0;
      const colour = other ? (names[grid[i]] === other.names[other.grid[i]] ? [235, 235, 235] : [230, 0, 0]) : name ? [hash % 200, (hash >> 8) % 200, (hash >> 16) % 200] : [255, 255, 255];
      png.data.set([...colour, 255], (y * WIDTH + x) * 4);
    }
  }
  return png;
}

const server = await serve(examples), browser = await launch(), results = [];
const queue = Array.from(files.keys()).filter(name => !wanted.length || wanted.some(w => w.startsWith('=') ? name === w.slice(1) : name.includes(w)));
await Promise.all(Array.from({ length: Math.min(+flags.jobs || 6, queue.length) }, async () => {
  const context = await browser.createBrowserContext(), tab = await context.newPage();
  await tab.setViewport({ width: WIDTH, height: HEIGHT, deviceScaleFactor: 1 });
  while (queue.length) {
    const name = queue.shift(), code = loadCode(files.get(name));
    try {
      const theirs = await visit(tab, 'echarts', code, step), ours = await visit(tab, 'bchart', code, [theirs.step]), pairs = new Map();
      let hit = 0, same = 0;
      const columns = Math.ceil(WIDTH / theirs.step);
      theirs.grid.forEach((id, i) => {
        const a = theirs.names[id], b = ours.names[ours.grid[i]];
        if (!a && !b) return;
        hit++;
        if (a === b) { same++; return; }
        const key = `${a || 'nothing'} → ${b || 'nothing'}`, x = i % columns * theirs.step, y = Math.floor(i / columns) * theirs.step;
        const seen = pairs.get(key) || { n: 0, x0: x, y0: y, x1: x, y1: y };
        pairs.set(key, { n: seen.n + 1, x0: Math.min(seen.x0, x), y0: Math.min(seen.y0, y), x1: Math.max(seen.x1, x), y1: Math.max(seen.y1, y) });
      });
      results.push({ name, hit, score: hit ? same / hit : 1, pairs: Array.from(pairs, ([key, { n, x0, y0, x1, y1 }]) => [`${key}${wanted.length ? ` at ${x0},${y0}–${x1},${y1}` : ''}`, n]).sort((a, b) => b[1] - a[1]) });
      if (same < hit) writeFileSync(join(out, `${name}.png`), PNG.sync.write(join3([picture(theirs), picture(ours), picture(theirs, ours)])));
    } catch (error) { results.push({ name, hit: 0, score: 0, pairs: [[String(error).slice(0, 200), 1]] }); }
  }
  await context.close();
}));
await browser.close();
server.close();
results.sort((a, b) => a.score - b.score);
for (const { name, hit, score, pairs } of results) {
  if (score < 1 || wanted.length) console.log(`${(score * 100).toFixed(1).padStart(5)}  ${name.padEnd(30)} ${String(hit).padStart(5)} points  ${pairs.slice(0, wanted.length ? 12 : 3).map(([text, n]) => `${text} (${n})`).join(', ')}`);
}
console.log(`${results.filter(r => r.score === 1).length} of ${results.length} examples the same, ${results.filter(r => r.score >= 0.99).length} at 99 % or more`);
