// Everything ECharts exports is there, of the same kind.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import * as echarts from 'echarts';
import * as core from 'echarts/core';
import * as charts from 'echarts/charts';
import * as components from 'echarts/components';
import * as features from 'echarts/features';
import * as renderers from 'echarts/renderers';
import * as client from 'echarts/ssr/client/index';
import * as bchart from '../dist/bchart.mjs';
import * as modules from '../dist/modules.mjs';
import * as ourClient from '../dist/ssr-client.mjs';

/** Names of `theirs` that `ours` lacks or that are something else. */
const differing = (theirs, ours, skip = []) => Object.keys(theirs).filter(name => !skip.includes(name) && name !== 'default' && typeof ours[name] !== typeof theirs[name]);

test('all exports of echarts and echarts/core', () => {
  assert.deepEqual(differing(echarts, bchart), []);
  assert.deepEqual(differing(core, bchart), []);
});

for (const name of ['util', 'number', 'time', 'format', 'graphic', 'zrender', 'helper', 'matrix', 'vector', 'zrUtil', 'color', 'env', 'PRIORITY']) {
  if (echarts[name]) test(`everything in echarts.${name}`, () => { assert.deepEqual(differing(echarts[name], bchart[name]), []); });
}

test('installers for tree shaking, accepted by use()', () => {
  for (const group of [charts, components, features, renderers]) assert.deepEqual(differing(group, modules), []);
  bchart.use([modules.BarChart, modules.GridComponent, modules.CanvasRenderer]);
  bchart.use(modules.LineChart);
});

test('the client of server-rendered charts', () => { assert.deepEqual(differing(client, ourClient), []); });

test('an instance has the same methods and event functions', () => {
  const make = lib => { const chart = lib.init(null, null, { renderer: 'svg', ssr: true, width: 100, height: 100 }); chart.setOption({}); return chart; };
  const names = chart => { const found = new Set(); for (let at = chart; at && at !== Object.prototype; at = Object.getPrototypeOf(at)) for (const name of Object.getOwnPropertyNames(at)) if (typeof chart[name] === 'function' && !/^(_|constructor)/.test(name)) found.add(name); return found; };
  const theirs = make(echarts), ours = make(bchart), wanted = names(theirs), has = names(ours);
  theirs.dispose();
  ours.dispose();
  assert.deepEqual([...wanted].filter(name => !has.has(name)), []);
});

test('the version code written for ECharts checks', () => {
  assert.equal(bchart.version, echarts.version);
  assert.match(bchart.bchartVersion, /^\d+\.\d+\.\d+/);
});
