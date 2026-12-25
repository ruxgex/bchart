// What people get who install the package: every path in `exports`, the types, themes and locales.
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { dirname, join } from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..'), require = createRequire(import.meta.url);
const { exports: paths, name, version } = JSON.parse(readFileSync(join(root, 'package.json'), 'utf8'));

test('every path leads to files, both for import and for require', async () => {
  const main = await import(name), mainForRequire = require(name);
  for (const [path, target] of Object.entries(paths)) {
    if (path.includes('*') || path === './package.json') continue;
    for (const { types, default: code } of [target.import, target.require]) assert.ok(existsSync(join(root, types)) && existsSync(join(root, code)), path);
    const module = await import(name + path.slice(1)), common = require(name + path.slice(1));
    assert.ok(Object.keys(module).length || module.default !== undefined, path);
    assert.ok(Object.keys(common).length || typeof common === 'function', path);
    if (/^\.\/(core|index|lib\/echarts|dist\/echarts)/.test(path)) {
      assert.equal(module.init, main.init, path);
      assert.equal(common.init, mainForRequire.init, path);
    }
  }
  assert.equal(main.bchartVersion, version);
});

test('themes and locales as in ECharts', async () => {
  const echarts = join(root, 'node_modules/echarts');
  for (const folder of ['theme', 'i18n']) {
    for (const file of readdirSync(join(echarts, folder)).filter(name => name.endsWith('.js'))) {
      for (const path of [`${name}/${folder}/${file}`, `${name}/${folder}/${file.slice(0, -3)}`]) {
        await import(path);
        require(path);
      }
    }
  }
  for (const bchart of [await import(name), require(name)]) {
    const colors = theme => { const chart = bchart.init(null, theme, { ssr: true, renderer: 'svg', width: 100, height: 100, locale: 'DE' }); chart.setOption({ series: [] }); const { color } = chart.getOption(); chart.dispose(); return color; };
    assert.deepEqual(colors('macarons').slice(0, 2), ['#2ec7c9', '#b6a2de']);
    assert.notDeepEqual(colors('shine'), colors(null));
    const chart = bchart.init(null, null, { ssr: true, renderer: 'svg', width: 300, height: 100, locale: 'DE' });
    chart.setOption({ xAxis: { type: 'time', min: '2026-05-01', max: '2026-12-31', axisLabel: { formatter: '{MMMM}' } }, yAxis: {}, series: [{ type: 'line', data: [['2026-05-03', 1], ['2026-12-03', 1]] }] });
    assert.match(chart.renderToSVGString(), /Oktober/);
    chart.dispose();
  }
  const texts = await import(`${name}/i18n/langDE-obj`);
  assert.equal(texts.default.time.month[0], 'Januar');
  assert.equal(require(`${name}/i18n/langDE-obj.js`).time, texts.time === undefined ? undefined : require(`${name}/i18n/langDE-obj`).time);
});

test('the types accept what is written for ECharts', () => {
  const tsc = join(root, 'node_modules/typescript/bin/tsc'), files = [join(root, 'test/types/usage.ts'), join(root, 'test/types/usage.cts')];
  for (const options of [['--module', 'nodenext', '--moduleResolution', 'nodenext'], ['--module', 'esnext', '--moduleResolution', 'bundler']]) {
    const args = [tsc, '--ignoreConfig', '--noEmit', '--strict', '--skipLibCheck', '--target', 'es2022', '--lib', 'es2022,dom', '--types', '', ...options, ...(options[1] === 'esnext' ? files.slice(0, 1) : files)];
    try { execFileSync(process.execPath, args, { cwd: root, encoding: 'utf8' }); } catch (error) { assert.fail(error.stdout || error.message); }
  }
});

test('the data tools', async () => {
  const { prepareBoxplotData } = await import(`${name}/extension/dataTool`), theirs = (await import('echarts/extension/dataTool/prepareBoxplotData.js')).default;
  const rows = [[3, 1, 2, 9, 40], [5, 5, 5], [7, 1, 8, 2, 9, 3, -50]];
  for (const options of [undefined, { boundIQR: 0 }, { boundIQR: 3 }, { layout: 'vertical' }]) assert.deepEqual(prepareBoxplotData(rows, options), theirs(rows, options));
});
