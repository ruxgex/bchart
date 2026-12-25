// Shared by the tests: charts without a screen, in both libraries.
import * as echarts from 'echarts';
import * as bchart from '../dist/bchart.mjs';

export { bchart, echarts };
export const both = [['echarts', echarts], ['bchart', bchart]];

export function make(lib, option, { width = 400, height = 300, theme, ...more } = {}) {
  const chart = lib.init(null, theme, { renderer: 'svg', ssr: true, width, height, ...more });
  if (option) chart.setOption(option);
  return chart;
}

/** Plain data without functions and with rounded numbers, to compare. */
export function plain(value) {
  if (typeof value === 'number') return Number.isFinite(value) ? Math.round(value * 1e6) / 1e6 : String(value);
  if (value == null || typeof value !== 'object') return typeof value === 'function' ? 'function' : value;
  if (Array.isArray(value) || ArrayBuffer.isView(value)) return Array.from(value, plain);
  return Object.fromEntries(Object.keys(value).sort().filter(key => value[key] !== undefined).map(key => [key, plain(value[key])]));
}

/** Runs the same in both libraries and returns what each gives. */
export function compareRuns(run, options) {
  return both.map(([, lib]) => {
    const chart = make(lib, null, options);
    try { return plain(run(chart, lib)); } finally { chart.dispose(); }
  });
}
