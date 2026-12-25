// Draws the axes of a radar and the web between them.
import { registerComponentView } from '../core/registry.ts';
import { ComponentView } from '../core/view.ts';
import type { Radar } from '../coord/radar.ts';
import { Circle, mergePath, Polygon, Polyline, Ring } from '../render/shapes.ts';
import { toArray } from '../util/util.ts';
import { AxisBuilder } from './axis/builder.ts';

class RadarView extends ComponentView {
  static type = 'radar';
  render(model: any, _ecModel: any, api: any) {
    const radar: Radar = model.coordinateSystem, axes = radar.getIndicatorAxes(), { cx, cy } = radar;
    const out: any[] = axes.map(axis => new AxisBuilder(axis.model, api, {
      axisName: axis.model.get('showName') ? axis.name : '', position: [cx, cy], rotation: axis.angle, labelDirection: -1, tickDirection: -1, nameDirection: 1,
    }).build().group);
    if (axes.length) out.push(...this.web(model, radar));
    this.paint(out, null);
  }
  private web(model: any, radar: Radar) {
    const axes = radar.getIndicatorAxes(), { cx, cy } = radar, lines: any[] = [], areas: any[] = [];
    if (model.get('shape') === 'circle') {
      const radii = axes[0].getTicksCoords().map(tick => tick.coord);
      radii.forEach((r, i) => {
        lines.push(new Circle({ shape: { cx, cy, r } }));
        if (i) areas.push(new Ring({ shape: { cx, cy, r0: radii[i - 1], r } }));
      });
    }
    else {
      const ticks = axes.map(axis => axis.getTicksCoords()), count = Math.min(...ticks.map(list => list.length));
      let inner: number[][] = [];
      for (let i = 0; i < count; i++) {
        const points = ticks.map((list, k) => radar.coordToPoint(list[i].coord, k));
        points.push(points[0].slice());
        lines.push(new Polyline({ shape: { points } }));
        // The innermost area reaches the centre only when the axes do.
        areas.push(new Polygon({ shape: { points: [...points, ...inner] } }));
        inner = points.slice().reverse();
      }
    }
    const paths = (part: string, style: string, shapes: any[], first: number, look: (color: any, base: any) => any) => {
      if (!model.get([part, 'show'])) return [];
      const styleModel = model.getModel([part, style]), colors = toArray(styleModel.get('color')), base = style === 'lineStyle' ? styleModel.getLineStyle() : styleModel.getAreaStyle();
      const groups = new Map<number, any[]>();
      shapes.forEach((shape, i) => {
        const at = (i + first + colors.length) % colors.length;
        if (!groups.has(at)) groups.set(at, []);
        groups.get(at).push(shape);
      });
      return Array.from(groups, ([at, list]) => mergePath(list, { style: { ...base, ...look(colors[at], base) }, silent: true }));
    };
    return [
      ...paths('splitArea', 'areaStyle', areas, model.get('shape') === 'circle' ? 0 : -1, fill => ({ stroke: 'none', fill })),
      ...paths('splitLine', 'lineStyle', lines, 0, stroke => ({ fill: 'none', stroke })),
    ];
  }
}
registerComponentView(RadarView);
