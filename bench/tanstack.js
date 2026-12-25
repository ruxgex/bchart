// TanStack Charts behind the few calls run.mjs makes, so that it gets the data of cases.js. Its API has no options like
// ECharts', so only the cases that have a plain counterpart are here: lines, bars, scatters and heatmaps. It draws on its
// Canvas renderer (the default is SVG), without animation, and gets every row: nothing is binned or sampled beforehand.
import { barY, cell, defineChart, dot, lineY } from '@tanstack/charts';
import { mountCanvasChart } from '@tanstack/charts/canvas';
import { scaleBand } from '@tanstack/charts/scales/band';
import { scaleLinear } from '@tanstack/charts/scales/linear';

const linear = { scale: scaleLinear, nice: true, grid: true };
// ECharts and Bchart label only as many categories as fit.
const band = domain => ({ scale: () => scaleBand().padding(0.2), axis: { ticks: { values: domain.filter((_, i) => i % Math.ceil(domain.length / 10) === 0) } } });

/** Turns an option of cases.js into a chart definition. The rows are made here, outside the measured time. */
function prepare({ xAxis, series }) {
  const [{ type, data, symbolSize }] = series, categories = xAxis.data;
  if (type === 'line') {
    const rows = series.map(one => {
      if (!categories) return Array.from({ length: one.data.length / 2 }, (_, i) => ({ x: one.data[i * 2], y: one.data[i * 2 + 1] }));
      return one.data.map((y, x) => ({ x, y }));
    });
    return () => defineChart({ marks: rows.map((r, i) => lineY(r, { id: 's' + i, x: 'x', y: 'y' })), scales: { x: linear, y: linear } });
  }
  if (type === 'bar') {
    const rows = data.map((y, i) => ({ x: categories[i], y }));
    // y1 and y2 instead of y: barY then does not stack, which takes quadratic time (40 s instead of 1 for 10,000 bars).
    return () => defineChart({ marks: [barY(rows, { x: 'x', y1: 0, y2: 'y' })], scales: { x: band(categories), y: linear } });
  }
  if (type === 'scatter') {
    const rows = ArrayBuffer.isView(data) ? Array.from({ length: data.length / 2 }, (_, i) => ({ x: data[i * 2], y: data[i * 2 + 1] })) : data.map(([x, y]) => ({ x, y }));
    const opacity = series[0].itemStyle?.opacity ?? 0.8;
    return () => defineChart({ marks: [dot(rows, { x: 'x', y: 'y', r: (symbolSize || 10) / 2, fillOpacity: opacity })], scales: { x: linear, y: linear } });
  }
  const rows = data.map(([x, y, value]) => ({ x: 'c' + x, y: 'c' + y, value }));
  return () => defineChart({ marks: [cell(rows, { x: 'x', y: 'y', color: row => Math.floor(row.value * 10) })], scales: { x: band(categories), y: band([...new Set(rows.map(row => row.y))]) } });
}

window.SUPPORTED = ['bar 1k', 'bar 10k', 'bar 100k', 'line 1k', 'line 100k', 'line 1M', '20 lines of 10k', 'scatter 1k', 'scatter 10k', 'scatter 100k', 'scatter 1M', 'heatmap 100 × 100', 'heatmap 500 × 400'];
window.echarts = {
  prepare,
  init(dom, theme, { width, height }) {
    let host, listener;
    return {
      on(name, f) { listener = f; },
      off() { listener = null; },
      setOption(build) {
        const options = { definition: build(), ariaLabel: 'benchmark', width, height };
        if (host) host.update(options); else host = mountCanvasChart(dom, options);
        // The canvas is painted by now; wait for the frame, as the other two libraries do.
        requestAnimationFrame(() => listener?.());
      },
      dispose() { host?.destroy(); dom.replaceChildren(); },
    };
  },
};
