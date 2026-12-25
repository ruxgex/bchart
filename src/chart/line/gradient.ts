// The colour of a line under a visual map: a gradient along the axis the map reads.
import { lerp } from '../../util/color.ts';
import { LinearGradient } from '../../render/shapes.ts';

interface Stop { coord: number; color: string; offset?: number }

/** Cuts colour stops to `0..size`, so that gradients keep their precision when zoomed in. */
function cut(stops: Stop[], size: number): Stop[] {
  const out: Stop[] = [];
  let before: Stop, inside: Stop;
  const at = (a: Stop, b: Stop, coord: number): Stop => ({ coord, color: lerp((coord - a.coord) / (b.coord - a.coord), [a.color, b.color]) as string });
  for (const stop of stops) {
    if (stop.coord < 0) before = stop;
    else if (stop.coord > size) {
      if (inside) out.push(at(inside, stop, size));
      else if (before) out.push(at(before, stop, 0), at(before, stop, size));
      break;
    } else {
      if (before) { out.push(at(before, stop, 0)); before = null; }
      out.push(inside = stop);
    }
  }
  return out;
}

export function visualGradient(data: any, system: any, api: any): any {
  const metas: any[] = data.getVisual('visualMeta');
  if (!metas?.length || !data.count() || system.type !== 'cartesian2d') return null;
  let dim: 'x' | 'y', meta: any;
  for (let i = metas.length - 1; i >= 0 && !meta; i--) {
    const found = data.getDimensionInfo(metas[i].dimension)?.coordDim;
    if (found === 'x' || found === 'y') { dim = found; meta = metas[i]; }
  }
  if (!meta) return null;
  const axis = system.getAxis(dim), outer = meta.outerColors.slice();
  const all: Stop[] = meta.stops.map((stop: any) => ({ coord: axis.toGlobalCoord(axis.dataToCoord(stop.value)), color: stop.color }));
  if (all.length && all[0].coord > all[all.length - 1].coord) { all.reverse(); outer.reverse(); }
  const stops = cut(all, dim === 'x' ? api.getWidth() : api.getHeight());
  if (!stops.length && all.length) return all[0].coord < 0 ? outer[1] || all[all.length - 1].color : outer[0] || all[0].color;
  // A little wider than the stops: a gradient of no width is not drawn.
  const from = stops[0].coord - 10, to = stops[stops.length - 1].coord + 10;
  if (!(to - from >= 1e-3)) return 'transparent';
  for (const stop of stops) stop.offset = (stop.coord - from) / (to - from);
  const last = stops.length ? stops[stops.length - 1].offset : 0.5, first = stops.length ? stops[0].offset : 0.5;
  stops.push({ offset: last, color: outer[1] || 'transparent' } as Stop);
  stops.unshift({ offset: first, color: outer[0] || 'transparent' } as Stop);
  const gradient: any = new LinearGradient(0, 0, 0, 0, stops, true);
  gradient[dim] = from;
  gradient[`${dim}2`] = to;
  return gradient;
}
