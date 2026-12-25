// The view of a single axis, and pointers on it.
import { registerComponentView } from '../core/registry.ts';
import { ComponentView } from '../core/view.ts';
import { singleLayout } from '../coord/single.ts';
import { AxisBuilder } from './axis/builder.ts';
import { breakAreas } from './axis/breaks.ts';
import { pointerPlaces, straightPlace } from './axis-pointer/view.ts';
import { axisMotion, splitAreas, splitLines } from './cartesian-axis.ts';

class SingleAxisView extends ComponentView {
  static type = 'singleAxis';
  private memory: any = {};
  render(axisModel: any, _ecModel: any, api: any) {
    if (!axisModel.axis || !axisModel.get('show')) { this.paint([], null); return; }
    const rect = axisModel.coordinateSystem.getRect(), on = (name: string) => axisModel.get([name, 'show']), { group } = new AxisBuilder(axisModel, api, singleLayout(axisModel)).build(), parts = group.children();
    group.removeAll();
    if (on('splitArea')) parts.unshift(...splitAreas(axisModel, rect, this.memory)); else this.memory = {};
    if (on('splitLine')) parts.push(...splitLines(axisModel, rect));
    if (on('breakArea')) parts.push(...breakAreas(axisModel, rect, api));
    this.paint(parts, axisMotion(axisModel));
  }
}
registerComponentView(SingleAxisView);

pointerPlaces.single = (axisModel, value) => {
  const { axis, coordinateSystem: system } = axisModel, { x, y, width, height } = system.getRect(), horizontal = axis.isHorizontal(), sides = [[x, x + width], [y, y + height]], at = horizontal ? 0 : 1;
  return straightPlace(axisModel, value, {
    horizontal, pixel: system.dataToPoint(value)[at], along: sides[at], across: sides[1 - at], layout: options => singleLayout(axisModel, options), tooltip: { verticalAlign: 'middle' },
  });
};
