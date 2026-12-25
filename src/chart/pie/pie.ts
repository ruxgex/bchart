// Pie, doughnut and rose charts.
import { getPercentSeats } from '../../util/number.ts';
import { registerModel } from '../../model/component.ts';
import { defaultEmphasis } from '../../model/compat.ts';
import { createNamedData, SeriesModel } from '../../model/series.ts';
import { registerChartView, registerProcessor } from '../../core/registry.ts';
import { enableHover, stateStyles } from '../../core/states.ts';
import { ChartView } from '../../core/view.ts';
import { animationConfig } from '../../core/motion.ts';
import { filterItemsByLegend, LegendItems } from '../../processor/basic.ts';
import { Sector } from '../../render/shapes.ts';
import { labelModels, setLabel } from '../../label/style.ts';
import { setGuideLine } from '../../label/line.ts';
import { sectorRadius } from '../../label/sector.ts';
import { sharing } from '../helper/sharing.ts';
import { layoutPieLabels } from './labels.ts';
import './layout.ts';

const seats = new WeakMap<any, number[]>();

export class PieSeriesModel extends SeriesModel {
  static type = 'series.pie';
  legendVisualProvider = new LegendItems(() => this.getData(), () => this.getRawData());

  init(option: any, parent: any, ecModel: any) {
    super.init(option, parent, ecModel);
    // Lines only make sense where there are labels.
    defaultEmphasis(option, 'labelLine', ['show']);
    const { labelLine, label, emphasis } = option;
    labelLine.show = labelLine.show && label.show;
    emphasis.labelLine.show = emphasis.labelLine.show && emphasis.label.show;
  }
  getInitialData() { return createNamedData(this); }
  getDataParams(dataIndex: number, dataType?: string) {
    const data = this.getData(), params = super.getDataParams(dataIndex, dataType);
    if (!seats.has(data)) seats.set(data, getPercentSeats(data.mapArray(data.mapDimension('value'), (value: number) => value), this.get('percentPrecision')));
    params.percent = seats.get(data)[dataIndex] || 0;
    params.$vars.push('percent');
    return params;
  }
}

class PieView extends ChartView {
  static type = 'pie';
  ignoreLabelLineUpdate = true;
  private round = 0;
  private started = false;

  render(series: any) {
    const data = series.getData(), out: any[] = [], keys = data.keys(), scopeOf = sharing(data, ['label', 'labelLine', 'itemStyle', 'emphasis', 'blur', 'select', 'cursor'], sliceScope);
    // Every update then looks like the first one.
    const again = series.get('animationTypeUpdate') === 'expansion';
    if (again) this.round++;
    let first: number;
    if (!this.started) for (let i = 0; i < data.count() && !(first === first && first != null); i++) first = data.getItemLayout(i).startAngle;

    if (!data.count() && series.get('showEmptyCircle')) {
      const { cx, cy, r, r0, startAngle, endAngle, clockwise } = data.getLayout(), el = new Sector({ shape: { cx, cy, r, r0, startAngle, endAngle, clockwise } });
      el.useStyle(series.getModel('emptyCircleStyle').getItemStyle());
      el.key = 'empty';
      el.leave = null;
      out.push(el);
    }
    for (let i = 0; i < data.count(); i++) {
      const el = slice(series, data, i, scopeOf(i), first);
      el.key = again ? `${this.round}_${keys[i]}` : keys[i];
      if (again) el.leave = null;
      data.setItemGraphicEl(i, el);
      out.push(el);
    }
    layoutPieLabels(series);
    for (const el of out) if (el.away) followSlice(el);
    this.paint(out);
    this.started = !again;
  }
  remove() { this.started = false; this.paint([]); }
  containPoint(point: number[], series: any) {
    const layout = series.getData().getItemLayout(0);
    if (!layout) return undefined;
    const radius = Math.hypot(point[0] - layout.cx, point[1] - layout.cy);
    return radius <= layout.r && radius >= layout.r0;
  }
}

/** Labels and lines move out together with a selected slice. */
function followSlice(el: any) {
  const label = el.getTextContent(), line = el.getTextGuideLine(), [dx, dy] = el.away;
  const follow = (part: any, x: number, y: number) => {
    const build = part.buildStates, place = () => Object.assign(part.ensureState('select'), { x: x + dx, y: y + dy });
    if (build) part.buildStates = () => { build(); place(); };
    else place();
  };
  if (label) follow(label, label.x, label.y);
  if (line) follow(line, 0, 0);
}

const sliceScope = (model: any) => ({ model, labels: labelModels(model), lines: labelModels(model, 'labelLine'), emphasis: model.getModel('emphasis') });

function slice(series: any, data: any, i: number, { model, labels, lines, emphasis }: ReturnType<typeof sliceScope>, first: number) {
  const { cx, cy, r, r0, startAngle, endAngle, clockwise } = data.getItemLayout(i), radii = (look: any) => sectorRadius(look.getModel('itemStyle'), { r, r0 });
  const el: any = new Sector({ shape: { cx, cy, r, r0, startAngle, endAngle, clockwise, cornerRadius: radii(model) || 0 }, z2: 2 });
  const style = data.getItemVisual(i, 'style'), cursor = model.getShallow('cursor');
  el.useStyle(style);
  if (cursor) el.cursor = cursor;
  if (isNaN(startAngle)) { el.ignore = true; return el; }
  el.enter = series.getShallow('animationType') === 'scale' ? { shape: { r: r0 } }
    : first != null ? { shape: { startAngle: first, endAngle: first } }
    // A slice that joins the others unfolds at the pace of their update.
    : () => { const config = animationConfig('update', series, i); if (config?.duration > 0) el.animateFrom({ shape: { endAngle: startAngle } }, { ...config, setToFinal: true }); };

  const middle = (startAngle + endAngle) / 2, offset = series.get('selectedOffset'), dx = Math.cos(middle) * offset, dy = Math.sin(middle) * offset;
  el.away = [dx, dy];
  const shapeOf = (look: any, own?: any) => { const cornerRadius = radii(look); return cornerRadius ? { ...own, cornerRadius } : own; };
  el.buildStates = () => {
    stateStyles(el, model);
    const { states } = el;
    states.emphasis.shape = shapeOf(emphasis, { r: r + (emphasis.get('scale') ? emphasis.get('scaleSize') || 0 : 0) });
    Object.assign(states.select, { x: dx, y: dy, shape: shapeOf(model.getModel('select')) });
    states.blur.shape = shapeOf(model.getModel('blur'));
  };
  setLabel(el, labels, {
    labelFetcher: series, labelDataIndex: i, inheritColor: style?.fill, defaultOpacity: style?.opacity, defaultText: () => series.getFormattedLabel(i, 'normal') || data.getName(i),
  });
  const label = el.getTextContent();
  if (label) {
    el.setTextConfig({ position: null, rotation: null });
    label.z2 = 10;
    const position = model.get(['label', 'position']);
    if (position === 'outside' || position === 'outer') setGuideLine(el, lines, { stroke: style?.fill });
  }
  enableHover(el, emphasis.get('focus'), emphasis.get('blurScope'), emphasis.get('disabled'));
  return el;
}

registerModel(PieSeriesModel);
registerChartView(PieView);
filterItemsByLegend('pie');
registerProcessor({
  seriesType: 'pie',
  reset(series: any) {
    const data = series.getData(), dim = data.mapDimension('value');
    data.filterSelf((i: number) => !(data.get(dim, i) < 0));
  },
});
