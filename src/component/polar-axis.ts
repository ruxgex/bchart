// Views of the axes around and out from the centre of a polar system, and pointers on them.
import { isArray, isObject } from '../util/util.ts';
import { matrix, vector } from '../render/geom.ts';
import { Arc, Circle, Line, mergePath, Ring, Sector } from '../render/shapes.ts';
import { Text } from '../render/text.ts';
import { Model } from '../model/model.ts';
import { textStyle } from '../label/style.ts';
import { registerComponentView } from '../core/registry.ts';
import { ecData } from '../core/states.ts';
import { ComponentView } from '../core/view.ts';
import { outerValue } from '../coord/axis.ts';
import type { AngleAxis, Polar, PolarAxis } from '../coord/polar.ts';
import { AxisBuilder, alignBeside, axisEventData, labelsAreSilent } from './axis/builder.ts';
import { pointerPlaces, shadowEnds } from './axis-pointer/view.ts';
import { axisMotion } from './cartesian-axis.ts';
import { itemTooltip } from './tooltip/config.ts';

const DEGREE = Math.PI / 180;

/** Merges shapes that take turns with a list of colours into one path per colour. */
function byColor(shapes: any[], option: any, style: (color: any) => any): any[] {
  const colors = isArray(option) ? option : [option];
  return colors.map((color, k) => ({ color, part: shapes.filter((_, i) => i % colors.length === k) })).filter(({ part }) => part.length)
    .map(({ color, part }) => mergePath(part, { style: style(color), silent: true }));
}
/** A closing tick at the same place as the first one is not needed. */
function withoutRepeat<T extends { coord: number }>(list: T[]): T[] {
  return list.length && Math.abs(Math.abs(list[0].coord - list[list.length - 1].coord) - 360) < 1e-4 ? list.slice(0, -1) : list;
}
/** Text around a circle grows away from it. */
function alignAround(point: number[], { cx, cy }: Polar, r: number) {
  const [x, y] = point;
  return { align: Math.abs(x - cx) / r < 0.3 ? 'center' : x > cx ? 'left' : 'right', verticalAlign: Math.abs(y - cy) / r < 0.3 ? 'middle' : y > cy ? 'top' : 'bottom' };
}

class AngleAxisView extends ComponentView {
  static type = 'angleAxis';
  render(model: any) {
    const axis: AngleAxis = model.axis;
    if (!axis || !model.get('show')) { this.paint([], null); return; }
    const { polar } = axis, { cx, cy } = polar, radii = polar.getRadiusAxis().getExtent(), inner = Math.min(...radii), rim = Math.max(...radii);
    const [from, to] = axis.getExtent(), ticks = withoutRepeat(axis.getTicksCoords({ breakTicks: 'none' })), minor = axis.getMinorTicksCoords().flat(), out: any[] = [];
    const on = (name: string) => model.get([name, 'show']) && !axis.scale.isBlank(), lineColor = model.get(['axisLine', 'lineStyle', 'color']);
    const ray = (a: number, b: number, coord: number) => {
      const [x1, y1] = polar.coordToPoint([Math.max(a, b), coord]), [x2, y2] = polar.coordToPoint([Math.min(a, b), coord]);
      return new Line({ shape: { x1, y1, x2, y2 } });
    };

    if (model.get(['axisLine', 'show'])) {
      const style = { ...model.getModel(['axisLine', 'lineStyle']).getLineStyle(), fill: null }, look = { style, z2: 1, silent: true };
      const arc = { cx, cy, r: rim, startAngle: -from * DEGREE, endAngle: -to * DEGREE, clockwise: axis.inverse };
      out.push(inner ? new Ring({ shape: { cx, cy, r: rim, r0: inner }, ...look }) : Math.abs(to - from) === 360 ? new Circle({ shape: { cx, cy, r: rim }, ...look }) : new Arc({ shape: arc, ...look }));
    }
    if (on('axisLabel')) out.push(...this.labels(model, axis, rim));
    const tickModel = model.getModel('axisTick'), minorModel = model.getModel('minorTick'), side = tickModel.get('inside') ? -1 : 1;
    if (on('axisTick')) out.push(mergePath(ticks.map(tick => ray(rim, rim + side * tickModel.get('length'), tick.coord)), { style: { stroke: lineColor, ...tickModel.getModel('lineStyle').getLineStyle() } }));
    if (on('minorTick') && minor.length) {
      out.push(mergePath(minor.map(tick => ray(rim, rim + side * minorModel.get('length'), tick.coord)), {
        style: { stroke: lineColor, ...tickModel.getLineStyle(), ...minorModel.getModel('lineStyle').getLineStyle() },
      }));
    }
    if (on('splitLine')) {
      const style = model.getModel(['splitLine', 'lineStyle']);
      out.push(...byColor(ticks.map(tick => ray(radii[0], radii[1], tick.coord)), style.get('color'), stroke => ({ ...style.getLineStyle(), stroke })));
    }
    if (on('minorSplitLine') && minor.length) {
      out.push(mergePath(minor.map(tick => ray(radii[0], radii[1], tick.coord)), { style: model.getModel(['minorSplitLine', 'lineStyle']).getLineStyle(), silent: true }));
    }
    if (on('splitArea') && ticks.length) {
      const style = model.getModel(['splitArea', 'areaStyle']), clockwise = model.get('clockwise');
      const sectors = ticks.map((tick, i) => new Sector({
        shape: { cx, cy, r0: inner, r: rim, startAngle: -tick.coord * DEGREE, endAngle: -(ticks[i + 1] || ticks[0]).coord * DEGREE, clockwise },
      }));
      out.push(...byColor(sectors, style.get('color'), fill => ({ ...style.getAreaStyle(), fill })));
    }
    this.paint(out, null);
  }
  private labels(model: any, axis: AngleAxis, rim: number) {
    const { polar, scale } = axis, common = model.getModel('axisLabel'), categories = model.getCategories(true), silent = labelsAreSilent(model);
    const list = axis.getViewLabels().filter(label => !label.tick.offInterval).map(label => ({ ...label, coord: axis.dataToCoord(outerValue(scale, label.tick)) }));
    return withoutRepeat(list).map(({ coord, tick, formattedLabel, rawLabel }, index) => {
      const own = categories?.[tick.value], look = isObject(own) && (own as any).textStyle ? new Model((own as any).textStyle, common, model.ecModel) : common;
      const at = polar.coordToPoint([rim + common.get('margin'), coord]);
      const label: any = new Text({
        silent,
        style: textStyle(look, {}, { x: at[0], y: at[1], fill: look.getTextColor() || model.get(['axisLine', 'lineStyle', 'color']), text: formattedLabel, ...alignAround(at, polar, rim) }),
      });
      itemTooltip(label, model, formattedLabel, null, { isTruncated: () => label.isTruncated, value: rawLabel, tickIndex: index });
      if (model.get('triggerEvent')) ecData(label).eventData = { ...axisEventData(model), targetType: 'axisLabel', value: rawLabel };
      return label;
    });
  }
}

class RadiusAxisView extends ComponentView {
  static type = 'radiusAxis';
  render(model: any, _ecModel: any, api: any) {
    const axis: PolarAxis = model.axis;
    if (!axis || !model.get('show')) { this.paint([], null); return; }
    const { polar } = axis, { cx, cy } = polar, [from, to] = polar.getAngleAxis().getExtent(), ticks = axis.getTicksCoords(), minor = axis.getMinorTicksCoords().flat();
    const { group } = new AxisBuilder(model, api, {
      position: [cx, cy], rotation: from * DEGREE, labelDirection: -1, tickDirection: -1, nameDirection: 1, labelRotate: model.get(['axisLabel', 'rotate']),
    }).build();
    const out = group.children(), on = (name: string) => model.get([name, 'show']) && !axis.scale.isBlank();
    group.removeAll();
    if (on('splitLine')) {
      const style = model.getModel(['splitLine', 'lineStyle']), whole = Math.abs(to - from) === 360, clockwise = polar.getAngleAxis().inverse;
      const rings = ticks.map(({ coord }) => whole ? new Circle({ shape: { cx, cy, r: Math.max(coord, 0) } })
        : new Arc({ shape: { cx, cy, r: Math.max(coord, 0), startAngle: -from * DEGREE, endAngle: -to * DEGREE, clockwise } }));
      out.push(...byColor(rings, style.get('color'), stroke => ({ ...style.getLineStyle(), stroke, fill: null })));
    }
    if (on('splitArea') && ticks.length) {
      const style = model.getModel(['splitArea', 'areaStyle']);
      const rings = ticks.slice(1).map(({ coord }, i) => new Sector({ shape: { cx, cy, r0: ticks[i].coord, r: coord, startAngle: 0, endAngle: Math.PI * 2 } }));
      out.push(...byColor(rings, style.get('color'), fill => ({ ...style.getAreaStyle(), fill })));
    }
    if (on('minorSplitLine') && minor.length) {
      out.push(mergePath(minor.map(({ coord }) => new Circle({ shape: { cx, cy, r: coord } })), { style: { fill: null, ...model.getModel(['minorSplitLine', 'lineStyle']).getLineStyle() }, silent: true }));
    }
    this.paint(out, axisMotion(model));
  }
}
registerComponentView(AngleAxisView);
registerComponentView(RadiusAxisView);
registerComponentView(class extends ComponentView { static type = 'polar'; });

pointerPlaces.polar = (axisModel, value) => {
  const { axis } = axisModel, polar: Polar = axis.polar, { cx, cy } = polar, coord = axis.dataToCoord(value), other = polar.getOtherAxis(axis).getExtent();
  const angular = axis.dim === 'angle';
  return {
    threshold: angular ? Math.PI / 18 : undefined,
    line() {
      if (!angular) return new Circle({ shape: { cx, cy, r: coord } });
      const [x1, y1] = polar.coordToPoint([other[0], coord]), [x2, y2] = polar.coordToPoint([other[1], coord]);
      return new Line({ shape: { x1, y1, x2, y2 } });
    },
    shadow(width) {
      if (angular) return new Sector({ shape: { cx, cy, r0: other[0], r: other[1], startAngle: (-coord - width / 2) * DEGREE, endAngle: (-coord + width / 2) * DEGREE, clockwise: true } });
      const [r0, r] = shadowEnds(coord, axis.getExtent(), width);
      return new Sector({ shape: { cx, cy, r0, r, startAngle: 0, endAngle: Math.PI * 2, clockwise: true } });
    },
    label(margin) {
      if (angular) {
        const r = polar.getRadiusAxis().getExtent()[1], position = polar.coordToPoint([r + margin, coord]);
        return { position, ...alignAround(position, polar, r) };
      }
      const angle = polar.getAngleAxis().getExtent()[0] * DEGREE, m = matrix.rotate([], matrix.create(), angle);
      m[4] += cx;
      m[5] += cy;
      const { align, verticalAlign } = alignBeside(angle, (axisModel.get(['axisLabel', 'rotate']) || 0) * DEGREE, -1);
      return { position: vector.applyTransform([], [coord, -margin], m), align, verticalAlign };
    },
  };
};
