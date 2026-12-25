// Accessibility: a description of the chart for screen readers, and decals from a palette.
import { clone, isString, merge } from '../util/util.ts';
import { getDecalFromPalette } from '../model/model.ts';
import { PRIORITY, registerPreprocessor, registerVisual } from '../core/registry.ts';

const fill = (text: any, values: Record<string, any>): any =>
  isString(text) ? Object.keys(values).reduce((out, key) => out.replace(new RegExp(`\\{\\s*${key}\\s*\\}`, 'g'), () => values[key]), text) : text;

/** Options of a decal win over those of the palette. */
export const mergeDecal = (own: any, shared: any) => ({ ...shared, ...own });

/** Every chart keeps its choice of decals while series come and go. */
const scopes = new WeakMap<any, any>();

function decals(ecModel: any) {
  if (!scopes.has(ecModel)) scopes.set(ecModel, {});
  const byType = new Map<string, any>();
  ecModel.eachSeries((series: any) => {
    if (series.enableAriaDecal) { series.enableAriaDecal(); return; }
    const data = series.getData();
    if (series.isColorBySeries()) {
      const shared = getDecalFromPalette(ecModel, series.name, scopes.get(ecModel), ecModel.getSeriesCount());
      data.setVisual('decal', mergeDecal(data.getVisual('decal'), shared));
      return;
    }
    if (!byType.has(series.type)) byType.set(series.type, {});
    const all = series.getRawData(), count = all.count();
    for (let raw = 0; raw < count; raw++) {
      const shared = getDecalFromPalette(ecModel, all.getName(raw) || `${raw}`, byType.get(series.type), count), i = data.indexOfRawIndex(raw);
      if (i >= 0) data.setItemVisual(i, 'decal', mergeDecal(data.getItemVisual(i, 'decal'), shared));
    }
  });
}

function describe(ecModel: any, label: any): string {
  const count = ecModel.getSeriesCount(), one = count > 1 ? 'multiple' : 'single';
  if (count < 1) return undefined;
  const titles = ecModel.get('title'), title = (titles?.length ? titles[0] : titles)?.text, mostItems = label.get(['data', 'maxCount']) || 10, mostSeries = label.get(['series', 'maxCount']) || 10;
  const { middle: between, end } = label.get(['data', 'separator']) || {}, left: number[] = label.get(['data', 'excludeDimensionId']), typeNames = ecModel.getLocaleModel().get(['series', 'typeNames']);
  const parts: string[] = [];
  ecModel.eachSeries((series: any, index: number) => {
    if (index >= mostSeries) return;
    const { name } = series.option, data = series.getData(), items: string[] = [];
    for (let i = 0; i < Math.min(data.count(), mostItems); i++) {
      const own = data.getName(i), values = data.getValues(i);
      items.push(fill(label.get(['data', own ? 'withName' : 'withoutName']), { name: own, value: (left ? values.filter((_: any, k: number) => !left.includes(k)) : values).join(between) }));
    }
    parts.push(fill(label.get(['series', one, name ? 'withName' : 'withoutName']), { seriesId: series.seriesIndex, seriesName: name, seriesType: typeNames[series.subType] || typeNames.chart })
      + (data.count() > mostItems ? fill(label.get(['data', 'partialData']), { displayCnt: mostItems }) : label.get(['data', 'allData'])) + items.join(between) + end);
  });
  const separator = label.getModel(['series', 'multiple', 'separator']);
  return (title ? fill(label.get(['general', 'withTitle']), { title }) : label.get(['general', 'withoutTitle']))
    + fill(label.get(['series', one, 'prefix']), { seriesCount: count }) + parts.join(separator.get('middle')) + separator.get('end');
}

registerVisual(PRIORITY.VISUAL.ARIA, (ecModel: any, api: any) => {
  const model = ecModel.getModel('aria');
  if (!model.get('enabled')) return;
  merge(model.option, { label: { enabled: true, ...clone(ecModel.getLocaleModel().get('aria')) }, decal: { show: false } });
  if (model.get(['decal', 'show'])) decals(ecModel);
  const { dom } = api.getZr(), label = model.getModel('label');
  if (!dom?.setAttribute || !label.get('enabled')) return;
  dom.setAttribute('role', 'img');
  const text = label.get('description') || describe(ecModel, label);
  if (text) dom.setAttribute('aria-label', text);
});

registerPreprocessor((option: any) => {
  const { aria } = option;
  if (!aria) return;
  if (aria.show != null) aria.enabled = aria.show;
  aria.label = aria.label || {};
  for (const name of ['description', 'general', 'series', 'data']) if (aria[name] != null) aria.label[name] = aria[name];
});
