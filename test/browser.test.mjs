// What only shows in a browser: sizes, frames, the pointer, memory. Skipped where there is no Chrome.
import assert from 'node:assert/strict';
import { dirname, join } from 'node:path';
import { after, afterEach, before, describe, test } from 'node:test';
import { fileURLToPath } from 'node:url';
import puppeteer from 'puppeteer-core';
import { findChrome } from '../compat/lib.mjs';

const script = join(dirname(fileURLToPath(import.meta.url)), '.built/page.js');
let chrome = null;
try { chrome = findChrome(); } catch { /* skipped */ }

/** Runs in every page: options to draw, and helpers. */
function prepare() {
  const words = ['a', 'b', 'c', 'd', 'e'], plane = { xAxis: {}, yAxis: {} }, axes = { xAxis: { data: words }, yAxis: {} };
  window.OPTIONS = {
    bar: { ...axes, series: [{ type: 'bar', data: [5, 3, 4, 1, 2] }] },
    line: { ...axes, series: [{ type: 'line', smooth: true, areaStyle: {}, data: [5, 3, 4, 1, 2] }] },
    scatter: { ...plane, series: [{ type: 'scatter', data: [[1, 2], [3, 4], [5, 1]] }] },
    pie: { series: [{ type: 'pie', data: words.map((name, i) => ({ name, value: i + 1 })) }] },
    radar: { radar: { indicator: words.map(name => ({ name, max: 5 })) }, series: [{ type: 'radar', data: [{ value: [1, 2, 3, 4, 5] }] }] },
    heatmap: { xAxis: { data: words }, yAxis: { data: words }, visualMap: { max: 9 }, series: [{ type: 'heatmap', label: { show: true }, data: words.flatMap((_, x) => words.map((_, y) => [x, y, x + y])) }] },
    graph: { series: [{ type: 'graph', layout: 'circular', roam: true, data: words.map(name => ({ name })), links: words.map((name, i) => ({ source: name, target: words[(i + 2) % 5] })) }] },
    sankey: { series: [{ type: 'sankey', data: words.map(name => ({ name })), links: [{ source: 'a', target: 'b', value: 3 }, { source: 'a', target: 'c', value: 2 }, { source: 'b', target: 'd', value: 1 }, { source: 'c', target: 'e', value: 2 }] }] },
    tree: { series: [{ type: 'tree', data: [{ name: 'r', children: words.map(name => ({ name })) }] }] },
    treemap: { series: [{ type: 'treemap', animation: false, breadcrumb: { show: false }, data: words.map((name, i) => ({ name, value: i + 1 })) }] },
    sunburst: { series: [{ type: 'sunburst', data: words.map((name, i) => ({ name, value: i + 1 })) }] },
    gauge: { series: [{ type: 'gauge', data: [{ value: 40, name: 'x' }] }] },
    funnel: { series: [{ type: 'funnel', data: words.map((name, i) => ({ name, value: i + 1 })) }] },
    calendar: { calendar: { range: '2026-02' }, series: [{ type: 'scatter', coordinateSystem: 'calendar', data: [['2026-02-03', 1], ['2026-02-10', 2]] }] },
    parts: { ...axes, title: { text: 'Title', left: 'right' }, legend: {}, tooltip: { trigger: 'axis' }, toolbox: { feature: { saveAsImage: {}, dataZoom: {} } }, dataZoom: [{ type: 'slider' }], series: [{ name: 's', type: 'bar', data: [5, 3, 4, 1, 2], markPoint: { data: [{ type: 'max' }] } }] },
  };
  const { body } = document;
  window.box = (width = 600, height = 400) => { const div = document.createElement('div'); div.style.cssText = `width:${width}px;height:${height}px`; body.append(div); return div; };
  window.wait = ms => new Promise(resolve => setTimeout(resolve, ms));
  window.still = option => ({ animation: false, ...option });
  window.fresh = (option, ...size) => { const div = box(...size), chart = bchart.init(div); chart.setOption(still(option)); const url = chart.getDataURL(); chart.dispose(); div.remove(); return url; };
  window.noise = seed => () => { seed = Math.imul(seed ^ seed >>> 15, seed | 1); seed ^= seed + Math.imul(seed ^ seed >>> 7, seed | 61); return ((seed ^ seed >>> 14) >>> 0) / 4294967296; };
  window.imageSize = url => new Promise((resolve, reject) => { const image = new Image(); image.onload = () => resolve([image.width, image.height]); image.onerror = reject; image.src = url; });
}
/** Counts what is listened to outside of the elements a chart made itself. */
function countListeners() {
  const { addEventListener, removeEventListener } = EventTarget.prototype, live = window.__listeners = new Map();
  const key = (target, args) => target === window || target === document || target instanceof Element && target.isConnected ? `${target === window ? 'window' : target.nodeName} ${args[0]}` : null;
  EventTarget.prototype.addEventListener = function (...args) { const k = key(this, args); if (k) live.set(k, (live.get(k) || 0) + 1); return addEventListener.apply(this, args); };
  EventTarget.prototype.removeEventListener = function (...args) { const k = key(this, args); if (k) live.set(k, (live.get(k) || 0) - 1); return removeEventListener.apply(this, args); };
}

describe('in a browser', { skip: chrome ? false : 'no Chrome' }, () => {
  let browser, page, problems;
  before(async () => { browser = await puppeteer.launch({ executablePath: chrome, headless: true, args: ['--js-flags=--expose-gc', '--force-device-scale-factor=1', '--hide-scrollbars'] }); });
  after(() => browser?.close());
  afterEach(async () => { await page?.close(); page = null; });

  async function open(viewport = {}) {
    page = await browser.newPage();
    problems = [];
    await page.setViewport({ width: 800, height: 900, ...viewport });
    page.on('pageerror', error => problems.push(error.stack || error.message));
    // The browser has an opinion on tests that read pixels.
    page.on('console', message => { if (['error', 'warn', 'warning'].includes(message.type()) && !/willReadFrequently/.test(message.text())) problems.push(message.text()); });
    await page.evaluateOnNewDocument(countListeners);
    await page.goto('about:blank');
    await page.setContent('<!doctype html><style>body{margin:0;overscroll-behavior:none}</style>');
    await page.evaluate(countListeners);
    await page.addScriptTag({ path: script });
    await page.evaluate(prepare);
    return page;
  }
  const clean = () => assert.deepEqual(problems, []);

  test('a container without a size, and one that loses it for a while', async () => {
    await open();
    const wrong = await page.evaluate(() => {
      const out = [];
      for (const [name, option] of Object.entries(OPTIONS)) {
        const div = box(0, 0), chart = bchart.init(div), want = fresh(option);
        chart.setOption(still(option));
        const size = (width, height) => { div.style.width = width + 'px'; div.style.height = height + 'px'; chart.resize(); };
        size(600, 400);
        if (chart.getDataURL() !== want) out.push(`${name}: started at 0`);
        for (const [width, height] of [[0, 0], [600, 0], [0, 400], [3, 2]]) {
          size(width, height);
          size(600, 400);
          if (chart.getDataURL() !== want) out.push(`${name}: after ${width} × ${height}`);
        }
        chart.dispose();
        div.remove();
      }
      return out;
    });
    assert.deepEqual(wrong, []);
    problems = problems.filter(text => !/clientWidth|clientHeight/.test(text));
    clean();
  });

  test('nothing is left behind by a chart that is disposed at any moment', async () => {
    await open();
    const left = await page.evaluate(async () => {
      const out = [], before = new Map(__listeners);
      for (const [name, option] of Object.entries(OPTIONS)) {
        for (const pause of [0, 30, 120]) {
          for (const renderer of ['canvas', 'svg']) {
            const div = box(), chart = bchart.init(div, null, { renderer });
            chart.setOption({ tooltip: {}, ...option });
            await wait(pause);
            chart.dispatchAction({ type: 'showTip', seriesIndex: 0, dataIndex: 1 });
            chart.dispatchAction({ type: 'highlight', seriesIndex: 0, dataIndex: 1 });
            if (pause === 30) chart.showLoading();
            if (pause === 120) chart.setOption({ series: [{ data: option.series[0].data.slice(1) }] });
            chart.dispose();
            if (div.childNodes.length || !chart.isDisposed()) out.push(`${name} ${renderer} after ${pause}: ${div.innerHTML.slice(0, 80)}`);
            div.remove();
          }
        }
      }
      await wait(600);
      for (const [key, count] of __listeners) if (count > (before.get(key) || 0) && !/^(CANVAS|svg|DIV) /.test(key)) out.push(`listener ${key}: ${count - (before.get(key) || 0)}`);
      if (document.body.querySelectorAll('div, canvas, svg').length) out.push(document.body.innerHTML.slice(0, 200));
      return out;
    });
    assert.deepEqual(left, []);
    clean();
  });

  test('disposing in the middle of a drag, from handlers and twice', async () => {
    await open();
    await page.evaluate(() => {
      const div = box();
      window.chart = bchart.init(div);
      chart.setOption(still(OPTIONS.parts));
    });
    // the handle of the slider, then the rectangle of the toolbox' zoom
    const drag = async (from, to, middle) => { await page.mouse.move(...from); await page.mouse.down(); await page.mouse.move(...to, { steps: 3 }); await middle(); await page.mouse.move(to[0] + 9, to[1] + 9, { steps: 2 }); await page.mouse.up(); };
    await drag([300, 385], [200, 385], () => page.evaluate(() => chart.dispose()));
    assert.equal(await page.evaluate(() => { chart.dispose(); return chart.isDisposed(); }), true);
    await page.evaluate(() => {
      document.body.innerHTML = '';
      window.chart = bchart.init(box());
      chart.setOption(still(OPTIONS.parts));
      chart.dispatchAction({ type: 'takeGlobalCursor', key: 'dataZoomSelect', dataZoomSelectActive: true });
    });
    await drag([200, 100], [300, 200], () => page.evaluate(() => chart.dispose()));
    for (const event of ['click', 'mouseover', 'mousedown', 'mousemove', 'globalout', 'updateAxisPointer', 'finished']) {
      await page.evaluate(event => {
        document.body.innerHTML = '';
        window.chart = bchart.init(box());
        chart.setOption({ ...OPTIONS.parts, dataZoom: [], animation: event === 'finished' });
        chart.on(event, () => chart.dispose());
      }, event);
      await page.mouse.move(150, 200); await page.mouse.move(130, 290, { steps: 3 });
      await page.mouse.click(130, 290);
      await page.mouse.move(700, 700);
      await page.evaluate(ms => wait(ms), event === 'finished' ? 1500 : 60);
      assert.equal(await page.evaluate(() => chart.isDisposed()), true, event);
    }
    // several actions at once, of which the first ends it
    await page.evaluate(() => {
      for (const last of [{ flush: true }, undefined]) {
        const chart = bchart.init(box());
        chart.setOption(still(OPTIONS.parts));
        chart.on('highlight', () => { chart.dispatchAction({ type: 'downplay', seriesIndex: 0 }); chart.dispose(); });
        chart.on('legendselectchanged', () => chart.dispatchAction({ type: 'highlight', seriesIndex: 0, dataIndex: 1 }));
        chart.dispatchAction({ type: 'legendToggleSelect', name: 's' }, last);
        if (!chart.isDisposed()) throw new Error('still there');
      }
    });
    problems = problems.filter(text => !/disposed/.test(text));
    clean();
  });

  test('options set from handlers', async () => {
    await open();
    const seen = await page.evaluate(async () => {
      const chart = window.chart = bchart.init(box()), seen = [];
      chart.on('click', ({ dataIndex }) => { seen.push(dataIndex); chart.setOption({ series: [{ data: [1, 1, 1, 1, 9] }] }); });
      let rounds = 0;
      chart.on('finished', () => { if (++rounds < 4) chart.setOption({ series: [{ data: [rounds, 2, 3, 4, 5] }] }); });
      chart.on('legendselectchanged', ({ selected }) => chart.setOption({ title: { text: selected.s ? 'on' : 'off' } }));
      chart.setOption(still({ ...OPTIONS.parts, dataZoom: [] }));
      await wait(400);
      seen.push(`rounds ${rounds > 3}`);
      chart.dispatchAction({ type: 'legendToggleSelect', name: 's' });
      seen.push(chart.getOption().title[0].text);
      chart.dispatchAction({ type: 'legendToggleSelect', name: 's' });
      seen.push(chart.getOption().title[0].text);
      return seen;
    });
    assert.deepEqual(seen, ['rounds true', 'off', 'on']);
    const [x, y] = await page.evaluate(() => chart.convertToPixel('grid', ['e', 1]));
    await page.mouse.click(x, y);
    assert.deepEqual(await page.evaluate(() => [chart.getOption().series[0].data, chart.getModel().getSeriesByIndex(0).getData().get('y', 4)]), [[1, 1, 1, 1, 9], 9]);
    clean();
  });

  test('memory of the core is given back, and growing it harms nobody', async () => {
    await open();
    const [first, same, later, bytes] = await page.evaluate(async () => {
      const random = noise(7), cloud = n => Array.from({ length: n }, () => [random() * 100, random() * 100]);
      const crowd = { ...OPTIONS.scatter, series: [{ type: 'scatter', symbolSize: 5, data: cloud(20000) }, { type: 'line', symbol: 'none', data: cloud(8000).sort((a, b) => a[0] - b[0]) }] };
      const old = bchart.init(box()), before = (old.setOption(still(crowd)), old.getDataURL());
      const used = () => bchart.wasmBytesInUse(), size = () => bchart.core().memory.buffer.byteLength;
      const collect = async () => { for (let i = 0; i < 6; i++) { gc(); await wait(30); } };
      const heavy = async () => {
        const div = box(), chart = bchart.init(div), flat = new Float64Array(400000).map(random);
        chart.setOption(still({ ...OPTIONS.scatter, series: [{ type: 'scatter', dimensions: ['x', 'y'], data: flat }, { type: 'line', dimensions: ['x', 'y'], data: flat.slice().sort() }] }));
        chart.setOption({ xAxis: { max: 0.5 } });
        chart.dispose();
        div.remove();
      };
      const small = size();
      await heavy();
      const grown = size();
      old.dispatchAction({ type: 'highlight', seriesIndex: 0, dataIndex: 5 });
      old.dispatchAction({ type: 'downplay', seriesIndex: 0, dataIndex: 5 });
      old.resize({ width: 300 });
      old.resize({ width: 600 });
      const same = old.getDataURL() === before;
      await collect();
      const first = used();
      for (let i = 0; i < 12; i++) { await heavy(); if (i % 3 === 2) await collect(); }
      await collect();
      return [first, same, used(), [small, grown, size()]];
    });
    assert.equal(same, true, 'an older chart looks the same after the memory has grown');
    assert.ok(bytes[1] > bytes[0], `the memory grew: ${bytes}`);
    assert.ok(later <= first * 1.1 + 1e5, `in use after one chart ${first}, after twelve more ${later}`);
    assert.ok(bytes[2] <= bytes[1] * 4, `size of the memory: ${bytes}`);
    clean();
  });

  test('data that is replaced again and again does not pile up', async () => {
    await open();
    const [used, sizes] = await page.evaluate(async () => {
      const random = noise(3), chart = bchart.init(box()), used = [], sizes = [];
      const next = () => { const flat = new Float64Array(200000); for (let i = 0; i < flat.length; i += 2) { flat[i] = i; flat[i + 1] = random(); } return flat; };
      for (let i = 0; i < 40; i++) {
        chart.setOption(still({ ...OPTIONS.scatter, series: [{ type: 'line', showSymbol: false, stack: 'all', dimensions: ['x', 'y'], data: next() }, { type: 'bar', large: true, dimensions: ['x', 'y'], data: next() }] }));
        // the pointer over the chart makes it look for what is there
        chart.getZr().handler.findHover(300 + i, 200);
        used.push(bchart.wasmBytesInUse());
        sizes.push(bchart.core().memory.buffer.byteLength);
      }
      chart.dispose();
      return [[used[1], used[39], bchart.wasmBytesInUse()], [sizes[4], sizes[39]]];
    });
    assert.ok(used[1] <= used[0] * 1.1, `in use after two rounds, after forty and afterwards: ${used}`);
    assert.ok(used[2] < 2e6, `in use after two rounds, after forty and afterwards: ${used}`);
    assert.ok(sizes[1] <= sizes[0] * 1.5, `size of the memory after five rounds and after forty: ${sizes}`);
    clean();
  });

  test('connected charts, one of them disposed', async () => {
    await open();
    await page.evaluate(() => {
      const option = { ...axesOf(), tooltip: { trigger: 'axis' }, legend: {}, dataZoom: [{ type: 'inside' }], series: [{ name: 's', type: 'line', data: [1, 2, 3, 4, 5] }] };
      function axesOf() { return { xAxis: OPTIONS.bar.xAxis, yAxis: {} }; }
      window.charts = [0, 1, 2].map(() => { const chart = bchart.init(box(600, 250)); chart.setOption(still(option)); chart.group = 'g'; return chart; });
      window.log = charts.map(() => []);
      charts.forEach((chart, i) => { for (const name of ['legendselectchanged', 'showtip', 'hidetip', 'datazoom']) chart.on(name, e => log[i].push(e.type)); });
      bchart.connect('g');
    });
    const tips = () => page.evaluate(() => charts.map(chart => !chart.isDisposed() && Array.from(chart.getDom().children).some(el => /z-index: 9999999/.test(el.style.cssText) && el.style.visibility !== 'hidden' && el.style.display !== 'none')));
    await page.mouse.move(300, 120); await page.mouse.move(310, 125);
    await page.evaluate(() => wait(150));
    assert.deepEqual(await tips(), [true, true, true]);
    await page.evaluate(() => { charts[0].dispatchAction({ type: 'legendToggleSelect', name: 's' }); charts[0].dispatchAction({ type: 'dataZoom', start: 20, end: 80 }); });
    assert.deepEqual(await page.evaluate(() => charts.map(chart => [chart.getOption().legend[0].selected.s, chart.getOption().dataZoom[0].start])), [[false, 20], [false, 20], [false, 20]]);
    await page.evaluate(() => { charts[0].dispatchAction({ type: 'legendToggleSelect', name: 's' }); charts[1].dispose(); });
    await page.mouse.move(400, 120); await page.mouse.move(410, 125);
    await page.evaluate(() => wait(150));
    assert.deepEqual(await tips(), [true, false, true]);
    await page.evaluate(() => { bchart.disconnect('g'); charts[0].dispatchAction({ type: 'legendToggleSelect', name: 's' }); });
    assert.deepEqual(await page.evaluate(() => [0, 2].map(i => charts[i].getOption().legend[0].selected.s)), [false, true]);
    clean();
  });

  test('listeners with a query, and without them again', async () => {
    await open();
    await page.evaluate(() => {
      const chart = window.chart = bchart.init(box());
      chart.setOption(still({ ...OPTIONS.bar, xAxis: { ...OPTIONS.bar.xAxis, triggerEvent: true }, series: [{ type: 'bar', name: 's', data: [5, 5, 5, 5, 5] }, { type: 'custom', name: 'own', data: [1], renderItem: () => ({ type: 'group', children: [{ type: 'rect', name: 'part', info: 'hello', shape: { x: 300, y: 0, width: 40, height: 40 } }] }) }] }));
      const seen = window.seen = [], note = name => e => seen.push(name + (e.dataIndex ?? e.value));
      chart.on('click', note('any '));
      chart.on('click', 'series', note('series '));
      chart.on('click', 'series.bar', note('bar '));
      chart.on('click', 'xAxis.category', note('axis '));
      chart.on('click', { seriesName: 's', dataIndex: 1 }, note('second '));
      chart.on('click', { name: 'c' }, note('c '));
      chart.on('click', { seriesName: 'own', element: 'part' }, e => seen.push('part ' + e.info));
      chart.on('click', { dataIndex: 0 }, function () { seen.push('self ' + (this === seen)); }, seen);
      const gone = note('gone ');
      chart.on('click', gone);
      chart.off('click', gone);
      window.at = (x, y) => chart.convertToPixel('grid', [x, y]);
    });
    const press = async (...place) => { await page.mouse.click(...place); const all = await page.evaluate(() => seen.splice(0)); return all; };
    assert.deepEqual(await press(...await page.evaluate(() => at('a', 2))), ['any 0', 'series 0', 'bar 0', 'self true']);
    assert.deepEqual(await press(...await page.evaluate(() => at('b', 2))), ['any 1', 'series 1', 'bar 1', 'second 1']);
    assert.deepEqual(await press(...await page.evaluate(() => at('c', 2))), ['any 2', 'series 2', 'bar 2', 'c 2']);
    assert.deepEqual(await press(310, 10), ['any 0', 'series 0', 'part hello', 'self true']);
    const [x, y] = await page.evaluate(() => at('d', 0));
    assert.deepEqual(await press(x, y + 14), ['any 3', 'axis 3']);
    await page.evaluate(() => chart.off('click'));
    assert.deepEqual(await press(...await page.evaluate(() => at('a', 2))), []);
    clean();
  });

  test('pictures of one chart and of several', async () => {
    await open();
    const out = await page.evaluate(async () => {
      const make = (renderer, option, width, height) => { const chart = bchart.init(box(width, height), null, { renderer }); chart.setOption(still(option)); chart.group = 'g'; return chart; };
      const chart = make('canvas', OPTIONS.parts, 600, 400), other = make('canvas', OPTIONS.pie, 300, 200), svg = make('svg', OPTIONS.parts, 600, 400);
      svg.group = 'other';
      const plain = chart.getDataURL(), size = async url => (await imageSize(url)).join('x');
      const without = { ...OPTIONS.parts }; delete without.toolbox;
      bchart.connect('g');
      const result = {
        plain: await size(plain), twice: await size(chart.getDataURL({ pixelRatio: 2 })), jpeg: chart.getDataURL({ type: 'jpeg', backgroundColor: '#fff' }).slice(0, 22),
        excluded: chart.getDataURL({ excludeComponents: ['toolbox'] }) === fresh(without), afterwards: chart.getDataURL() === plain,
        all: await size(chart.getConnectedDataURL({ pixelRatio: 2, connectedBackgroundColor: '#eee' })), alone: chart.getConnectedDataURL() !== plain,
        svg: svg.getDataURL().slice(0, 32), svgSize: await size(svg.getDataURL()), canvas: chart.renderToCanvas({ pixelRatio: 3 }).width,
      };
      return result;
    });
    assert.deepEqual(out, {
      plain: '600x400', twice: '1200x800', jpeg: 'data:image/jpeg;base64', excluded: true, afterwards: true, all: '1200x1200', alone: true, svg: 'data:image/svg+xml;charset=UTF-8', svgSize: '600x400', canvas: 1800,
    });
    clean();
  });

  test('fingers: tap, swipe, pinch, and a touch the browser takes away', async () => {
    await open({ hasTouch: true });
    await page.evaluate(() => {
      const chart = window.chart = bchart.init(box());
      chart.setOption(still({ xAxis: { type: 'value', max: 100 }, yAxis: {}, dataZoom: [{ type: 'inside', start: 40, end: 60, throttle: 0 }], series: [{ type: 'scatter', symbolSize: 10, data: [[50, 5], [45, 9]] }] }));
      window.clicks = [];
      chart.on('click', e => clicks.push(e.dataIndex));
    });
    const session = await page.createCDPSession(), send = (type, ...fingers) => session.send('Input.dispatchTouchEvent', { type, touchPoints: fingers.map(([x, y], id) => ({ x, y, id })) });
    const range = () => page.evaluate(() => { const [{ start, end }] = chart.getOption().dataZoom; return [start, end]; });
    const [x, y] = await page.evaluate(() => chart.convertToPixel('grid', [50, 5]));
    await send('touchStart', [x + 14, y + 6]); await send('touchEnd');
    assert.deepEqual(await page.evaluate(() => clicks.splice(0)), [0], 'a finger finds what is close to it');
    await page.evaluate(() => wait(800));
    await page.mouse.click(x + 14, y + 6);
    assert.deepEqual(await page.evaluate(() => clicks.splice(0)), [], 'a mouse has to be exact');
    const [from] = await range();
    await send('touchStart', [x, 100]); for (let i = 1; i < 6; i++) await send('touchMove', [x - i * 10, 100]); await send('touchEnd');
    const [moved] = await range();
    assert.ok(moved > from, `swiped from ${from} to ${moved}`);
    await send('touchStart', [x - 50, 100], [x + 50, 100]);
    for (let i = 1; i < 6; i++) await send('touchMove', [x - 50 - i * 10, 100], [x + 50 + i * 10, 100]);
    await send('touchEnd');
    const [start, end] = await range();
    assert.ok(Math.abs(end - start - 10) < 0.3, `fingers twice as far apart show half of it: ${start} to ${end}`);
    await send('touchStart', [x, 100]); await send('touchCancel');
    await send('touchStart', [x + 60, 100]); await send('touchEnd');
    assert.deepEqual(await range(), [start, end]);
    clean();
  });

  test('a new size shows at once', async () => {
    await open();
    const [empty, frames] = await page.evaluate(async () => {
      const div = box(), chart = bchart.init(div);
      chart.setOption(still(OPTIONS.bar));
      await wait(50);
      let frames = 0;
      chart.on('rendered', () => { frames++; });
      div.style.width = '500px';
      chart.resize();
      const canvas = div.querySelector('canvas'), { data } = canvas.getContext('2d').getImageData(0, 0, canvas.width, canvas.height), empty = !data.some(v => v);
      const early = frames;
      await wait(100);
      return [empty, [early, frames]];
    });
    assert.equal(empty, false);
    assert.deepEqual(frames, [0, 1]);
    clean();
  });

  test('the end of a long series is heard once, also by those who listen after setting the option', async () => {
    await open();
    const [heard, frames] = await page.evaluate(async () => {
      const next = noise(3), option = still({ xAxis: {}, yAxis: {}, series: [{ type: 'scatter', data: Array.from({ length: 4000 }, () => [next(), next()]) }] });
      const heard = {};
      const run = async (name, before, again) => {
        const chart = bchart.init(box()), listen = () => { heard[name] = 0; chart.on('finished', () => { heard[name]++; }); };
        if (before) listen();
        chart.setOption(option);
        if (again) { await wait(80); chart.setOption(option); }
        if (!before) listen();
        const early = heard[name];
        await wait(120);
        heard[name] = [early, heard[name]];
        chart.dispose();
      };
      await run('before', true);
      await run('after', false);
      await run('after an update', false, true);
      const quiet = bchart.init(box());
      let frames = 0;
      // Charts may be on screen for a while before they get an option.
      quiet.showLoading();
      await wait(60);
      quiet.hideLoading();
      quiet.getZr().on('rendered', () => { frames++; });
      quiet.setOption(option);
      await wait(200);
      return [heard, frames];
    });
    assert.deepEqual(heard, { before: [1, 1], after: [0, 1], 'after an update': [0, 1] });
    assert.ok(frames <= 2, `${frames} frames`);
    clean();
  });

  test('rows that come bit by bit look the same as all at once, and only they are drawn', async () => {
    await open();
    const out = await page.evaluate(async () => {
      const count = 24000, portions = 6, some = noise(5), all = Float32Array.from({ length: count * 2 }, some), rising = all.map((v, i) => i % 2 ? v : i / count / 2);
      const base = { backgroundColor: '#fff', animation: false, xAxis: { min: 0, max: 1 }, yAxis: { min: 0, max: 1 } }, frames = async () => { for (let i = 0; i < 2; i++) await new Promise(resolve => requestAnimationFrame(() => setTimeout(resolve))); };
      const streets = [];
      for (let i = 0; i < count; i += 3) { streets.push(3); for (let k = 0; k < 3; k++) streets.push(0.9 * all[i * 2] + k * all[(i + k) * 2 + 1] / 20, 0.9 * all[i * 2 + 1] + k * all[(i + k) * 2] / 20); }
      const cases = {
        'squares of a large series': [base, { large: true, symbolSize: 2, itemStyle: { opacity: 0.4 } }, all],
        'circles of a large series': [base, { large: true, symbolSize: 6, itemStyle: { opacity: 0.4 } }, all],
        'see-through markers': [base, { symbolSize: 5, itemStyle: { opacity: 0.2 } }, all],
        'markers with a border': [base, { symbolSize: 9, itemStyle: { borderColor: '#000', opacity: 0.8 } }, all],
        'light on light': [{ ...base, backgroundColor: '#000' }, { symbolSize: 4, blendMode: 'lighter', itemStyle: { color: '#f80', opacity: 0.05 } }, all],
        'a picture that gets wider': [base, { symbolSize: 5, itemStyle: { opacity: 0.2 } }, rising],
        streets: [base, { type: 'lines', coordinateSystem: 'cartesian2d', polyline: true, large: true, largeThreshold: 1, lineStyle: { color: '#04c', opacity: 0.3, width: 1 }, progressive: 1000, progressiveThreshold: 1 }, Float64Array.from(streets), 7],
        'colours by value': [{ ...base, visualMap: { show: false, dimension: 1, min: 0, max: 1 } }, { symbolSize: 5 }, all],
      };
      const result = {};
      for (const [name, [around, series, data, width = 2]] of Object.entries(cases)) {
        const rows = data.length / width, cut = k => Math.round(rows * k / portions) * width, [whole, stream] = [0, 1].map(() => bchart.init(box()));
        const option = part => ({ ...around, series: [{ type: 'scatter', dimensions: ['x', 'y'], ...series, data: part }] });
        whole.setOption(option(data));
        stream.setOption(option(data.slice(0, cut(1))));
        await frames();
        const crowd = () => { let found; stream.getZr().storage.traverse(el => { if (el.layers) found = el; }); return found; };
        let drawn = 0;
        for (let k = 1; k < portions; k++) {
          stream.appendData({ seriesIndex: 0, data: data.slice(cut(k), cut(k + 1)) });
          await frames();
          drawn += crowd().continuing ? 1 : 0;
        }
        const [a, b] = [whole, stream].map(chart => { const canvas = chart.getDom().querySelector('canvas'); return canvas.getContext('2d').getImageData(0, 0, canvas.width, canvas.height).data; });
        let worst = 0;
        for (let i = 0; i < a.length; i++) worst = Math.max(worst, Math.abs(a[i] - b[i]));
        const found = [whole, stream].map(chart => Array.from({ length: 40 }, (_, i) => chart.getZr().handler.findHover(70 + i * 12, 70 + i * 6).target?.ec?.dataIndex ?? null));
        result[name] = [worst, drawn, stream.getModel().getSeriesByIndex(0).getData().count() === rows, String(found[0]) === String(found[1]), found[0].some(i => i > rows / 2)];
        for (const chart of [whole, stream]) { chart.getDom().remove(); chart.dispose(); }
      }
      return [result, bchart.wasmBytesInUse()];
    });
    for (const [name, [worst, drawn, complete, sameHover, found]] of Object.entries(out[0])) {
      assert.ok(worst <= 10, `${name}: a colour differs by ${worst}`);
      assert.equal(drawn, name === 'colours by value' ? 0 : 5, `${name}: how often the picture went on`);
      assert.deepEqual([complete, sameHover, found], [true, true, true], `${name}: all rows, the same ones under the pointer`);
    }
    assert.equal(out[1], 0, 'memory of the core in use');
    clean();
  });

  test('an item stays highlighted while more come', async () => {
    await open();
    await page.evaluate(() => {
      const some = noise(5);
      window.more = n => Float64Array.from({ length: n * 2 }, some);
      window.chart = bchart.init(box());
      const data = more(5000);
      data.set([0.5, 0.5], 80);
      chart.setOption({ backgroundColor: '#fff', animation: false, tooltip: {}, xAxis: { min: 0, max: 1 }, yAxis: { min: 0, max: 1 }, series: [{ type: 'scatter', dimensions: ['x', 'y'], symbolSize: 12, itemStyle: { opacity: 0.3 }, emphasis: { itemStyle: { color: 'red', opacity: 1 } }, data }] });
      window.reds = () => { const { data: pixels } = chart.getDom().querySelector('canvas').getContext('2d').getImageData(0, 0, 600, 400); let n = 0; for (let i = 0; i < pixels.length; i += 4) if (pixels[i] > 240 && pixels[i + 1] < 10) n++; return n; };
      window.over = () => { let item; chart.getZr().storage.traverse(el => { if (el.hoverState === 2 && el.ec?.dataIndex != null && !el.layers) item = el.ec.dataIndex; }); return item; };
    });
    const [x, y] = await page.evaluate(() => chart.convertToPixel('grid', [0.5, 0.5]));
    await page.mouse.move(x, y - 40);
    await page.mouse.move(x, y);
    const seen = await page.evaluate(async () => {
      await wait(300);
      const item = over(), out = [[item != null, reds() > 60]];
      for (let i = 0; i < 3; i++) { chart.appendData({ seriesIndex: 0, data: more(2000) }); await wait(60); out.push([over() === item, reds() > 60]); }
      return out;
    });
    assert.deepEqual(seen, [[true, true], [true, true], [true, true], [true, true]]);
    await page.mouse.move(5, 5);
    assert.deepEqual(await page.evaluate(async () => {
      await wait(400);
      // Now it is part of the picture again.
      const canvas = chart.getDom().querySelector('canvas'), before = canvas.toDataURL();
      chart.getZr().storage.traverse(el => { if (el.layers) el.dirtyStyle(); });
      chart.getZr().flush();
      const a = await createImageBitmap(await (await fetch(before)).blob()), other = Object.assign(document.createElement('canvas'), { width: 600, height: 400 }).getContext('2d');
      other.drawImage(a, 0, 0);
      const p = other.getImageData(0, 0, 600, 400).data, q = canvas.getContext('2d').getImageData(0, 0, 600, 400).data;
      return [reds(), over() ?? null, p.some((v, i) => Math.abs(v - q[i]) > 8)];
    }), [0, null, false]);
    clean();
  });

  test('long parallel and graph series are drawn as one, and their items react all the same', async () => {
    await open();
    await page.evaluate(() => {
      const some = noise(5), options = {
        // One line runs above all others.
        parallel: { parallel: { left: 40, right: 40 }, parallelAxis: [0, 1, 2, 3].map(dim => ({ dim, min: 0, max: 100 })), series: [{ type: 'parallel', lineStyle: { width: 1, opacity: 0.3 }, emphasis: { lineStyle: { color: 'red', width: 3, opacity: 1 } }, data: Array.from({ length: 3000 }, (_, i) => Array.from({ length: 4 }, () => i === 40 ? 95 : some() * 80)) }] },
        // One node lies apart.
        graph: { series: [{ type: 'graph', layout: 'none', roam: true, symbolSize: 5, itemStyle: { color: '#357' }, emphasis: { label: { show: false }, itemStyle: { color: 'red' } }, lineStyle: { color: '#999', opacity: 0.4 }, left: 150, top: 50, width: 300, height: 300, label: { show: false },
          data: Array.from({ length: 2500 }, (_, i) => ({ name: `n${i}`, x: i === 40 ? 100 : some() * 80, y: i === 40 ? 100 : some() * 80, symbolSize: i === 40 ? 20 : 5 })), links: Array.from({ length: 3000 }, (_, i) => ({ source: i % 2500, target: Math.floor(some() * 2500) })) }] },
      };
      window.charts = {};
      window.seen = [];
      for (const [name, option] of Object.entries(options)) {
        const chart = charts[name] = bchart.init(box());
        chart.setOption({ backgroundColor: '#fff', animation: false, ...option });
        chart.on('mouseover', ({ dataType, dataIndex }) => seen.push([name, dataType ?? null, dataIndex]));
      }
      window.pixels = chart => { const canvas = chart.getDom().querySelector('canvas'); chart.getZr().flush(); return canvas.getContext('2d').getImageData(0, 0, canvas.width, canvas.height).data; };
      window.reds = chart => { const data = pixels(chart); let n = 0; for (let i = 0; i < data.length; i += 4) if (data[i] > 230 && data[i + 1] < 40 && data[i + 2] < 40) n++; return n; };
      window.elements = chart => { let n = 0; chart.getZr().storage.traverse(() => { n++; }); return n; };
      window.apart = (a, b) => a.reduce((worst, v, i) => Math.max(worst, Math.abs(v - b[i])), 0);
      window.before = Object.fromEntries(Object.entries(charts).map(([name, chart]) => [name, pixels(chart)]));
    });
    // The middle of the uppermost line, and the lonely node; the second chart is below the first one.
    const places = await page.evaluate(() => [[300, charts.parallel.getModel().getComponent('parallel').coordinateSystem.dataToPoint(95, 'dim1')[1]], charts.graph.convertToPixel({ seriesIndex: 0 }, [100, 100])].map(([x, y], i) => [x, y + i * 400]));
    for (const [i, name] of ['parallel', 'graph'].entries()) {
      assert.ok(await page.evaluate(name => elements(charts[name]), name) < 200, `${name}: not an element for each item`);
      await page.mouse.move(places[i][0] - 8, places[i][1] - 30);
      await page.mouse.move(...places[i]);
      const lit = await page.evaluate(async name => { await wait(350); return reds(charts[name]); }, name);
      assert.ok(lit > 150, `${name}: ${lit} red pixels`);
      await page.mouse.move(790, 890);
      assert.deepEqual(await page.evaluate(async name => { await wait(350); return [reds(charts[name]), apart(pixels(charts[name]), before[name]) <= 8]; }, name), [0, true], `${name}: as before when the mouse is gone`);
    }
    assert.deepEqual(await page.evaluate(() => seen), [['parallel', null, 40], ['graph', 'node', 40]]);

    // Wherever a graph is dragged or zoomed to, it looks as if it had been drawn there.
    assert.deepEqual(await page.evaluate(async () => {
      const { graph } = charts, out = [];
      for (const move of [{ dx: 37, dy: -21 }, { zoom: 1.7, originX: 200, originY: 150 }, { dx: -80, dy: 13 }, { zoom: 0.4, originX: 300, originY: 200 }]) {
        graph.dispatchAction({ type: 'graphRoam', seriesIndex: 0, ...move });
        await wait(60);
        const moved = pixels(graph), other = bchart.init(box());
        other.setOption(graph.getOption());
        out.push(apart(moved, pixels(other)) <= 24);
        other.getDom().remove();
        other.dispose();
      }
      return out;
    }), [true, true, true, true]);

    // Lines that a selection on an axis leaves out fade.
    const [all, few] = await page.evaluate(async () => {
      const { parallel } = charts, dark = () => { const data = pixels(parallel); let sum = 0; for (let i = 0; i < data.length; i += 4) sum += 255 - data[i]; return sum; }, out = [dark()];
      parallel.dispatchAction({ type: 'axisAreaSelect', parallelAxisIndex: 1, intervals: [[90, 100]] });
      await wait(60);
      out.push(dark());
      for (const chart of Object.values(charts)) { chart.dispose(); chart.getDom()?.remove(); }
      return out;
    });
    assert.ok(few < all * 0.6 && few > all * 0.01, `${all} before and ${few} after`);
    assert.equal(await page.evaluate(() => bchart.wasmBytesInUse()), 0);
    clean();
  });

  test('layers and views of extensions', async () => {
    await open();
    const out = await page.evaluate(async () => {
      const log = [], { ChartView, SeriesModel, registerLayout } = bchart;
      // Extensions are compiled for old browsers: a class is a function that calls the one it extends.
      const extendsOld = (Parent, statics, methods) => { function Sub(...args) { return Parent.apply(this, args) || this; } Object.setPrototypeOf(Sub, Parent); Sub.prototype = Object.assign(Object.create(Parent.prototype), { constructor: Sub }, methods); return Object.assign(Sub, statics); };
      class Layer {
        constructor(zlevel, color) {
          this.zlevel = zlevel; this.color = color; this.dom = Object.assign(document.createElement('canvas'), { width: 600, height: 400 }); this.virtual = false;
        }
        resize(width, height) { Object.assign(this.dom, { width, height }); log.push(`size ${width}x${height}`); }
        refresh() { const ctx = this.dom.getContext('2d'); ctx.fillStyle = this.color; ctx.fillRect(0, 0, 300, 400); }
        renderToCanvas(ctx) { ctx.drawImage(this.dom, 0, 0); }
        onclick(e) { log.push(`click ${e.offsetX}`); }
        trigger() {}
        dispose() { log.push('gone'); }
      }
      bchart.use(registers => registers.registerSeriesModel(extendsOld(SeriesModel, { type: 'series.dots', defaultOption: { coordinateSystem: null, progressive: 1000, progressiveThreshold: 1500 } }, { type: 'series.dots', getInitialData(option) { const data = new bchart.List(['x', 'y'], this); data.initData(option.data); return data; } })));
      registerLayout({ seriesType: 'dots', reset: () => ({ progress(params, data) { log.push(`layout ${params.start}-${params.end}`); const points = new Float32Array(params.count * 2); for (let i = params.start; i < params.end; i++) points.set([data.get('x', i), data.get('y', i)], (i - params.start) * 2); data.setLayout('points', points); } }) });
      bchart.use(registers => registers.registerChartView(extendsOld(ChartView, { type: 'dots' }, {
        type: 'dots',
        render(series) { log.push(`all ${series.getData().count()}`); },
        incrementalPrepareRender() { log.push('from the start'); },
        incrementalRender(params, series) { const points = series.getData().getLayout('points'); log.push(`${params.start}-${params.end} at ${points[0]}, ${points.length}`); },
      })));
      const div = box(), chart = window.chart = bchart.init(div), zr = chart.getZr(), rows = (from, n) => Float64Array.from({ length: n * 2 }, (_, k) => k % 2 ? 0 : from + k / 2);
      const wall = new Layer(-10, 'rgb(0,0,255)');
      zr.painter.insertLayer(-10, wall);
      chart.setOption(still({ backgroundColor: '#ff0', series: [{ type: 'dots', data: rows(0, 1200) }] }));
      const settle = () => wait(60);
      await settle();
      const result = { layers: Array.from(div.querySelectorAll('canvas')).findIndex(el => el === wall.dom), below: log.splice(0) };
      chart.appendData({ seriesIndex: 0, data: rows(1200, 1300) });
      await settle();
      result.longer = log.splice(0);
      chart.appendData({ seriesIndex: 0, data: rows(2500, 1100) });
      chart.appendData({ seriesIndex: 0, data: rows(3600, 10) });
      await settle();
      result.added = log.splice(0);
      result.count = chart.getModel().getSeriesByIndex(0).getData().count();
      const picture = await createImageBitmap(await (await fetch(chart.getDataURL())).blob()), ctx = Object.assign(document.createElement('canvas'), { width: 600, height: 400 }).getContext('2d');
      ctx.drawImage(picture, 0, 0);
      result.colors = [100, 500].map(x => Array.from(ctx.getImageData(x, 200, 1, 1).data.slice(0, 3)).join());
      return result;
    });
    assert.deepEqual(out, {
      layers: 0, below: ['layout 0-1200', 'all 1200'], longer: ['layout 0-2500', 'from the start', '0-1000 at 0, 2000', '1000-2000 at 1000, 2000', '2000-2500 at 2000, 1000'],
      added: ['layout 2500-3610', '2500-3500 at 2500, 2000', '3500-3610 at 3500, 220'], count: 3610, colors: ['0,0,255', '255,255,0'],
    });
    await page.mouse.click(40, 50);
    assert.deepEqual(await page.evaluate(() => { const animation = chart.getZr().animation, seen = []; animation.on('frame', delta => { if (seen.length < 3) seen.push(typeof delta); }); chart.getZr().setSleepAfterStill(0); return wait(200).then(() => { chart.dispose(); return seen; }); }), ['number', 'number', 'number']);
    clean();
  });
});
