// Views of the grid's background and of the x and y axes.
import { isArray } from '../util/util.ts';
import { subPixelOptimizeLine } from '../render/geom.ts';
import { Line, Rect } from '../render/shapes.ts';
import { registerComponentView } from '../core/registry.ts';
import { ComponentView } from '../core/view.ts';
import { motionOf } from '../core/motion.ts';
import { axisShown } from './axis/builder.ts';
import { breakAreas } from './axis/breaks.ts';

class GridView extends ComponentView {
  static type = 'grid';
  render(model: any) {
    this.paint(model.get('show') && model.coordinateSystem ? [new Rect({
      shape: model.coordinateSystem.getRect().plain(), style: { ...model.getItemStyle(), fill: model.get('backgroundColor') }, silent: true, z2: -1,
    })] : [], null);
  }
}

const SPLIT = { breakTicks: 'none', pruneByBreak: 'preserve_extent_bound' } as const;
/** Lines across a rectangle at the ticks of an axis. */
export function splitLines(axisModel: any, rect: any): any[] {
  const { axis } = axisModel, model = axisModel.getModel('splitLine'), styleModel = model.getModel('lineStyle');
  if (axis.scale.isBlank()) return [];
  const colors = isArray(styleModel.get('color')) ? styleModel.get('color') : [styleModel.get('color')], base = styleModel.getLineStyle();
  const ticks = axis.getTicksCoords({ tickModel: model, ...SPLIT }), out: any[] = [];
  ticks.forEach(({ coord, tickValue }: any, i: number) => {
    if ((i === 0 && model.get('showMinLine') === false) || (i === ticks.length - 1 && model.get('showMaxLine') === false)) return;
    out.push(across(axis, rect, coord, { ...base, stroke: base.stroke && !isArray(base.stroke) ? base.stroke : colors[out.length % colors.length] }, `line_${tickValue}`));
  });
  return out;
}
export function minorSplitLines(axisModel: any, rect: any): any[] {
  const { axis } = axisModel, style = axisModel.getModel(['minorSplitLine', 'lineStyle']).getLineStyle();
  return axis.getMinorTicksCoords().flat().map(({ coord, tickValue }: any) => across(axis, rect, coord, style, `minor_line_${tickValue}`));
}
function across(axis: any, rect: any, coord: number, style: any, key: string) {
  const at = axis.toGlobalCoord(coord);
  const shape = axis.isHorizontal() ? { x1: at, y1: rect.y, x2: at, y2: rect.y + rect.height } : { x1: rect.x, y1: at, x2: rect.x + rect.width, y2: at };
  const line = new Line({ shape, style, silent: true, autoBatch: true });
  subPixelOptimizeLine(line.shape, line.shape, style);
  line.key = key;
  return line;
}
/** Alternating bands; a band keeps its colour while the axis is zoomed. `memory` lives on the view. */
export function splitAreas(axisModel: any, rect: any, memory: { colors?: Map<number, number> }): any[] {
  const { axis } = axisModel, model = axisModel.getModel('splitArea'), styleModel = model.getModel('areaStyle');
  if (axis.scale.isBlank()) return [];
  const ticks = axis.getTicksCoords({ tickModel: model, ...SPLIT });
  if (!ticks.length) return [];
  const option = styleModel.get('color'), colors = isArray(option) ? option : [option], base = styleModel.getAreaStyle();
  let index = 0;
  const known = ticks.findIndex((tick: any) => memory.colors?.has(tick.tickValue));
  if (known >= 0) index = (memory.colors.get(ticks[known].tickValue) + (colors.length - 1) * known) % colors.length;
  memory.colors = new Map();
  const out: any[] = [];
  for (let i = 1; i < ticks.length; i++) {
    const from = axis.toGlobalCoord(ticks[i - 1].coord), size = axis.toGlobalCoord(ticks[i].coord) - from, { tickValue } = ticks[i - 1];
    memory.colors.set(tickValue, index);
    const area = new Rect({
      shape: axis.isHorizontal() ? { x: from, y: rect.y, width: size, height: rect.height } : { x: rect.x, y: from, width: rect.width, height: size },
      style: { ...base, fill: colors[index] }, silent: true, autoBatch: true,
    });
    area.key = `area_${tickValue}`;
    out.push(area);
    index = (index + 1) % colors.length;
  }
  return out;
}
/** Axis parts glide to a new place, but come and go at once. */
export function axisMotion(axisModel: any) {
  const motion = motionOf(axisModel);
  return motion ? { ...motion, enter: () => null as any, leave: () => null as any } : null;
}

class CartesianAxisView extends ComponentView {
  private memory: any = {};
  render(axisModel: any, ecModel: any, api: any, payload: any) {
    const { axis } = axisModel;
    if (!axis || !axisShown(axisModel) || !axis.builder) { this.paint([], null); return; }
    const rect = axisModel.getCoordSysModel().coordinateSystem.getRect(), on = (name: string) => axisModel.get([name, 'show']);
    const children = axis.builder.group.children();
    axis.builder.group.removeAll();
    if (on('splitArea')) children.push(...splitAreas(axisModel, rect, this.memory)); else this.memory = {};
    if (on('splitLine')) children.push(...splitLines(axisModel, rect));
    if (on('minorSplitLine')) children.push(...minorSplitLines(axisModel, rect));
    if (on('breakArea')) children.push(...breakAreas(axisModel, rect, api));
    this.paint(children, payload?.type === 'changeAxisOrder' && payload.isInitSort ? null : axisMotion(axisModel));
  }
}
registerComponentView(GridView);
registerComponentView(class extends CartesianAxisView { static type = 'xAxis'; });
registerComponentView(class extends CartesianAxisView { static type = 'yAxis'; });
