// Universal transitions: when the option changes, the marks of old series turn into those of new
// ones, also from one chart type to another and when items are broken down or grouped together.

import { guid, isArray, toArray, warnOnce } from '../util/util.ts';
import { Path } from '../render/element.ts';
import { capture, halt, morph, pathsOf, type Divide } from '../render/morph.ts';
import { animationConfig } from './motion.ts';
import { registerUpdateLifecycle } from './registry.ts';

/** Series with more items than this change without a transition. */
const LIMIT = 10000;

/** A series with the data it was drawn with. */
interface Side { series: any; data: any; group: string }
interface Item { data: any; index: number; id: string; group: string; child: string; divide: Divide }
interface Store {
  sides: Side[];
  /** Elements made before the last update have a lower id. */
  newest: number;
  /** Shapes that were still changing after the last update. */
  active: { el: any; series: any }[];
}
const stores = new WeakMap<object, Store>();

const sideOf = (series: any): Side => ({ series, data: series.getData(), group: series.get('dataGroupId') });
const text = (value: any): string => value == null || value === '' ? undefined : `${value}`;

function itemsOf(sides: Side[]): Item[] {
  const out: Item[] = [];
  for (const { series, data, group } of sides) {
    if (data.count() > LIMIT) {
      warnOnce(`Universal transition is disabled on data with more than ${LIMIT} items.`);
      continue;
    }
    const divide = series.get(['universalTransition', 'divideShape']);
    data.keys().forEach((id: string, index: number) => {
      out.push({ data, index, id, group: text(data.getGroupId(index)) ?? (text(group) || id), child: text(data.getChildGroupId(index)), divide });
    });
  }
  return out;
}

/** The items on both sides that belong together. */
function pairUp(before: Item[], after: Item[]): { from: Item[]; to: Item[] }[] {
  let old = (item: Item) => item.group, next = old;
  if (before.length === after.length && before.every((item, i) => item.id === after[i].id)) old = next = item => item.id;
  else {
    const groups = new Set(before.map(item => item.group)), children = new Set(before.map(item => item.child));
    for (const { group, child } of after) {
      if (children.has(group)) { old = item => item.child; break; }
      if (child != null && groups.has(child)) { next = item => item.child; break; }
    }
  }
  const pairs = new Map<string, { from: Item[]; to: Item[] }>();
  for (const item of before) {
    const key = old(item), pair = pairs.get(key);
    if (pair) pair.from.push(item);
    else if (key != null) pairs.set(key, { from: [item], to: [] });
  }
  for (const item of after) pairs.get(next(item))?.to.push(item);
  return Array.from(pairs.values()).filter(pair => pair.to.length);
}

const elementOf = (item: Item) => item.data.getItemGraphicEl(item.index);
const moving = (series: any, index: number) => {
  const config = animationConfig('update', series, index);
  return config && config.duration > 0 ? config : null;
};

function transition(before: Side[], after: Side[], store: Store, api: any) {
  const olds = itemsOf(before), news = itemsOf(after), staying = new Set(news.map(elementOf));
  let morphed = false;

  const change = (from: Item[], to: Item[]) => {
    const sources = from.map(elementOf).filter(Boolean), targets = to.map(elementOf).filter(el => el && !sources.includes(el));
    // Elements the views have carried over move on their own, unless others join into them.
    const isGone = (el: any) => !el.__next && !staying.has(el);
    const gone = sources.filter(el => isGone(el) || (from.length > 1 && targets.includes(el.__next) && sources.some(isGone)));
    const series = to[0].data.hostModel, config = moving(series, to[0].index);
    if (!targets.length || !config || (sources.length && !gone.length)) return;
    targets.forEach(halt);
    if (!gone.length) {
      const entering = animationConfig('enter', series, to[0].index);
      for (const el of targets) for (const path of pathsOf(el)) path.animateFrom({ style: { opacity: 0 } }, { ...entering, setToFinal: true });
      return;
    }
    const figures = gone.map(el => pathsOf(el).flatMap(capture)), paths = targets.map(pathsOf);
    for (const el of gone) {
      halt(el);
      el.parent?.remove(el);
    }
    const delay = series.get(['universalTransition', 'delay']), { divide } = (from.length > 1 ? to : from.length < to.length ? from : to)[0];
    morph(figures, paths, divide, (index, count) => delay ? { ...config, delay: config.delay + (delay(index, count) || 0) } : config);
    for (const path of paths.flat()) if (path.morphing || path.pieces) store.active.push({ el: path, series });
    morphed = true;
  };

  for (const { from, to } of pairUp(olds, news)) {
    if (from.length === 1 || to.length === 1) change(from, to);
    else {
      // Several on both sides: those with the same id belong together.
      const byId = new Map(from.map(item => [item.id, item]));
      for (const item of to) if (byId.has(item.id)) change([byId.get(item.id)], [item]);
    }
  }
  if (!morphed) return;
  // What is new and has no origin fades in.
  for (const { series } of after) {
    const view = api.getViewOfSeriesModel(series), config = moving(series, 0);
    if (!config) continue;
    view?.group.traverse((el: any) => {
      if (el instanceof Path && el.id > store.newest && !el.__taken && !el.animators.length && !el.pieces) el.animateFrom({ style: { opacity: 0 } }, { ...config, setToFinal: true });
    });
  }
}

/** Shapes replaced in the middle of a change go on in what replaced them. */
function carryOn(store: Store) {
  const { active } = store;
  store.active = [];
  for (const { el, series } of active) {
    if (!el.morphing && !el.pieces) continue;
    const next = el.__next;
    if (!next) { if (el.__zr) store.active.push({ el, series }); continue; }
    const config = moving(series, next.ec?.dataIndex);
    if (!config || !(next instanceof Path) || next.ignore) continue;
    halt(next);
    morph([capture(el)], [[next]], 'split', () => config);
    store.active.push({ el: next, series });
  }
}

const keyOf = (series: any): string | string[] => series.get(['universalTransition', 'seriesKey']) || series.id;
const nameOf = (key: string | string[]) => isArray(key) ? key.slice().sort().join(',') : `${key}`;

/** Which old series turn into which new ones; a series can also combine several or break up into several. */
function matchSeries(before: Side[], updated: any[]): { from: Side[]; to: Side[] }[] {
  const whole = new Map<string, Side>(), parts = new Map<string, { name: string; side: Side }>();
  for (const side of before) {
    const key = keyOf(side.series), name = nameOf(key);
    whole.set(name, side);
    if (isArray(key)) for (const part of key) parts.set(`${part}`, { name, side });
  }
  const out = new Map<string, { from: Side[]; to: Side[] }>();
  for (const series of updated) {
    if (!series.isUniversalTransitionEnabled() || !series.isAnimationEnabled()) continue;
    const key = keyOf(series), name = nameOf(key), to = sideOf(series);
    if (whole.has(name)) out.set(name, { from: [whole.get(name)], to: [to] });
    else if (isArray(key)) {
      const from = key.map(part => whole.get(`${part}`)).filter(Boolean);
      if (from.length) out.set(name, { from, to: [to] });
    }
    else if (parts.has(name)) {
      const origin = parts.get(name), batch = out.get(origin.name);
      if (batch) batch.to.push(to); else out.set(origin.name, { from: [origin.side], to: [to] });
    }
  }
  return Array.from(out.values());
}

/** The `transition` option of `setOption` names series by index or id. */
const isNamed = (finder: any, series: any) => (finder.seriesIndex != null && finder.seriesIndex === series.seriesIndex) || (finder.seriesId != null && finder.seriesId === series.id);
const namedIn = <T>(finders: any, list: T[], seriesOf: (item: T) => any): T[] =>
  toArray(finders).map(finder => list.find(item => isNamed(finder, seriesOf(item)))).filter(Boolean);

registerUpdateLifecycle('series:beforeupdate', (_ecModel: any, _api: any, params: any) => {
  for (const { to } of toArray(params.seriesTransition)) for (const series of namedIn(to, params.updatedSeries as any[], item => item)) series.universalTransition = true;
});
registerUpdateLifecycle('series:transition', (ecModel: any, api: any, params: any) => {
  if (ecModel.ssr) return;
  let store = stores.get(api);
  const updated: any[] = params.updatedSeries;
  if (store) {
    carryOn(store);
    if (params.optionChanged) {
      if (params.seriesTransition) {
        for (const { from, to } of toArray(params.seriesTransition)) {
          const before = namedIn(from, store.sides, side => side.series), after = namedIn(to, updated, item => item).map(sideOf);
          if (before.length && after.length) transition(before, after, store, api);
        }
      }
      else for (const { from, to } of matchSeries(store.sides, updated)) transition(from, to, store, api);
      for (const series of updated) if (series.universalTransition) series.universalTransition = false;
    }
  } else stores.set(api, store = { sides: null, newest: 0, active: [] });
  store.sides = ecModel.getSeries().map(sideOf).filter((side: Side) => side.data && side.data.count() < LIMIT);
  store.newest = guid();
});
