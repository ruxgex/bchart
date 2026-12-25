// Lines across parallel axes, one per item.
import { numericToNumber } from '../util/number.ts';
import { registerModel } from '../model/component.ts';
import { createSeriesData, SeriesModel } from '../model/series.ts';
import { registerChartView, registerVisual } from '../core/registry.ts';
import { enableHover, stateStyles } from '../core/states.ts';
import { ChartView } from '../core/view.ts';
import type { ActiveState, Parallel } from '../coord/parallel.ts';
import { Group } from '../render/element.ts';
import { Polyline, Rect } from '../render/shapes.ts';
import { uncover } from './helper/clip.ts';
import { isCrowd, joinCrowd, type Crowd } from './helper/crowd.ts';
import { buildStrands, type Lines } from './helper/strands.ts';

class ParallelSeriesModel extends SeriesModel {
  static type = 'series.parallel';
  static dependencies = ['parallel'];
  getInitialData() {
    return createSeriesData(null, this, { useEncodeDefaulter: () => {
      const system = this.ecModel.getComponent('parallel', this.get('parallelIndex'));
      return system && Object.fromEntries(system.dimensions.map((dim: string) => [dim, +dim.slice(3)]));
    } });
  }
  getRawIndicesByActiveState(wanted: ActiveState): number[] {
    const data = this.getData(), out: number[] = [];
    (this.coordinateSystem as any as Parallel).eachActiveState(data, (state, i) => { if (state === wanted) out.push(data.getRawIndex(i)); });
    return out;
  }
}
Object.assign(ParallelSeriesModel.prototype, { visualStyleAccessPath: 'lineStyle', visualDrawType: 'stroke' });
registerModel(ParallelSeriesModel);

/** Series at least this long get their opacities in one list, not as an object for every item. */
const LONG = 1000;
registerVisual({
  seriesType: 'parallel',
  reset(series: any) {
    const data = series.getData(), system = series.coordinateSystem as Parallel, opacity: Record<ActiveState, number> = { normal: series.get(['lineStyle', 'opacity']), active: series.get('activeOpacity'), inactive: series.get('inactiveOpacity') };
    if (data.count() >= LONG && !data.hasItemOption && !data.ownVisuals().length) {
      if (!system.hasAxisBrushed()) data.setVisual('style', { ...data.getVisual('style'), opacity: opacity.normal });
      else {
        const list = new Float32Array(data.count());
        system.eachActiveState(data, (state, i) => { list[i] = opacity[state] ?? 1; });
        data.bulk = { ...data.bulk, opacity: list };
      }
      return;
    }
    system.eachActiveState(data, (state, i) => {
      const own = state === 'normal' && data.hasOwn(i, ['lineStyle']) ? data.getItemModel(i).get(['lineStyle', 'opacity'], true) : null;
      data.ensureUniqueItemVisual(i, 'style').opacity = own ?? opacity[state];
    });
  },
});

/** The points of all lines. Values that are missing are passed over. */
function linesOf(series: ParallelSeriesModel): Lines {
  const data = series.getData(), system = series.coordinateSystem as any as Parallel, n = data.count(), starts = new Uint32Array(n + 1);
  const columns = system.dimensions.map(dim => ({ dim, from: data.mapDimension(dim), axis: system.getAxis(dim) })).filter(({ from }) => from != null).map(({ dim, from, axis }) => {
    const [x, y] = system.axisCoordToPoint(0, dim), [ux, uy] = system.axisCoordToPoint(1, dim), category = axis.type === 'category', plain = category ? null : axis.coefficients();
    return { values: data.column(from), axis, category, plain, x, y, dx: ux - x, dy: uy - y };
  });
  const points = new Float32Array(n * columns.length * 2);
  let k = 0;
  for (let i = 0; i < n; i++) {
    const raw = data.getRawIndex(i);
    for (const { values, axis, category, plain, x, y, dx, dy } of columns) {
      const value = values.view[raw];
      if (value == null || (value !== value && !category)) continue;
      const at = plain ? (plain.log ? Math.log(value) : value) * plain.slope + plain.offset : axis.dataToCoord(value);
      points[k++] = x + dx * at;
      points[k++] = y + dy * at;
    }
    starts[i + 1] = k / 2;
  }
  return { points: points.subarray(0, k), starts };
}

class ParallelView extends ChartView {
  static type = 'parallel';
  /** Long series are drawn as one. */
  crowd: Crowd;
  render(series: ParallelSeriesModel, _ecModel: any, api: any) {
    const data = series.getData(), system = series.coordinateSystem as any as Parallel, keys = data.keys(), smooth = series.get('smooth', true), curve = smooth === true ? 0.3 : numericToNumber(smooth) || 0;
    const { points, starts } = linesOf(series);
    const line = (i: number) => {
      const own: number[][] = [];
      for (let k = starts[i]; k < starts[i + 1]; k++) own.push([points[k * 2], points[k * 2 + 1]]);
      const el: any = new Polyline({ shape: { points: own, smooth: curve }, z2: 10 }), model = data.getItemModel(i), emphasis = model.getModel('emphasis');
      el.useStyle({ ...data.getItemVisual(i, 'style'), fill: null });
      el.buildStates = () => { stateStyles(el, model, 'lineStyle'); };
      enableHover(el, emphasis.get('focus'), emphasis.get('blurScope'), emphasis.get('disabled'));
      return el;
    };
    if (isCrowd(series, api)) {
      const emphasis = series.getModel('emphasis'), styleOf = (state: string) => series.getModel([state, 'lineStyle']).getLineStyle();
      const strands = buildStrands(series, { points, starts }, {
        make: line, smooth: curve, focus: emphasis.get('focus'), blurScope: emphasis.get('blurScope'), disabled: emphasis.get('disabled'),
        states: () => ({ emphasis: styleOf('emphasis'), blur: styleOf('blur'), select: styleOf('select') }),
      }, 10);
      this.paint(strands, null);
      joinCrowd(this, strands[0]);
      return;
    }
    const lines: any = new Group();
    lines.key = 'lines';
    for (let i = 0; i < data.count(); i++) {
      const el = line(i);
      el.key = keys[i];
      el.leave = null;
      data.setItemGraphicEl(i, el);
      lines.add(el);
    }
    // The lines are uncovered along the axes when they first appear.
    lines.enter = (config: any) => {
      const { x, y, width, height } = system.getRect(), thick = series.get(['lineStyle', 'width']) || 0;
      const clip = new Rect({ shape: { x: x - thick, y: y - thick, width: width + thick * 2, height: height + thick * 2 } });
      uncover(lines, clip, { [system.model.get('layout') === 'horizontal' ? 'width' : 'height']: 0 }, config);
    };
    this.paint([lines]);
    joinCrowd(this, null);
  }
  remove() {
    this.crowd = null;
    this.paint([], null);
  }
}
registerChartView(ParallelView);
