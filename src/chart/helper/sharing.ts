// What the items of a series look like is mostly the same for all of them, and need only be worked out once.
import type { SeriesData } from '../../data/series-data.ts';

/**
 * Hands out `make(model)` for items: one for all that have none of the settings in `keys`, or one for every level of such
 * items, and one of its own for each of the others. `keys` has to name everything `make` reads.
 */
export function sharing<T>(data: SeriesData, keys: readonly string[], make: (model: any) => T, levelOf?: (i: number) => any): (i: number) => T {
  const shared = new Map<any, T>();
  return i => {
    if (data.hasOwn(i, keys)) return make(data.getItemModel(i));
    const level = levelOf?.(i);
    let scope = shared.get(level);
    if (scope === undefined) shared.set(level, scope = make(data.getItemModel(i)));
    return scope;
  };
}
