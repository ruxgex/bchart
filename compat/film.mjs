// Compares animations: runs an example in ECharts and Bchart with a clock that only moves on demand
// and takes pictures at the same moments.
//   node compat/film.mjs <example…> [--at=0,100,300,600,1000] [--do='click 170 300'] [--eval='js'] [--after=3000] [--svg]
// Without steps the film shows the first rendering, otherwise it starts with the last one; the first is made `after` ms
// after the start. Steps: click x y, move x y, timer (runs what the example has scheduled next), advance ms.
// Without names it plays the list in films.mjs (those with a certain name: --films=<part of the name>), with `--all` the first rendering of every example. Pictures go to compat/out/film.
import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { PNG } from 'pngjs';
import { compare, exampleFiles, examplesDir, HEIGHT, launch, loadCode, parseArguments, root, serve, WIDTH, stopClock } from './lib.mjs';

const { flags, names: wanted } = parseArguments(), examples = examplesDir(), files = exampleFiles(examples), out = join(root, 'compat/out/film');
mkdirSync(out, { recursive: true });

const half = image => {
  const out = new PNG({ width: image.width >> 1, height: image.height >> 1 });
  for (let y = 0; y < out.height; y++) {
    for (let x = 0; x < out.width; x++) {
      for (let c = 0; c < 4; c++) {
        const at = (y * 2 * image.width + x * 2) * 4 + c;
        out.data[(y * out.width + x) * 4 + c] = (image.data[at] + image.data[at + 4] + image.data[at + image.width * 4] + image.data[at + image.width * 4 + 4]) >> 2;
      }
    }
  }
  return out;
};
function sheet(rows) {
  const gap = 4, [{ width, height }] = rows[0], all = new PNG({ width: rows[0].length * (width + gap) - gap, height: rows.length * (height + gap) - gap });
  all.data.fill(128);
  for (let i = 3; i < all.data.length; i += 4) all.data[i] = 255;
  rows.forEach((row, y) => row.forEach((image, x) => PNG.bitblt(image, all, 0, 0, width, height, x * (width + gap), y * (height + gap))));
  return all;
}

async function shoot(tab, lib, film, code) {
  await tab.goto(`${server.origin}/page?lib=${lib}`);
  const errors = await tab.evaluate(input => window.runExample(input), { code, theme: null, renderer: flags.svg ? 'svg' : 'canvas', animation: true, timers: film.timers || 0 });
  if (film.steps?.length) {
    await tab.evaluate(ms => window.advance(ms), film.after ?? 3000);
    for (const [kind, ...args] of film.steps) {
      if (kind === 'click') { await tab.mouse.move(args[0], args[1]); await tab.mouse.click(args[0], args[1]); }
      else if (kind === 'move') { await tab.mouse.move(args[0] - 5, args[1] - 5); await tab.mouse.move(args[0], args[1]); }
      else if (kind === 'eval') await tab.evaluate(source => { (0, eval)(source); }, args[0]);
      else if (kind === 'timer') await tab.evaluate(() => { window.nextTimer(); });
      else if (kind === 'advance') await tab.evaluate(ms => window.advance(ms), args[0]);
    }
  }
  const pictures = [];
  let time = 0;
  for (const at of film.at) {
    await tab.evaluate(ms => { if (ms) window.advance(ms); return new Promise(done => window.realTime.frame(() => window.realTime.frame(done))); }, at - time);
    time = at;
    pictures.push(PNG.sync.read(Buffer.from(await tab.screenshot({ clip: { x: 0, y: 0, width: WIDTH, height: HEIGHT }, type: 'png', captureBeyondViewport: false }))));
  }
  return { pictures, errors: errors.concat(await tab.evaluate(() => window.__errors)) };
}

const times = flags.at ? String(flags.at).split(',').map(Number) : null;
let films;
if (wanted.length || flags.all) {
  const steps = [];
  if (flags.do) for (const step of String(flags.do).split(';')) { const [kind, ...args] = step.trim().split(/\s+/); steps.push([kind, ...args.map(Number)]); }
  if (flags.eval) steps.push(['eval', flags.eval]);
  films = (flags.all ? Array.from(files.keys()) : wanted).map(name => ({ name, example: name, steps, after: flags.after === undefined ? undefined : +flags.after, timers: +flags.timers || 0 }));
} else ({ films } = await import('./films.mjs'));
if (flags.films) films = (await import('./films.mjs')).films.filter(film => film.name.includes(flags.films));

const server = await serve(examples), browser = await launch(), queue = films.slice(), results = [];
await Promise.all(Array.from({ length: Math.min(+flags.jobs || 6, queue.length) }, async () => {
  const context = await browser.createBrowserContext(), tab = await context.newPage();
  await tab.setViewport({ width: WIDTH, height: HEIGHT, deviceScaleFactor: 1 });
  await tab.evaluateOnNewDocument(stopClock);
  while (queue.length) {
    const film = { ...queue.shift() };
    film.at = times || film.at || [0, 100, 300, 600, 1000];
    try {
      const code = loadCode(files.get(film.example)), theirs = await shoot(tab, 'echarts', film, code), ours = await shoot(tab, 'bchart', film, code);
      const compared = theirs.pictures.map((picture, i) => compare(picture, ours.pictures[i]));
      writeFileSync(join(out, `${film.name}.png`), PNG.sync.write(sheet([theirs.pictures, ours.pictures, compared.map(c => c.diff)].map(row => row.map(half)))));
      results.push({ name: film.name, at: film.at, scores: compared.map(c => c.score), errors: ours.errors.filter(error => !theirs.errors.some(other => other.split('\n')[0] === error.split('\n')[0])) });
    } catch (error) { results.push({ name: film.name, at: film.at, scores: [0], errors: [String(error?.stack || error)] }); }
  }
  await context.close();
}));
await browser.close();
server.close();
const worst = result => Math.min(...result.scores);
results.sort((a, b) => worst(a) - worst(b));
for (const { name, at, scores, errors } of results) {
  console.log(`${(worst({ scores }) * 100).toFixed(1).padStart(5)}  ${name.padEnd(30)} ${scores.map((score, i) => `${at[i]}ms ${(score * 100).toFixed(1)}`).join('  ')}${errors.length ? '  ! ' + errors[0].slice(0, 400) : ''}`);
}
