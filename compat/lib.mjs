// The parts the compatibility checks share: a file server, the browser, and image comparison.
import { createServer } from 'node:http';
import { existsSync, readFileSync, readdirSync } from 'node:fs';
import { homedir } from 'node:os';
import { dirname, extname, join, normalize } from 'node:path';
import { fileURLToPath } from 'node:url';
import * as esbuild from 'esbuild';
import pixelmatch from 'pixelmatch';
import { PNG } from 'pngjs';
import puppeteer from 'puppeteer-core';

export const root = join(dirname(fileURLToPath(import.meta.url)), '..');
export const WIDTH = 700, HEIGHT = 525;

const TYPES = {
  '.js': 'text/javascript', '.mjs': 'text/javascript', '.json': 'application/json', '.svg': 'image/svg+xml', '.png': 'image/png',
  '.jpg': 'image/jpeg', '.html': 'text/html', '.css': 'text/css',
};

/** The checkout of apache/echarts-examples the checks read. */
export function examplesDir() {
  const places = [process.env.ECHARTS_EXAMPLES, join(root, 'compat/cache/echarts-examples')];
  const found = places.find(place => place && existsSync(join(place, 'public/examples/ts')));
  if (!found) {
    console.error('The official examples are needed:\n'
      + '  git clone --depth 1 https://github.com/apache/echarts-examples compat/cache/echarts-examples\n'
      + 'or point ECHARTS_EXAMPLES at a checkout.');
    process.exit(1);
  }
  return found;
}

/** Need a map service of another company, so there is nothing to compare. */
const SKIPPED = new Set(['heatmap-bmap', 'lines-bmap', 'lines-bmap-bus', 'lines-bmap-effect', 'effectScatter-bmap', 'map-polygon', 'map-bin']);
/** The official examples and our own cases from compat/cases, by name; `gl` for those of echarts-gl. */
export function exampleFiles(examples, gl) {
  const folders = gl ? [join(examples, 'public/examples/ts/gl')] : [join(examples, 'public/examples/ts'), join(root, 'compat/cases')];
  const files = folders.flatMap(folder => readdirSync(folder)
    .filter(file => /\.(ts|js)$/.test(file) && !file.endsWith('.d.ts')).map(file => [file.replace(/\.\w+$/, ''), join(folder, file)]));
  return new Map(files.filter(([name, path]) => !SKIPPED.has(name) && !(gl && /mapbox|maptalks/.test(readFileSync(path, 'utf8')))));
}
/** The code of an example as plain JavaScript. */
export function loadCode(path) {
  const { code } = esbuild.transformSync(readFileSync(path, 'utf8'), { loader: path.endsWith('.ts') ? 'ts' : 'js', target: 'es2021' });
  return code.replace(/^export\s*\{\s*\};?$/gm, '').replace(/^import .*$/gm, '');
}
/** Command line arguments: names, and `--key=value` flags. */
export function parseArguments() {
  const given = process.argv.slice(2), flags = {};
  for (const flag of given.filter(argument => argument.startsWith('--'))) {
    const at = flag.indexOf('=');
    if (at < 0) flags[flag.slice(2)] = true; else flags[flag.slice(2, at)] = flag.slice(at + 1);
  }
  return { flags, names: given.filter(argument => !argument.startsWith('--')) };
}

/** World and China outlines, as the ECharts site has them. Optional: `npm pack echarts@4.9.0`, then copy map/js/*.js here. */
const maps = join(root, 'compat/cache/maps');
const mapScripts = () => ['world', 'china'].filter(name => existsSync(join(maps, `${name}.js`))).map(name => `<script src="/maps/${name}.js"></script>`).join('');

const SEEDED_MATH = `(function () {
  var own = {}, seed = 7;
  Object.getOwnPropertyNames(Math).forEach(function (key) { own[key] = Math[key]; });
  own.random = function () { seed = (seed * 16807) % 2147483647; return seed / 2147483647; };
  return own;
})()`;

const page = (lib, dark, gl) => `<!doctype html><html lang="en"><meta charset="utf-8"><style>
html,body{margin:0;background:${dark ? '#100c2a' : '#fff'};font-family:sans-serif;overscroll-behavior:none}#main{width:${WIDTH}px;height:${HEIGHT}px}
</style><body><div id="main"></div>
<script src="/npm/jquery/dist/jquery.js"></script><script>jQuery.ajaxSetup({ cache: true });</script>
<script src="/lib/${lib}.js"></script>
${mapScripts()}
${gl ? '<script src="/npm/echarts-gl/dist/echarts-gl.js"></script>' : ''}
<script src="/npm/echarts-stat/dist/ecStat.js"></script><script src="/npm/echarts-simple-transform/dist/ecSimpleTransform.js"></script>
<script src="/compat/page.js"></script>`;

export async function serve(assets) {
  // Read once, so building meanwhile does not disturb a run.
  const kept = new Map([['/lib/echarts.js', 'node_modules/echarts/dist/echarts.js'], ['/lib/bchart.js', 'dist/bchart.js'], ['/compat/page.js', 'compat/page.js']]
    .map(([path, file]) => [path, readFileSync(join(root, file))]));
  const inside = (base, path) => { const full = normalize(join(base, path)); return full.startsWith(normalize(base)) ? full : null; };
  const server = createServer(async (request, response) => {
    const url = new URL(request.url, 'http://localhost');
    const path = decodeURIComponent(url.pathname);
    let file = null;
    if (path === '/page') {
      response.writeHead(200, { 'content-type': 'text/html' });
      response.end(page(url.searchParams.get('lib'), url.searchParams.has('dark'), url.searchParams.has('gl')));
      return;
    }
    if (kept.has(path)) {
      response.writeHead(200, { 'content-type': 'text/javascript' });
      response.end(kept.get(path));
      return;
    }
    // CDN paths name a version (`d3-geo@2.0.1/…`); the installed package has that version.
    if (path.startsWith('/npm/')) file = inside(join(root, 'node_modules'), path.slice(5).replace(/^([^/]+)@[^/]+/, '$1'));
    else if (path.startsWith('/assets/')) file = inside(join(assets, 'public'), path.slice(8));
    else if (path.startsWith('/maps/')) file = inside(maps, path.slice(6));
    if (!file || !existsSync(file)) { response.writeHead(404); response.end(); return; }
    // One example loads this together with d3-array, which has to be there first.
    const late = path.endsWith('/d3-geo.js');
    if (late) await new Promise(resolve => setTimeout(resolve, 100));
    response.writeHead(200, { 'content-type': TYPES[extname(file)] || 'application/octet-stream', 'cache-control': late ? 'no-store' : 'max-age=600' });
    const body = readFileSync(file);
    // Its clustering starts from random centres; both libraries must see the same ones.
    response.end(path.endsWith('/ecStat.js') ? `(function (Math) {${body}\n}).call(window, ${SEEDED_MATH});` : body);
  });
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  return { origin: `http://127.0.0.1:${server.address().port}`, close: () => server.close() };
}

export function findChrome() {
  const places = [process.env.CHROME, '/usr/bin/google-chrome', '/usr/bin/google-chrome-stable', '/usr/bin/chromium', '/usr/bin/chromium-browser',
    '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome', join(homedir(), '.local/bin/chrome')];
  const found = places.find(place => place && existsSync(place));
  if (!found) throw new Error('Chrome not found; set CHROME to its path');
  return found;
}
export const launch = (ratio = 1, gl = false) => puppeteer.launch({
  executablePath: findChrome(), headless: true,
  args: [`--force-device-scale-factor=${ratio}`, '--hide-scrollbars', '--disable-lcd-text', '--font-render-hinting=none', '--disable-background-networking',
    // `--gl=software` where there is no graphics card.
    ...!gl ? [] : gl === 'software' ? ['--use-angle=swiftshader', '--enable-unsafe-swiftshader'] : ['--use-angle=gl-egl', '--ignore-gpu-blocklist']],
});

/** Share of the drawn pixels that differ, and a picture of where. */
export function compare(a, b) {
  const { width, height } = a, diff = new PNG({ width, height });
  if (b.width !== width || b.height !== height) return { score: 0, diff };
  const different = pixelmatch(a.data, b.data, diff.data, width, height, { threshold: 0.15, alpha: 0.2 });
  const x = new Uint32Array(a.data.buffer, a.data.byteOffset, width * height), y = new Uint32Array(b.data.buffer, b.data.byteOffset, width * height);
  const backdrop = x[0];
  let drawn = 0;
  for (let i = 0; i < x.length; i++) if (x[i] !== backdrop || y[i] !== backdrop) drawn++;
  return { score: drawn ? Math.max(0, 1 - different / drawn) : 1, diff };
}

/** Pictures side by side. */
export function join3(images) {
  const gap = 6, width = images.reduce((sum, image) => sum + image.width + gap, -gap), height = Math.max(...images.map(image => image.height));
  const out = new PNG({ width, height });
  out.data.fill(128);
  for (let i = 3; i < out.data.length; i += 4) out.data[i] = 255;
  let x = 0;
  for (const image of images) { PNG.bitblt(image, out, 0, 0, image.width, image.height, x, 0); x += image.width + gap; }
  return out;
}

/** Runs in the page before anything else: time only passes when `advance` is called. */
export function stopClock(withTimers) {
  const RealDate = Date, frame = window.requestAnimationFrame.bind(window), now = performance.now.bind(performance);
  window.realTime = { frame, now };
  let time = 1.7e12, next = 1, waiting = new Map();
  const timers = new Map();
  window.Date = class extends RealDate {
    constructor(...args) { if (args.length) super(...args); else super(time); }
    static now() { return time; }
  };
  performance.now = () => time - 1.7e12;
  window.requestAnimationFrame = callback => { waiting.set(next, callback); return next++; };
  window.cancelAnimationFrame = id => { waiting.delete(id); };
  if (withTimers) {
    const add = (callback, delay, args, every) => { timers.set(next, { callback, args, every, at: time + (+delay || 0) }); return next++; };
    window.setTimeout = (callback, delay, ...args) => add(callback, delay, args);
    window.setInterval = (callback, delay, ...args) => add(callback, delay, args, Math.max(+delay || 0, 1));
    window.clearTimeout = window.clearInterval = id => { timers.delete(id); };
    window.forgetTimers = () => { timers.clear(); waiting.clear(); };
  }
  window.advance = (ms, step = 10) => {
    const end = time + ms;
    do {
      time = Math.min(time + step, end);
      for (const [id, timer] of Array.from(timers).sort((a, b) => a[1].at - b[1].at)) {
        if (timer.at > time || !timers.has(id)) continue;
        if (timer.every) timer.at += timer.every; else timers.delete(id);
        timer.callback(...timer.args);
      }
      const due = waiting;
      waiting = new Map();
      for (const callback of due.values()) callback(performance.now());
    } while (time < end);
  };
}
