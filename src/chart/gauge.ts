// Gauges: a scale along an arc, with pointers or progress bars.
import { isFunction, isNumber, isString } from '../util/util.ts';
import { linearMap, parsePercent, round } from '../util/number.ts';
import { registerModel } from '../model/component.ts';
import { createSimpleData, SeriesModel } from '../model/series.ts';
import { registerChartView } from '../core/registry.ts';
import { ecData, enableHover, stateStyles } from '../core/states.ts';
import { ChartView } from '../core/view.ts';
import { Group, Path } from '../render/element.ts';
import { normalizeArc } from '../render/path.ts';
import { Line, registerShape, Sausage, Sector } from '../render/shapes.ts';
import { createSymbol } from '../render/symbol.ts';
import { Text } from '../render/text.ts';
import { setValueAnimation, textStyle } from '../label/style.ts';

const { PI, cos, sin } = Math;

export class GaugeSeriesModel extends SeriesModel {
  static type = 'series.gauge';
  getInitialData() { return createSimpleData(this, ['value']); }
}

class Needle extends Path {
  getDefaultShape() { return { angle: 0, width: 10, r: 10, x: 0, y: 0 }; }
  buildPath(ctx: any, { angle, width, r, x, y }: any) {
    const back = width * (width >= r / 3 ? 1 : 2), dx = cos(angle), dy = sin(angle), start = [x - dx * back, y - dy * back];
    ctx.moveTo(start[0], start[1]);
    ctx.lineTo(x + dy * width, y - dx * width);
    ctx.lineTo(x + dx * r, y + dy * r);
    ctx.lineTo(x - dy * width, y + dx * width);
    ctx.lineTo(start[0], start[1]);
  }
}
Needle.prototype.type = 'pointer';
registerShape('pointer', Needle);

const format = (value: number, formatter: any): string => {
  const text = value == null ? '' : `${value}`;
  return isString(formatter) ? formatter.replace('{value}', () => text) : isFunction(formatter) ? formatter(value) : text;
};

interface Dial { cx: number; cy: number; r: number; from: number; to: number; clockwise: boolean; line: number; min: number; max: number; colorAt: (share: number) => any }

class GaugeView extends ChartView {
  static type = 'gauge';
  private round = 0;
  render(series: any, _ecModel: any, api: any) {
    const [x, y] = series.get('center'), width = api.getWidth(), height = api.getHeight(), clockwise = series.get('clockwise');
    const [from, to] = normalizeArc(-series.get('startAngle') / 180 * PI, -series.get('endAngle') / 180 * PI, !clockwise);
    const lineModel = series.getModel(['axisLine', 'lineStyle']), stops: [number, any][] = lineModel.get('color');
    const dial: Dial = {
      cx: parsePercent(x, width), cy: parsePercent(y, height), r: parsePercent(series.get('radius'), Math.min(width, height) / 2),
      from, to, clockwise, line: lineModel.get('width'), min: +series.get('min'), max: +series.get('max'),
      colorAt: share => (stops.find(([end]) => share <= 0 || end >= share) || stops[stops.length - 1])[1],
    };
    // The scale is replaced at once; what shows values keeps moving.
    const scale: any = new Group();
    scale.key = `scale_${this.round++}`;
    scale.leave = null;
    if (series.get(['axisLine', 'show'])) {
      const Shape = series.get(['axisLine', 'roundCap']) ? Sausage : Sector, style = lineModel.getLineStyle(['color', 'width']);
      let begin = from;
      const arcs = stops.map(([share, fill]) => {
        const end = from + (to - from) * Math.min(Math.max(share, 0), 1);
        const arc = new Shape({ shape: { startAngle: begin, endAngle: end, cx: dial.cx, cy: dial.cy, clockwise, r0: dial.r - dial.line, r: dial.r }, silent: true, style: { fill, ...style } });
        begin = end;
        return arc;
      });
      for (const arc of arcs.reverse()) scale.add(arc);
    }
    this.ticks(series, dial, scale);
    this.paint([scale, ...this.texts(series, dial), ...this.anchor(series, dial), ...this.values(series, dial)]);
  }

  private ticks(series: any, { cx, cy, r, from, to, line, min, max, colorAt }: Dial, group: any) {
    const splitModel = series.getModel('splitLine'), tickModel = series.getModel('axisTick'), labelModel = series.getModel('axisLabel');
    const count = series.get('splitNumber'), parts = tickModel.get('splitNumber'), step = (to - from) / count;
    const splitLength = parsePercent(splitModel.get('length'), r), tickLength = parsePercent(tickModel.get('length'), r), gap = splitModel.get('distance');
    const splitStyle = splitModel.getModel('lineStyle').getLineStyle(), tickStyle = tickModel.getModel('lineStyle').getLineStyle();
    const mark = (angle: number, distance: number, length: number, style: any, share: number) => {
      const ux = cos(angle), uy = sin(angle), start = r - (distance ? distance + line : line);
      group.add(new Line({
        shape: { x1: ux * start + cx, y1: uy * start + cy, x2: ux * (start - length) + cx, y2: uy * (start - length) + cy },
        style: style.stroke === 'auto' ? { ...style, stroke: colorAt(share) } : style, silent: true,
      }));
    };
    let angle = from;
    for (let i = 0; i <= count; i++) {
      const ux = cos(angle), uy = sin(angle);
      if (splitModel.get('show')) mark(angle, gap, splitLength, splitStyle, i / count);
      if (labelModel.get('show')) {
        const at = r - splitLength - (labelModel.get('distance') + gap), x = ux * at + cx, y = uy * at + cy, rotate = labelModel.get('rotate');
        let turn = 0;
        if (rotate === 'radial') { turn = -angle + 2 * PI; if (turn > PI / 2) turn += PI; }
        else if (rotate === 'tangential') turn = -angle - PI / 2;
        else if (isNumber(rotate)) turn = rotate * PI / 180;
        const text = format(round(i * (max - min) / count + min, 14), labelModel.get('formatter'));
        const placed = turn ? { align: 'center', verticalAlign: 'middle' }
          : { align: ux < -0.4 ? 'left' : ux > 0.4 ? 'right' : 'center', verticalAlign: uy < -0.8 ? 'top' : uy > 0.8 ? 'bottom' : 'middle' };
        group.add(new Text({ style: textStyle(labelModel, { inheritColor: colorAt(i / count) }, { text, x, y, ...placed }), silent: true, originX: x, originY: y, rotation: turn }));
      }
      if (tickModel.get('show') && i !== count) for (let j = 0; j <= parts; j++) mark(angle + step / parts * j, tickModel.get('distance'), tickLength, tickStyle, (i + j / parts) / count);
      angle += step;
    }
  }

  private texts(series: any, { cx, cy, r, min, max, colorAt }: Dial): any[] {
    const data = series.getData(), dim = data.mapDimension('value'), z2 = series.get(['pointer', 'showAbove']) ? 0 : 2, progress = series.get(['progress', 'show']), out: any[] = [], keys = data.keys();
    for (let i = 0; i < data.count(); i++) {
      const model = data.getItemModel(i), value = data.get(dim, i), color = colorAt(linearMap(value, [min, max], [0, 1], true));
      const put = (name: string, inheritColor: any, style: (model: any) => any) => {
        const own = model.getModel(name);
        if (!own.get('show')) return null;
        const [dx, dy] = own.get('offsetCenter');
        const el: any = new Text({ z2, silent: true, style: textStyle(own, { inheritColor }, { x: cx + parsePercent(dx, r), y: cy + parsePercent(dy, r), align: 'center', verticalAlign: 'middle', ...style(own) }) });
        el.key = `${name}_${keys[i]}`;
        el.leave = null;
        out.push(el);
        return { el, own };
      };
      put('title', color, () => ({ text: data.getName(i) }));
      const detail = put('detail', progress ? data.getItemVisual(i, 'style').fill : color, own => {
        const size = (name: string) => { const length = parsePercent(own.get(name), r); return isNaN(length) ? null : length; };
        return { text: format(value, own.get('formatter')), width: size('width'), height: size('height') };
      });
      if (detail) setValueAnimation(detail.el, { normal: detail.own }, value, {}, data, shown => format(shown, detail.own.get('formatter')));
    }
    return out;
  }

  private anchor(series: any, { cx, cy, r }: Dial): any[] {
    const model = series.getModel('anchor');
    if (!model.get('show')) return [];
    const size = model.get('size'), [dx, dy] = model.get('offsetCenter');
    const el: any = createSymbol(model.get('icon'), cx - size / 2 + parsePercent(dx, r), cy - size / 2 + parsePercent(dy, r), size, size, null, model.get('keepAspect'));
    el.z2 = model.get('showAbove') ? 1 : 0;
    el.setStyle(model.getModel('itemStyle').getItemStyle());
    el.key = 'anchor';
    el.leave = null;
    return [el];
  }

  /** Pointers and progress bars. */
  private values(series: any, { cx, cy, r, from, to, clockwise, line, min, max, colorAt }: Dial): any[] {
    const data = series.getData(), dim = data.mapDimension('value'), keys = data.keys(), out: any[] = [];
    const progress = series.getModel('progress'), withPointer = series.get(['pointer', 'show']), withProgress = progress.get('show'), icon = series.get(['pointer', 'icon']);
    for (let i = 0; i < data.count(); i++) {
      const model = data.getItemModel(i), value = +data.get(dim, i), look = data.getItemVisual(i, 'style'), emphasis = model.getModel('emphasis');
      const dress = (el: any, name: string) => {
        if (el.type === 'image') el.useStyle({ ...el.style, ...look });
        else {
          el.useStyle(look);
          if (name === 'pointer' && el.type !== 'pointer') el.setColor(look.fill);
        }
        el.setStyle(model.getModel([name, 'itemStyle']).getItemStyle());
        if (el.style.fill === 'auto') el.setStyle('fill', colorAt(linearMap(value, [min, max], [0, 1], true)));
        el.z2EmphasisLift = 0;
        el.key = `${name}_${keys[i]}`;
        el.leave = null;
        el.buildStates = () => stateStyles(el, model);
        enableHover(el, emphasis.get('focus'), emphasis.get('blurScope'), emphasis.get('disabled'));
        out.push(el);
      };
      let pointer: any, bar: any;
      if (withPointer) {
        const own = model.getModel('pointer'), width = parsePercent(own.get('width'), r), length = parsePercent(own.get('length'), r);
        const [x, y] = own.get('offsetCenter').map((offset: any) => parsePercent(offset, r));
        pointer = icon ? createSymbol(icon, x - width / 2, y - length, width, length, null, own.get('keepAspect')) : new Needle({ shape: { angle: -PI / 2, width, r: length, x, y } });
        pointer.attr({ x: cx, y: cy, rotation: -((isNaN(value) ? from : linearMap(value, [min, max], [from, to], true)) + PI / 2) });
        pointer.enter = { rotation: -(from + PI / 2) };
        dress(pointer, 'pointer');
        data.setItemGraphicEl(i, pointer);
      }
      if (withProgress) {
        const overlap = progress.get('overlap'), width = overlap ? progress.get('width') : line / data.count(), outer = overlap ? r : r - i * width;
        bar = new (progress.get('roundCap') ? Sausage : Sector)({
          shape: { startAngle: from, endAngle: linearMap(value, [min, max], [from, to], progress.get('clip')), cx, cy, clockwise, r0: outer - width, r: outer },
        });
        if (overlap) bar.z2 = linearMap(value, [min, max], [100, 0], true);
        bar.enter = { shape: { endAngle: from } };
        // A selected arc must not cover the dials drawn on top of it.
        bar.z2SelectLift = 0;
        dress(bar, 'progress');
        if (!pointer) data.setItemGraphicEl(i, bar);
        else Object.assign(ecData(bar), ecData(pointer));
      }
    }
    return out;
  }
}
registerModel(GaugeSeriesModel);
registerChartView(GaugeView);
