// Runs the official ECharts examples, and our own cases from compat/cases, in ECharts and in Bchart and compares
// the pictures.
//   node compat/run.mjs [name…] [--dark] [--svg] [--ssr] [--gl] [--ratio=2] [--jobs=6] [--all] [--then=change,…] [--skip=name,…]
// `--then` changes the chart afterwards (see changes.mjs) and compares what comes out. With `--ssr` Bchart writes a text
// as it would on a server, whose animations are then played to their end, and ECharts draws SVG as usual.
// `--gl` takes the 3D examples, drawn by echarts-gl; `--gl=software` where there is no graphics card.
// Names are matched as substrings, `=name` matches exactly. Pictures go to compat/out, a summary to compat/out/report.json.
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { createHash } from 'node:crypto';
import { PNG } from 'pngjs';
import { changes } from './changes.mjs';
import { compare, exampleFiles, examplesDir, HEIGHT, join3, launch, loadCode, parseArguments, root, serve, WIDTH } from './lib.mjs';

const { flags, names: wanted } = parseArguments(), examples = examplesDir();
if (flags.ssr) flags.svg = true;
const chosen = Array.from(exampleFiles(examples, flags.gl), ([name, path]) => ({ name, path }))
  .filter(({ name }) => (!wanted.length || wanted.some(w => w.startsWith('=') ? name === w.slice(1) : name.includes(w))) && !flags.skip?.split(',').includes(name));

const steps = flags.then ? flags.then.split(',').map(name => { if (!changes[name]) throw new Error(`No change is called ${name}`); return String(changes[name]); }) : [];
const ratio = +flags.ratio || 1, variant = (flags.dark ? '-dark' : '') + (flags.svg ? '-svg' : '') + (flags.gl ? '-gl' : '') + (ratio !== 1 ? `-${ratio}x` : '') + (steps.length ? `-then-${flags.then.replace(/,/g, '-')}` : '');
const out = join(root, 'compat/out', flags.ssr ? 'ssr' : variant.slice(1)), cache = join(root, 'compat/cache/echarts' + variant);
mkdirSync(out, { recursive: true });
mkdirSync(cache, { recursive: true });

const page$ = readFileSync(join(root, 'compat/page.js'), 'utf8');
const server = await serve(examples);
const browser = await launch(ratio, flags.gl);
const options = { theme: flags.dark ? 'dark' : null, renderer: flags.svg ? 'svg' : 'canvas' };

async function shoot(tab, lib, code) {
  await tab.goto(`${server.origin}/page?lib=${lib}${flags.dark ? '&dark' : ''}${flags.gl ? '&gl' : ''}`);
  const started = Date.now(), asText = flags.ssr && lib === 'bchart';
  if (asText) {
    await tab.evaluate((width, height) => {
      const { init } = window.echarts;
      window.echarts = { ...window.echarts, init: (_dom, theme, opts) => init(null, theme, { ...opts, ssr: true, width, height }) };
    }, WIDTH, HEIGHT);
  }
  const errors = await Promise.race([
    tab.evaluate(input => window.runExample(input), { code, ...options, animation: asText, ...flags.gl && { rest: 2500, timers: 0 } }),
    new Promise(resolve => setTimeout(() => resolve(['timed out']), flags.gl ? 90000 : 40000).unref()),
  ]);
  if (asText) {
    errors.push(...await tab.evaluate(async () => {
      try {
        document.getElementById('main').innerHTML = window.chart.renderToSVGString();
        for (const animation of document.getAnimations()) if (animation.effect.getTiming().iterations === Infinity) { animation.pause(); animation.currentTime = 0; } else animation.finish();
        await new Promise(done => { requestAnimationFrame(() => setTimeout(done)); });
        return [];
      } catch (error) { return [String(error?.stack || error)]; }
    }));
  }
  for (const step of steps) errors.push(...await tab.evaluate(source => window.change(source), step));
  const picture = Buffer.from(await tab.screenshot({ clip: { x: 0, y: 0, width: WIDTH, height: HEIGHT }, type: 'png', captureBeyondViewport: false }));
  return { errors, picture, ms: Date.now() - started };
}

async function check(tab, { name, path }) {
  const code = loadCode(path);
  const key = createHash('sha1').update(code).update(page$).update(steps.join()).digest('hex').slice(0, 12);
  const saved = join(cache, `${name}-${key}.png`), notes = saved.replace(/png$/, 'json');
  let expected, theirErrors = [];
  if (existsSync(saved)) {
    expected = readFileSync(saved);
    if (existsSync(notes)) theirErrors = JSON.parse(readFileSync(notes, 'utf8'));
  } else {
    const theirs = await shoot(tab, 'echarts', code);
    expected = theirs.picture;
    theirErrors = theirs.errors;
    writeFileSync(saved, expected);
    if (theirErrors.length) writeFileSync(notes, JSON.stringify(theirErrors));
  }
  const ours = await shoot(tab, 'bchart', code);
  const a = PNG.sync.read(expected), b = PNG.sync.read(ours.picture);
  const { score, diff } = compare(a, b);
  writeFileSync(join(out, `${name}.png`), PNG.sync.write(join3([a, b, diff])));
  // What ECharts throws as well is not ours.
  const line = error => error.split('\n')[0].replace(/\d+/g, '#'), known = new Set(theirErrors.map(line));
  return { name, score: +score.toFixed(4), errors: ours.errors.filter(error => !known.has(line(error))), theirErrors, ms: ours.ms };
}

const queue = chosen.slice(), results = [];
await Promise.all(Array.from({ length: Math.min(+flags.jobs || 6, queue.length) }, async () => {
  const context = await browser.createBrowserContext();
  let tab;
  const open = async () => { tab = await context.newPage(); await tab.setViewport({ width: WIDTH, height: HEIGHT, deviceScaleFactor: ratio }); };
  await open();
  while (queue.length) {
    const file = queue.shift();
    let result;
    try { result = await check(tab, file); }
    catch (error) { result = { name: file.name, score: 0, errors: [String(error)], theirErrors: [] }; await tab.close().catch(() => {}); await open(); }
    results.push(result);
    if (flags.gl) console.error(result.score, result.name, result.errors[0]?.slice(0, 200) || '');
  }
  await context.close();
}));
await browser.close();
server.close();

results.sort((a, b) => a.score - b.score || (a.name < b.name ? -1 : 1));
if (!wanted.length) writeFileSync(join(out, 'report.json'), JSON.stringify(results, null, 1));
const failed = results.filter(r => r.errors.length);
for (const r of flags.all || wanted.length ? results : results.slice(0, 40)) console.log(`${(r.score * 100).toFixed(1).padStart(5)}  ${r.name}${r.errors.length ? '  ! ' + r.errors[0].split('\n').slice(0, wanted.length ? 6 : 2).join(' ').slice(0, wanted.length ? 700 : 170) : ''}`);
const over = limit => results.filter(r => r.score >= limit).length;
console.log(`${results.length} examples, ${failed.length} with errors; ${over(0.99)} at 99 % or more, ${over(0.95)} at 95 %, ${over(0.9)} at 90 %; mean ${(results.reduce((s, r) => s + r.score, 0) / results.length * 100).toFixed(1)} %`);
