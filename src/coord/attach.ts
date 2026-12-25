// Ties series and components to the coordinate system their options name.
import { boxCoordinateSystems } from '../core/registry.ts';
import { SINGLE } from '../model/refer.ts';

type Provider = (type: string, model: any) => any;
/** The coordinate system of the component a model refers to, e.g. through `polarIndex`. */
export const referredSystem: Provider = (type, model) => model.getReferringComponents(type, SINGLE).models[0]?.coordinateSystem;

/**
 * Sets `coordinateSystem` (the data is drawn in it) or `boxCoordinateSystem` (the whole thing is
 * laid out in one of its cells). `always` is for series that can only live in this system.
 */
export function attach(model: any, type: string, provider: Provider = referredSystem, always?: boolean): 'data' | 'box' | null {
  const isSeries = model.mainType === 'series';
  let named = model.getShallow('coordinateSystem');
  let usage = named ? model.getShallow('coordinateSystemUsage', true) || (isSeries ? 'data' : 'box') : null;
  if (!isSeries && (usage === 'data' || !boxCoordinateSystems.has(named))) usage = null;
  if (always && usage !== 'data') {
    usage = 'data';
    named = type;
  }
  if (!usage || named !== type) return null;
  const system = provider(type, model);
  if (!system) return null;
  if (usage === 'data') model.coordinateSystem = system;
  else model.boxCoordinateSystem = system;
  return usage;
}
