// Drives ECharts and Bchart with the same mouse input and compares pictures, tooltips and events.
//   node compat/interact.mjs [name…] [--jobs=6] [--ratio=2] [--all] [--events]
//   node compat/interact.mjs --sweep=hover|click|leave [example…]   does the same to one item of every example
import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { PNG } from 'pngjs';
import { compare, exampleFiles, examplesDir, HEIGHT, join3, launch, loadCode, parseArguments, root, serve, WIDTH } from './lib.mjs';
import { scenarios } from './scenarios.mjs';

const { flags, names: wanted } = parseArguments(), examples = examplesDir(), files = exampleFiles(examples), out = join(root, 'compat/out/interact');
mkdirSync(out, { recursive: true });

const EVENTS = ['click', 'mouseover', 'mouseout', 'globalout', 'highlight', 'downplay', 'selectchanged', 'legendselectchanged', 'legendselected', 'legendunselected',
  'legendselectall', 'legendinverseselect', 'legendscroll', 'datazoom', 'datarangeselected', 'timelinechanged', 'timelineplaychanged', 'restore', 'dataviewchanged', 'magictypechanged',
  'geoselectchanged', 'geoselected', 'geounselected', 'axisareaselected', 'brush', 'brushEnd', 'brushselected', 'globalcursortaken', 'updateaxispointer', 'showtip', 'hidetip',
  'graphroam', 'georoam', 'treeroam', 'treemaproottonode', 'sunburstroottonode', 'treeexpandandcollapse', 'nodedrag'];

/** Runs in the page: a point where the mouse is over an item, given as [series, item, data type]. */
function findItem([seriesIndex, item, dataType]) {
  const { chart } = window, series = chart.getModel().getSeriesByIndex(seriesIndex), data = series?.getData(dataType), count = data?.count();
  if (!count) return null;
  let index = item === 'middle' ? count >> 1 : item === 'last' ? count - 1 : item, el = data.getItemGraphicEl(index);
  for (let i = 0; item === 'middle' && !el && i < count; i++) el = data.getItemGraphicEl(index = i);
  if (el) {
    el.traverse?.(child => { child.getBoundingRect(); });
    const rect = el.getBoundingRect().clone(), { handler } = chart.getZr();
    if (el.transform) rect.applyTransform(el.transform);
    const tries = [[0.5, 0.5]];
    for (let i = 1; i < 12; i++) for (let j = 1; j < 12; j++) tries.push([i / 12, j / 12]);
    const over = (x, y) => { for (let hit = handler.findHover(x, y)?.target; hit; hit = hit.__hostTarget || hit.parent) if (hit === el) return true; return false; };
    // Places at the edge of an item may belong to its neighbour in the other library.
    for (const room of [3, 1, 0]) {
      for (const [u, v] of tries) {
        const x = Math.round(rect.x + rect.width * u), y = Math.round(rect.y + rect.height * v);
        if (x < 1 || y < 1 || x >= chart.getWidth() || y >= chart.getHeight()) continue;
        if (over(x, y) && (!room || [[room, 0], [-room, 0], [0, room], [0, -room]].every(([dx, dy]) => over(x + dx, y + dy)))) return [x, y];
      }
    }
  }
  const layout = data.getItemLayout(index);
  // Lines, which are too thin to be found that way.
  if (el && Array.isArray(layout?.[0])) {
    const [p, q, c] = layout, { handler } = chart.getZr();
    for (let i = 2; i < 40; i++) {
      const t = (i * 17 % 41) / 41, [x, y] = [0, 1].map(k => Math.round(c ? p[k] * (1 - t) ** 2 + c[k] * 2 * t * (1 - t) + q[k] * t * t : p[k] + (q[k] - p[k]) * t));
      for (let hit = handler.findHover(x, y)?.target; hit; hit = hit.__hostTarget || hit.parent) if (hit === el) return [x, y];
    }
    return null;
  }
  return Array.isArray(layout) && layout.length === 2 && layout.every(Number.isFinite) ? layout.map(Math.round) : null;
}

/** Fingers on the screen: the places of all fingers at each moment. */
async function touch(tab, moments) {
  const session = await tab.createCDPSession(), send = (type, fingers) => session.send('Input.dispatchTouchEvent', { type, touchPoints: fingers.map(([x, y], id) => ({ x, y, id })) });
  await send('touchStart', moments[0]);
  for (const fingers of moments.slice(1)) { await send('touchMove', fingers); await new Promise(resolve => setTimeout(resolve, 20)); }
  await send('touchEnd', []);
  await session.detach();
}
const between = (steps, from, to) => Array.from({ length: steps + 1 }, (_, i) => from.map((point, k) => point.map((v, c) => Math.round(v + (to[k][c] - v) * i / steps))));

/** `points` are the places of items; they are looked up in ECharts and used again in Bchart. */
async function play(context, lib, scenario, code, points) {
  // Every run has a page of its own: a pinch may leave it enlarged. Only a device with a touch screen has touch events.
  const tab = await context.newPage();
  await tab.setViewport({ width: WIDTH + 100, height: HEIGHT + 50, deviceScaleFactor: ratio, hasTouch: scenario.steps.some(([kind]) => ['tap', 'swipe', 'pinch'].includes(kind)) });
  await tab.goto(`${server.origin}/page?lib=${lib}`);
  const errors = await tab.evaluate(input => window.runExample(input), { code, theme: null, renderer: 'canvas', timers: 0 });
  // some examples set their option in a timer
  await tab.evaluate(async () => { for (let i = 0; i < 5 && !window.chart.getModel(); i++) { window.nextTimer(); await new Promise(resolve => setTimeout(resolve, 200)); } });
  await tab.evaluate(names => {
    window.__events = [];
    const simple = (value, depth) => {
      if (value == null || typeof value !== 'object') return typeof value === 'function' ? undefined : typeof value === 'number' ? Math.round(value * 1e4) / 1e4 : value;
      if (depth > 4 || value instanceof Node || (depth && value.event) || (value.constructor !== Object && !Array.isArray(value))) return undefined;
      if (Array.isArray(value)) return value.slice(0, 20).map(item => simple(item, depth + 1));
      const plain = {};
      for (const key of Object.keys(value).sort()) if (!['event', 'from', '$vars', 'encode', 'dimensionNames', 'dispatchAction'].includes(key)) { const v = simple(value[key], depth + 1); if (v !== undefined) plain[key] = v; }
      return plain;
    };
    for (const name of names) window.chart.on(name, params => window.__events.push(JSON.stringify(simple(params, 0))));
  }, EVENTS);
  const found = [];
  for (const [kind, ...raw] of scenario.steps) {
    const { mouse } = tab;
    let args = raw;
    if (Array.isArray(raw[0])) {
      const point = points ? points[found.length] : await tab.evaluate(`(${findItem})(${JSON.stringify(raw[0])})`);
      found.push(point);
      if (!point) continue;
      args = [...point, ...raw.slice(1)];
    }
    if (kind === 'move') { await mouse.move(args[0] - 6, args[1] - 4); await mouse.move(args[0], args[1], { steps: 2 }); }
    else if (kind === 'click') { await mouse.move(args[0], args[1]); await mouse.click(args[0], args[1]); }
    else if (kind === 'down') await mouse.down();
    else if (kind === 'up') await mouse.up();
    else if (kind === 'drag') { await mouse.move(args[0], args[1]); await mouse.down(); await mouse.move(args[2], args[3], { steps: args[4] || 8 }); await mouse.up(); }
    else if (kind === 'wheel') { await mouse.move(args[0], args[1]); await mouse.wheel({ deltaY: args[2] }); }
    else if (kind === 'leave') await mouse.move(WIDTH + 60, HEIGHT + 20);
    else if (kind === 'tap') await touch(tab, [[args.slice(0, 2)]]);
    else if (kind === 'swipe') await touch(tab, between(args[4] || 8, [args.slice(0, 2)], [args.slice(2, 4)]));
    // two fingers around a point, at first `from` and in the end `to` pixels apart
    else if (kind === 'pinch') { const [x, y, from, to] = args, fingers = apart => [[x - apart / 2, y], [x + apart / 2, y]]; await touch(tab, between(8, fingers(from), fingers(to))); }
    else if (kind === 'action') await tab.evaluate(payload => window.chart.dispatchAction(payload), args[0]);
    else if (kind === 'eval') await tab.evaluate(source => (0, eval)(source), args[0]);
    await new Promise(resolve => setTimeout(resolve, kind === 'wait' ? args[0] : 80));
  }
  await new Promise(resolve => setTimeout(resolve, 700));
  // Pages in the background draw their frames late; make sure the last one is there.
  await tab.evaluate(() => new Promise(resolve => { let left = 5; const next = () => { if (left--) requestAnimationFrame(next); else { window.chart.getZr().flush(); setTimeout(resolve, 30); } }; next(); }));
  const state = await tab.evaluate(() => {
    const tip = Array.from(document.querySelectorAll('div')).find(el => el.style.zIndex === '9999999');
    return { events: window.__events, tip: tip && tip.style.visibility !== 'hidden' && tip.style.display !== 'none' ? `${tip.style.transform} ${tip.innerText}` : '', errors: window.__errors };
  });
  // `captureBeyondViewport` would resize the page for a moment, which makes the browser send mouse events.
  const picture = PNG.sync.read(Buffer.from(await tab.screenshot({ clip: { x: 0, y: 0, width: WIDTH, height: HEIGHT }, type: 'png', captureBeyondViewport: false })));
  // ECharts also sends this one when a chart has no brush at all.
  if (!await tab.evaluate(() => (window.chart.getOption().brush || []).length)) state.events = state.events.filter(event => event !== '{"batch":[],"type":"brushselected"}');
  await tab.close();
  return { ...state, errors: errors.concat(state.errors), picture, found };
}

const SWEEPS = {
  hover: [['move', [0, 'middle']]],
  click: [['click', [0, 'middle']]],
  leave: [['move', [0, 'middle']], ['wait', 400], ['leave']],
};
const sweep = flags.sweep && SWEEPS[flags.sweep];
if (flags.sweep && !sweep) throw new Error(`--sweep is one of ${Object.keys(SWEEPS).join(', ')}`);
const known = sweep ? Array.from(files.keys(), name => ({ name, example: name, steps: sweep })) : scenarios;
const matches = (name, pattern) => pattern.startsWith('=') ? name === pattern.slice(1) : name.includes(pattern);

/** One event in a few words. */
function brief(text) {
  if (!text) return '';
  const { type, batch, ...rest } = JSON.parse(text), one = item => [item.seriesIndex, item.dataType, item.dataIndex].filter(part => part != null).join(':');
  return `${type} ${batch ? batch.map(one).join(' ') : one(rest)}`.trim().slice(0, 40).padEnd(20) + ' ' + (batch ? '' : JSON.stringify(rest).slice(1, 60));
}

const ratio = +flags.ratio || 1, server = await serve(examples), browser = await launch(ratio);
const queue = known.filter(s => !wanted.length || wanted.some(w => matches(s.name, w))), results = [];
await Promise.all(Array.from({ length: Math.min(+flags.jobs || 6, queue.length) }, async () => {
  const context = await browser.createBrowserContext();
  while (queue.length) {
    const scenario = queue.shift(), code = loadCode(files.get(scenario.example));
    try {
      const theirs = await play(context, 'echarts', scenario, code), ours = await play(context, 'bchart', scenario, code, theirs.found);
      const { score, diff } = compare(theirs.picture, ours.picture);
      writeFileSync(join(out, `${scenario.name}.png`), PNG.sync.write(join3([theirs.picture, ours.picture, diff])));
      const missing = theirs.events.filter(e => !ours.events.includes(e)), extra = ours.events.filter(e => !theirs.events.includes(e));
      const differs = missing.length || extra.length || theirs.events.length !== ours.events.length;
      results.push({ name: scenario.name, at: theirs.found, score, tip: theirs.tip === ours.tip, tips: [theirs.tip, ours.tip], events: !differs, lists: [theirs.events, ours.events], count: [theirs.events.length, ours.events.length], missing, extra, errors: ours.errors });
    } catch (error) { results.push({ name: scenario.name, score: 0, tip: false, tips: [], events: false, missing: [], extra: [], errors: [String(error)] }); }
  }
  await context.close();
}));
await browser.close();
server.close();
results.sort((a, b) => a.score - b.score);
for (const r of results) {
  console.log(`${(r.score * 100).toFixed(1).padStart(5)}  ${r.name.padEnd(24)} tooltip ${r.tip ? 'same' : 'DIFFERS'}  events ${r.events ? 'same' : `DIFFER (${r.count})`}${r.at?.length ? '  at ' + r.at.map(point => point ? point.join(',') : '-').join(' ') : ''}${r.errors.length ? '  ! ' + r.errors[0].slice(0, 300) : ''}`);
  if (wanted.length || flags.all) {
    if (!r.tip) console.log('    theirs:', JSON.stringify(r.tips[0]), '\n    ours:  ', JSON.stringify(r.tips[1]));
    if (flags.events && r.lists) for (let i = 0; i < Math.max(...r.count); i++) console.log(`   ${r.lists[0][i] === r.lists[1][i] ? ' ' : '≠'}${brief(r.lists[0][i]).padEnd(92)}${brief(r.lists[1][i])}`);
    else for (const e of r.missing.slice(0, 5)) console.log('    missing', String(e).slice(0, 700));
    if (!flags.events) for (const e of r.extra.slice(0, 5)) console.log('    extra  ', String(e).slice(0, 700));
  }
}
const same = results.filter(r => r.score >= 0.99 && r.tip && r.events).length;
console.log(`${same} of ${results.length} scenarios the same`);
