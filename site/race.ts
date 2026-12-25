// Draws the chart of one benchmark case with ECharts, then with Bchart, and shows how long each took.
export {}; // its own scope
declare const echarts: any, bchart: any, CASES: Record<string, (round: number) => any>;

const select = document.getElementById('case') as HTMLSelectElement, button = document.getElementById('run') as HTMLButtonElement;
const status = document.getElementById('status')!;
const wait = () => new Promise(resolve => setTimeout(resolve, 80));

function time(chart: any, plot: HTMLElement, option: any) {
  return new Promise<number>(resolve => {
    const start = performance.now();
    const finished = () => {
      chart.off('finished', finished);
      // Reading a pixel back waits until the browser has really drawn.
      for (const canvas of Array.from(plot.querySelectorAll('canvas'))) if (canvas.width) canvas.getContext('2d')!.getImageData(0, 0, 1, 1);
      resolve(performance.now() - start);
    };
    chart.on('finished', finished);
    chart.setOption(option);
  });
}

async function run() {
  button.disabled = select.disabled = true;
  const lanes = [['echarts', echarts], ['bchart', bchart]].map(([name, lib]: any) => ({
    name, lib, plot: document.getElementById(`plot-${name}`)!, result: document.getElementById(`time-${name}`)!,
  }));
  for (const lane of lanes) {
    lane.lib.getInstanceByDom(lane.plot)?.dispose();
    lane.result.textContent = '–';
    delete lane.result.dataset.ms;
  }
  try {
    for (const lane of lanes) {
      status.textContent = `Drawing with ${lane.name === 'bchart' ? 'Bchart' : 'ECharts'}…`;
      const option = CASES[select.value](0);
      await wait();
      const ms = await time(lane.lib.init(lane.plot), lane.plot, option);
      lane.result.dataset.ms = String(ms);
      lane.result.textContent = `${Math.round(ms).toLocaleString('en')} ms`;
    }
    status.textContent = '';
  } catch (error) {
    status.textContent = `The chart could not be drawn: ${(error as Error).message}. Try a smaller one.`;
  }
  button.disabled = select.disabled = false;
}

button.addEventListener('click', run);
addEventListener('resize', () => {
  for (const [name, lib] of [['echarts', echarts], ['bchart', bchart]] as const) lib.getInstanceByDom(document.getElementById(`plot-${name}`))?.resize();
});
