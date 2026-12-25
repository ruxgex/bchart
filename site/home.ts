// The landing page: a million points in the first screen, the measured bars, the race and a few live charts.
import { highlight, tabs, theme } from './common.ts';
import { EXAMPLES, runner } from './gallery.ts';

declare const echarts: any, bchart: any, CASES: Record<string, (round: number, count?: number) => any>;
const $ = (id: string) => document.getElementById(id)!;
echarts.registerTheme('blood', theme);
bchart.registerTheme('blood', theme);
document.documentElement.classList.add('js');

/** Time from setOption to the finished picture. */
function time(chart: any, element: HTMLElement, option: any) {
  return new Promise<number>(resolve => {
    const start = performance.now();
    const finished = () => {
      chart.off('finished', finished);
      // Reading a pixel back waits until the browser has really drawn.
      for (const canvas of Array.from(element.querySelectorAll('canvas'))) if (canvas.width) canvas.getContext('2d')!.getImageData(0, 0, 1, 1);
      resolve(performance.now() - start);
    };
    chart.on('finished', finished);
    chart.setOption(option);
  });
}
const format = (ms: number) => Math.round(ms).toLocaleString('en');

// The first screen: a spiral galaxy of a million points.
async function galaxy() {
  const count = 1e6, points = new Float64Array(count * 2);
  let seed = 11;
  const random = () => (seed = (seed * 48271) % 2147483647) / 2147483647;
  for (let i = 0; i < count; i++) {
    const r = Math.pow(random(), 1.6), angle = r * 7 + (i % 2) * Math.PI + (random() - 0.5) * (random() * 1.7);
    const spread = (random() - 0.5) * 0.09;
    points[i * 2] = Math.cos(angle) * r + spread;
    points[i * 2 + 1] = Math.sin(angle) * r + (random() - 0.5) * 0.09;
  }
  const element = $('galaxy'), axis = { min: -1.05, max: 1.05, show: false };
  const ms = await time(bchart.init(element, 'blood'), element, {
    animation: false, grid: { left: 0, right: 0, top: 0, bottom: 0 }, xAxis: axis, yAxis: axis,
    series: [{ type: 'scatter', silent: true, symbolSize: 1.2, dimensions: ['x', 'y'], data: points, itemStyle: { color: '#ff4258', opacity: 0.22 } }],
  });
  $('galaxy-time').textContent = `1,000,000 points. Bchart drew them here in ${format(ms)} ms.`;
}

// Measured bars, built from the full table below them.
const rows = Array.from(document.querySelectorAll('#speed-table tbody tr')).map(row => {
  const [name, ...numbers] = Array.from(row.children, cell => cell.textContent!);
  return { group: (row as HTMLElement).dataset.group, name, ours: +numbers[1].replace(/,/g, ''), theirs: +numbers[0].replace(/,/g, '') };
});
function bars(group: string) {
  const chart = $('bars'), shown = rows.filter(row => row.group === group);
  const line = (cells: (string | Node)[], className = 'row') => {
    const row = document.createElement('div');
    row.className = className;
    row.append(...cells.map(cell => { const span = document.createElement('span'); span.append(cell); return span; }));
    return row;
  };
  chart.classList.remove('shown');
  chart.replaceChildren(line(['chart', 'Bchart next to ECharts (full width)', '', 'Bchart', 'ECharts'], 'row head'), ...shown.map(row => {
    const track = document.createElement('div'), fill = document.createElement('i'), gain = document.createElement('b'), faster = row.theirs / row.ours;
    track.className = 'track';
    fill.className = 'fill';
    fill.style.setProperty('--w', `${row.theirs ? Math.min(100, 100 / faster) : 100}%`);
    track.append(fill);
    gain.className = 'red';
    gain.textContent = row.theirs ? `${faster.toFixed(faster < 10 ? 1 : 0)}× faster` : 'no result';
    return line([row.name, track, gain, `${format(row.ours)} ms`, row.theirs ? `${format(row.theirs)} ms` : '–']);
  }));
  requestAnimationFrame(() => requestAnimationFrame(() => { if (inView) chart.classList.add('shown'); }));
  const best = shown.reduce((a, b) => b.theirs / b.ours > a.theirs / a.ours ? b : a);
  $('best').textContent = `${Math.round(best.theirs / best.ours)}×`;
  $('best-name').textContent = best.name.toLowerCase();
}
let inView = false;
new IntersectionObserver(([entry], observer) => {
  if (!entry.isIntersecting) return;
  inView = true;
  $('bars').classList.add('shown');
  observer.disconnect();
}).observe($('bars'));
tabs($('speed-tabs'), bars);
bars('bars');

// The race.
// Ten million points are only here: in the benchmark, ECharts would run into the time limit.
const RACES: typeof CASES = { ...CASES, 'scatter 10M': round => CASES['scatter 1M'](round, 1e7) };
let chosen = 'scatter 1M';
const button = $('run') as HTMLButtonElement, status = $('status');
tabs($('case'), value => chosen = value);
async function race() {
  const choices = Array.from($('case').querySelectorAll('button'));
  button.disabled = true;
  choices.forEach(choice => choice.disabled = true);
  // Bchart goes first: waiting for ECharts to finish made it look like the slower one.
  const lanes = [['bchart', bchart, '#ff4258'], ['echarts', echarts, '#a2a2a2']].map(([name, lib, color]: any) => ({ name, lib, color, plot: $(`plot-${name}`), result: $(`time-${name}`) }));
  for (const lane of lanes) {
    lane.lib.getInstanceByDom(lane.plot)?.dispose();
    lane.result.textContent = '–';
    delete lane.result.dataset.ms;
  }
  try {
    for (const lane of lanes) {
      status.textContent = `drawing with ${lane.name === 'bchart' ? 'Bchart' : 'ECharts'}…`;
      // Shows the status before the data is made, which takes a second for ten million points.
      await new Promise(resolve => setTimeout(resolve, 40));
      const option = { color: [lane.color], ...RACES[chosen](0) };
      await new Promise(resolve => setTimeout(resolve, 80));
      const ms = await time(lane.lib.init(lane.plot, 'blood'), lane.plot, option);
      lane.result.dataset.ms = String(ms);
      lane.result.textContent = `${format(ms)} ms`;
    }
    status.textContent = '';
  } catch (error) {
    status.textContent = `the chart could not be drawn: ${(error as Error).message}. try a smaller one.`;
  }
  button.disabled = false;
  choices.forEach(choice => choice.disabled = false);
}
button.addEventListener('click', race);

// A few chart types with their code.
const show = runner($('show'));
function pick(name: string) {
  const code = $('show-code');
  code.textContent = EXAMPLES[name];
  highlight(code);
  show(EXAMPLES[name]);
}
tabs($('show-tabs'), pick);

document.fonts.ready.then(() => {
  galaxy();
  // The live chart starts when it is scrolled to.
  new IntersectionObserver(([entry], observer) => {
    if (!entry.isIntersecting) return;
    pick('Candlesticks');
    observer.disconnect();
  }).observe($('show'));
});

addEventListener('resize', () => {
  for (const [lib, id] of [[bchart, 'galaxy'], [bchart, 'show'], [bchart, 'plot-bchart'], [echarts, 'plot-echarts']] as const) lib.getInstanceByDom($(id))?.resize();
});
