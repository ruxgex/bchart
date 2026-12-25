// Clip paths and areas that keep series inside their coordinate system.
import { round } from '../../util/number.ts';
import { Rect, Sector } from '../../render/shapes.ts';

/** The rectangle a cartesian series is drawn in, opening along the base axis when it first appears. */
export function gridClip(system: any, series: any): any {
  const { x: left, y: top, width: w, height: h } = system.getArea(), line = series.get(['lineStyle', 'width']) || 0;
  let x = left - line / 2, width = Math.ceil(w + line);
  if (x !== Math.floor(x)) { x = Math.floor(x); width++; }
  const shape = { x, y: top - line / 2, width, height: h + line }, clip = new Rect({ shape });
  const axis = system.getBaseAxis();
  if (axis.isHorizontal()) clip.enter = { shape: { width: 0, ...(axis.inverse ? { x: x + width } : null) } };
  else clip.enter = { shape: { height: 0, ...(axis.inverse ? null : { y: shape.y + shape.height }) } };
  return clip;
}
export function polarClip(system: any): any {
  const { r0, r, startAngle, endAngle, clockwise } = system.getArea();
  const clip = new Sector({ shape: { cx: round(system.cx, 1), cy: round(system.cy, 1), r0: round(r0, 1), r: round(r, 1), startAngle, endAngle, clockwise } });
  clip.enter = { shape: system.getBaseAxis().dim === 'angle' ? { endAngle: startAngle } : { r: round(r0, 1) } };
  return clip;
}
export const systemClip = (system: any, series: any): any =>
  system?.type === 'cartesian2d' ? gridClip(system, series) : system?.type === 'polar' ? polarClip(system) : null;

/** Points outside this area are not drawn. */
export function clipArea(series: any): any {
  const system = series.coordinateSystem;
  return series.get('clip', true) && system && (!system.shouldClip || system.shouldClip()) ? system.getArea?.(0.1) : undefined;
}

/** For `el.enter`: uncovers a group from left to right when it first appears; `run` is how far past it that goes. */
export const openFromLeft = (group: any, margin: number, run = margin) => (config: any) => {
  const { x, y, width, height } = group.getBoundingRect(), clip = new Rect({ shape: { x: x - margin, y: y - margin, width: width + margin + run, height: height + margin * 2 } });
  uncover(group, clip, { width: 0 }, config);
};
/** Opens a clip path and takes it away when it is open. */
export function uncover(group: any, clip: any, from: any, config: any) {
  clip.passing = true;
  group.setClipPath(clip);
  clip.animateFrom({ shape: from }, { ...config, done: () => { group.removeClipPath(); } });
}
