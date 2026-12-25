// The gallery: each example is code that the visitor can change and run.
export {}; // its own scope
declare const bchart: any;

const EXAMPLES: Record<string, string> = {
  Bars: `chart.setOption({
  tooltip: {},
  xAxis: { data: ['Mon', 'Tue', 'Wed', 'Thu', 'Fri'] },
  yAxis: {},
  series: [{ type: 'bar', data: [23, 24, 18, 25, 27] }],
});`,
  'Stacked areas': `const series = ['Web', 'App', 'Store'].map((name, k) => ({
  name, type: 'line', stack: 'all', smooth: true, areaStyle: {},
  data: Array.from({ length: 12 }, (_, i) => Math.round(40 + 25 * Math.sin(i / 2 + k) + k * 10)),
}));
chart.setOption({
  tooltip: { trigger: 'axis' },
  legend: {},
  xAxis: { data: ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'] },
  yAxis: {},
  series,
});`,
  Pie: `chart.setOption({
  tooltip: {},
  series: [{
    type: 'pie', radius: ['40%', '70%'],
    data: [{ name: 'Search', value: 48 }, { name: 'Direct', value: 27 }, { name: 'Email', value: 14 }, { name: 'Social', value: 11 }],
  }],
});`,
  'Candlesticks': `let price = 100;
const data = Array.from({ length: 300 }, () => {
  const open = price, close = price += (Math.random() - 0.5) * 6;
  return [open, close, Math.min(open, close) - Math.random() * 3, Math.max(open, close) + Math.random() * 3];
});
chart.setOption({
  tooltip: { trigger: 'axis' },
  xAxis: { data: data.map((_, i) => i) },
  yAxis: { scale: true },
  dataZoom: [{ type: 'inside' }, { type: 'slider' }],
  series: [{ type: 'candlestick', data }],
});`,
  '200,000 points': `const points = new Float64Array(400000);
for (let i = 0; i < points.length; i += 2) {
  const r = Math.sqrt(-2 * Math.log(1 - Math.random())), a = Math.random() * 2 * Math.PI;
  points[i] = r * Math.cos(a) * 10;
  points[i + 1] = r * Math.sin(a) * 10 + points[i] * 0.6;
}
chart.setOption({
  animation: false,
  tooltip: {},
  xAxis: { scale: true }, yAxis: { scale: true },
  visualMap: { min: -30, max: 30, dimension: 1, right: 0 },
  dataZoom: [{ type: 'inside' }],
  series: [{ type: 'scatter', symbolSize: 3, dimensions: ['x', 'y'], data: points }],
});`,
  'Live data': `let x = 0, y = 0;
const rows = n => {
  const out = new Float64Array(n * 2);
  for (let i = 0; i < n; i++) { out[i * 2] = x++; out[i * 2 + 1] = y += Math.random() - 0.5; }
  return out;
};
chart.setOption({
  animation: false,
  xAxis: { type: 'value' }, yAxis: { scale: true },
  series: [{ type: 'line', showSymbol: false, dimensions: ['x', 'y'], data: rows(5000) }],
});
// every() is setInterval that stops when another example runs.
every(200, () => { if (x < 200000) chart.appendData({ seriesIndex: 0, data: rows(500) }); });`,
  Heatmap: `const data = [];
for (let x = 0; x < 60; x++) for (let y = 0; y < 30; y++) data.push([x, y, Math.sin(x / 6) * Math.cos(y / 5)]);
chart.setOption({
  tooltip: {},
  xAxis: { type: 'category', data: Array.from({ length: 60 }, (_, i) => i) },
  yAxis: { type: 'category', data: Array.from({ length: 30 }, (_, i) => i) },
  visualMap: { min: -1, max: 1, right: 0, calculable: true },
  series: [{ type: 'heatmap', data }],
});`,
  Sankey: `chart.setOption({
  tooltip: {},
  series: [{
    type: 'sankey',
    data: ['Visits', 'Signed up', 'Left', 'Paid', 'Free'].map(name => ({ name })),
    links: [
      { source: 'Visits', target: 'Signed up', value: 40 }, { source: 'Visits', target: 'Left', value: 60 },
      { source: 'Signed up', target: 'Paid', value: 12 }, { source: 'Signed up', target: 'Free', value: 28 },
    ],
  }],
});`,
  Gauge: `chart.setOption({
  series: [{ type: 'gauge', progress: { show: true }, detail: { formatter: '{value} %' }, data: [{ value: 72, name: 'Done' }] }],
});`,
};

const element = document.getElementById('chart')!, code = document.getElementById('code') as HTMLTextAreaElement;
const error = document.getElementById('error')!, list = document.getElementById('examples')!;
let timers: number[] = [];
const every = (ms: number, work: () => void) => timers.push(setInterval(work, ms) as unknown as number);

function run() {
  timers.forEach(clearInterval);
  timers = [];
  error.textContent = '';
  bchart.getInstanceByDom(element)?.dispose();
  try {
    // Only what stands in the text box runs, and only what the visitor or this file put there.
    new Function('chart', 'echarts', 'every', code.value)(bchart.init(element), bchart, every);
  } catch (problem) {
    error.textContent = (problem as Error).message;
  }
}

for (const name of Object.keys(EXAMPLES)) {
  const button = list.appendChild(document.createElement('button'));
  button.textContent = name;
  button.addEventListener('click', () => {
    for (const other of Array.from(list.children)) other.setAttribute('aria-pressed', String(other === button));
    code.value = EXAMPLES[name];
    run();
  });
}
document.getElementById('apply')!.addEventListener('click', run);
addEventListener('resize', () => bchart.getInstanceByDom(element)?.resize());
(list.firstElementChild as HTMLButtonElement).click();
