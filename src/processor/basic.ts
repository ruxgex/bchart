// Hides series and items the legend turned off, and adds up stacked values.
import { addSafe } from '../util/number.ts';
import { PRIORITY, registerProcessor } from '../core/registry.ts';

/** Series whose legend entry is off take no part in the update. */
registerProcessor(PRIORITY.PROCESSOR.SERIES_FILTER, (ecModel: any) => {
  const legends = ecModel.findComponents({ mainType: 'legend' });
  if (legends.length) ecModel.filterSeries((series: any) => legends.every((legend: any) => legend.isSelected(series.name)));
});

/** What the legend asks charts whose items are entries of their own. */
export class LegendItems {
  constructor(private shown: () => any, private all: () => any) {}
  getAllNames(): string[] { const data = this.all(); return data.mapArray((i: number) => data.getName(i)); }
  containName(name: string) { return this.all().indexOfName(name) >= 0; }
  indexOfName(name: string) { return this.shown().indexOfName(name); }
  getItemVisual(index: number, key: string) { return this.shown().getItemVisual(index, key); }
}

/** Charts whose items are legend entries (pie, funnel, radar) lose the items instead. */
export function filterItemsByLegend(seriesType: string) {
  registerProcessor({
    seriesType,
    reset(series: any, ecModel: any) {
      const legends = ecModel.findComponents({ mainType: 'legend' });
      if (!legends.length) return;
      const data = series.getData();
      data.filterSelf((i: number) => legends.every((legend: any) => legend.isSelected(data.getName(i))));
    },
  });
}

function addUp(list: any[]) {
  if (!list.length) return;
  if ((list[0].get('stackOrder') || 'seriesAsc') === 'seriesDesc') list.reverse();
  list.forEach((series, i) => series.getData().setCalculationInfo('stackedOnSeries', i ? list[i - 1] : null));
  const layers: any[] = [];
  for (const series of list) {
    const data = series.getData(), info = (key: string) => data.getCalculationInfo(key);
    const byIndex = info('isStackedByIndex'), by = info('stackedByDimension'), strategy = series.get('stackStrategy') || 'samesign';
    const coord = { coordDim: info('stackedCoordDim'), type: 'float' };
    const columns = [data.column(info('stackedDimension')), byIndex ? null : data.column(by),
      data.ensureCalculationDimension(info('stackResultDimension'), coord), data.ensureCalculationDimension(info('stackedOverDimension'), coord)];
    // Allocating can move wasm memory, so views are only taken once every column exists.
    const [values, keys, total, below] = columns.map(column => column?.view), totals = layers.map(layer => layer.column.view);
    total.fill(NaN);
    below.fill(NaN);
    for (let i = 0; i < data.count(); i++) {
      const raw = data.getRawIndex(i);
      let sum = values[raw];
      if (isNaN(sum)) continue;
      for (let k = layers.length - 1; k >= 0; k--) {
        const layer = layers[k], row = byIndex ? raw : layer.data.rawIndexOf(layer.by, keys[raw]);
        const value = row >= 0 ? totals[k][row] : NaN;
        const fits = strategy === 'all' ? !isNaN(value) : strategy === 'positive' ? value > 0 : strategy === 'negative' ? value < 0
          : (sum >= 0 && value > 0) || (sum <= 0 && value < 0);
        if (!fits) continue;
        sum = addSafe(sum, value);
        below[raw] = value;
        break;
      }
      total[raw] = sum;
    }
    layers.push({ data, column: columns[2], by });
  }
}
registerProcessor(PRIORITY.PROCESSOR.STACK, (ecModel: any) => {
  const stacks = new Map<string, any[]>();
  ecModel.eachSeries((series: any) => {
    const stack = series.get('stack'), data = series.getData();
    if (!stack || !data.getCalculationInfo('stackedDimension')) return;
    if (!data.getCalculationInfo('isStackedByIndex') && !data.getCalculationInfo('stackedByDimension')) return;
    if (!stacks.has(stack)) stacks.set(stack, []);
    stacks.get(stack).push(series);
  });
  stacks.forEach(addUp);
});
