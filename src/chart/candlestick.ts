// Candlesticks: opening, closing, lowest and highest value of a period.
import { extend, isArray } from '../util/util.ts';
import { parsePercent } from '../util/number.ts';
import { registerModel } from '../model/component.ts';
import { bandWidth } from '../coord/axis.ts';
import { PRIORITY, registerChartView, registerLayout, registerPreprocessor, registerVisual } from '../core/registry.ts';
import { stateStyles } from '../core/states.ts';
import { Path } from '../render/element.ts';
import { subPixelOptimize } from '../render/geom.ts';
import { core, scratch } from '../wasm/core.ts';
import { BoxSeriesModel, BoxView, type BoxLayout } from './helper/box.ts';
import { gridClip } from './helper/clip.ts';

export class CandlestickSeriesModel extends BoxSeriesModel {
  static type = 'series.candlestick';
  getShadowDim() { return 'open'; }
  brushSelector(dataIndex: number, data: any, selectors: any) {
    const layout = data.getItemLayout(dataIndex);
    return !!layout?.brushRect && selectors.rect(layout.brushRect);
  }
  isLarge() { return !!this.get('large') && this.getData().count() >= this.get('largeThreshold'); }
}
CandlestickSeriesModel.prototype.valueNames = ['open', 'close', 'lowest', 'highest'];

/** 1 for rising, -1 for falling, 0 for unchanged when that has a colour of its own. */
type Sign = -1 | 0 | 1;
interface CandleLayout extends BoxLayout { sign: Sign; brushRect: any }

const fillOf = (sign: Sign, model: any) => model.get(['itemStyle', sign > 0 ? 'color' : 'color0']);
const borderOf = (sign: Sign, model: any) => model.get(['itemStyle', sign === 0 ? 'borderColorDoji' : sign > 0 ? 'borderColor' : 'borderColor0']);

/** Unchanged periods look like the closing value compared with the one before. */
function signOf(open: number, close: number, before: number, doji: boolean): Sign {
  if (open !== close) return open > close ? -1 : 1;
  return doji ? 0 : before > close ? -1 : 1;
}

function candleWidth(series: any): number {
  const band = bandWidth(series.getBaseAxis(), 'candlestick', 1).w, width = series.get('barWidth');
  if (width != null) return parsePercent(width, band);
  return Math.max(Math.min(band / 2, parsePercent(series.get('barMaxWidth') ?? band, band)), parsePercent(series.get('barMinWidth') ?? 1, band));
}

registerLayout(PRIORITY.VISUAL.LAYOUT, {
  seriesType: 'candlestick',
  reset(series: CandlestickSeriesModel) {
    const data = series.getData(), system = series.coordinateSystem, width = candleWidth(series), upright = series.getWhiskerBoxesLayout() === 'horizontal';
    data.setLayout({ candleWidth: width, isSimpleBox: width <= 1.3, large: series.isLarge() });
    const [c, v] = upright ? [0, 1] : [1, 0], at = data.mapDimension(upright ? 'x' : 'y'), dims = data.mapDimensionsAll(upright ? 'y' : 'x');
    if (at == null || dims.length < 4 || data.getLayout('large')) return;
    const place = (value: number, base: number): number[] => isNaN(value) || isNaN(base) ? [NaN, NaN] : system.dataToPoint(upright ? [base, value] : [value, base]);
    const crisp = (point: number[]) => { point[c] = subPixelOptimize(point[c], 1); return point; };
    const side = (point: number[], sign: number) => { const out = point.slice(); out[c] = subPixelOptimize(point[c] + sign * width / 2, 1, sign < 0); return out; };
    for (let i = 0; i < data.count(); i++) {
      const base = data.get(at, i), [open, close, low, high] = dims.map((dim: string) => data.get(dim, i));
      const bottom = place(Math.min(open, close), base), top = place(Math.max(open, close), base), lowest = place(low, base), highest = place(high, base);
      const corner = [lowest[0], lowest[1]];
      corner[c] -= width / 2;
      const sign = signOf(open, close, i > 0 ? data.get(dims[1], i - 1) : NaN, !!data.getItemModel(i).get(['itemStyle', 'borderColorDoji']));
      const layout: CandleLayout = {
        sign, baseline: open > close ? top[v] : bottom[v],
        brushRect: { x: corner[0], y: corner[1], width: upright ? width : highest[0] - lowest[0], height: upright ? highest[1] - lowest[1] : width },
        ends: [side(top, -1), side(top, 1), side(bottom, 1), side(bottom, -1), crisp(highest), crisp(top.slice()), crisp(lowest), crisp(bottom.slice())],
      };
      data.setItemLayout(i, layout);
    }
  },
});

registerVisual({
  seriesType: 'candlestick',
  reset(series: CandlestickSeriesModel) {
    const data = series.getData();
    if (data.getLayout('large')) return;
    for (let i = 0; i < data.count(); i++) {
      const sign = data.getItemLayout(i)?.sign;
      if (sign === undefined) continue;
      const item = data.getItemModel(i), style = item.getModel('itemStyle').getItemStyle();
      style.fill = fillOf(sign, item);
      style.stroke = borderOf(sign, item) || style.fill;
      extend(data.ensureUniqueItemVisual(i, 'style'), style);
    }
  },
});

class Candle extends Path {
  /** Too narrow for a body: only the line from the lowest to the highest value is drawn. */
  thin = false;
  buildPath(ctx: any, { points: p }: any) {
    if (this.thin) {
      ctx.moveTo(p[4][0], p[4][1]);
      ctx.lineTo(p[6][0], p[6][1]);
      return;
    }
    ctx.moveTo(p[0][0], p[0][1]);
    for (const i of [1, 2, 3]) ctx.lineTo(p[i][0], p[i][1]);
    ctx.closePath();
    for (const i of [4, 6]) {
      ctx.moveTo(p[i][0], p[i][1]);
      ctx.lineTo(p[i + 1][0], p[i + 1][1]);
    }
  }
}
Object.assign(Candle.prototype, { type: 'normalCandlestickBox' });

/** Upright lines of one colour: `[x, from, to]` for each. */
class Wicks extends Path {
  buildPath(ctx: any, { lines }: any) {
    for (let i = 0; i < lines.length; i += 3) {
      ctx.moveTo(lines[i], lines[i + 1]);
      ctx.lineTo(lines[i], lines[i + 2]);
    }
  }
}
Object.assign(Wicks.prototype, { type: 'largeCandlestickBox' });

/**
 * The lines of a long series by colour. As soon as there are more items than pixels, those in the same
 * column of pixels become one candle: the core folds them, so the picture costs the same however long the series is.
 */
function wicks(series: CandlestickSeriesModel, api: any): Map<Sign, number[]> {
  const data = series.getData(), system = series.coordinateSystem, doji = !!series.get(['itemStyle', 'borderColorDoji']);
  const out = new Map<Sign, number[]>([[1, []], [-1, []], [0, []]]);
  const at = data.mapDimension('x'), dims = data.mapDimensionsAll('y');
  if (at == null || dims.length < 4) return out;
  const xs = data.column(at), values = dims.slice(0, 4).map((dim: string) => data.column(dim)), n = data.count();
  const x = system.getAxis('x').globalCoefficients(), y = system.getAxis('y').globalCoefficients(), area = system.getArea(), ratio = api.getDevicePixelRatio();
  const columns = Math.ceil(area.width * ratio), from = data.contiguous;
  if (x && y && !x.log && n > columns && from >= 0 && core()) {
    scratch(alloc => {
      const buffers = [xs, ...values].map((column: any) => column.wasm()), folded = alloc('f64', columns * 4);
      const range = buffers.flatMap((buffer: any) => [buffer.ptr + from * 8, n]);
      core().bc_candle_columns(...range, x.slope * ratio, (x.offset - area.x) * ratio, folded.ptr, folded.len);
      const f = folded.view, pixel = (value: number) => (y.log ? Math.log(value) : value) * y.slope + y.offset;
      let before = NaN;
      for (let i = 0; i < columns; i++) {
        const [open, close, low, high] = [f[i * 4], f[i * 4 + 1], f[i * 4 + 2], f[i * 4 + 3]];
        if (isNaN(low) || isNaN(high)) continue;
        out.get(signOf(open, close, before, doji)).push(area.x + (i + 0.5) / ratio, pixel(low), pixel(high));
        before = close;
      }
    });
    return out;
  }
  const [open, close, low, high] = values.map((column: any) => column.view), position = xs.view;
  for (let i = 0; i < n; i++) {
    const raw = data.getRawIndex(i);
    if (isNaN(position[raw]) || isNaN(low[raw]) || isNaN(high[raw])) continue;
    const bottom = system.dataToPoint([position[raw], low[raw]]), top = system.dataToPoint([position[raw], high[raw]]);
    out.get(signOf(open[raw], close[raw], i > 0 ? close[data.getRawIndex(i - 1)] : NaN, doji)).push(bottom[0], bottom[1], top[1]);
  }
  return out;
}

class CandlestickView extends BoxView {
  static type = 'candlestick';
  render(series: CandlestickSeriesModel, _ecModel: any, api: any) {
    if (!series.getData().getLayout('large')) { this.paint(this.boxes(series)); return; }
    const clip = series.get('clip', true), parts: any[] = [];
    wicks(series, api).forEach((lines, sign) => {
      const el: any = new Wicks({ shape: { lines }, silent: true }), style = series.getModel('itemStyle').getItemStyle(['color', 'borderColor']);
      el.useStyle({ ...style, fill: null, stroke: borderOf(sign, series) || fillOf(sign, series) });
      if (clip) {
        el.setClipPath(gridClip(series.coordinateSystem, series));
        el.getClipPath().enter = null;
      }
      parts.push(el);
    });
    this.paint(parts, null);
  }
  box(data: any, i: number, { ends, sign }: CandleLayout) {
    const el = new Candle({ shape: { points: ends } }), item = data.getItemModel(i), cursor = item.getShallow('cursor');
    el.thin = data.getLayout('isSimpleBox');
    el.useStyle(data.getItemVisual(i, 'style'));
    if (cursor) el.cursor = cursor;
    el.buildStates = () => {
      stateStyles(el, item);
      for (const name of ['emphasis', 'blur', 'select']) {
        const model = item.getModel(name), fill = fillOf(sign, model), stroke = borderOf(sign, model) || fill, { style } = el.states[name];
        if (fill) style.fill = fill;
        if (stroke) style.stroke = stroke;
      }
    };
    return el;
  }
}

registerPreprocessor((option: any) => {
  if (isArray(option.series)) for (const series of option.series) if (series?.type === 'k') series.type = 'candlestick';
});
registerModel(CandlestickSeriesModel);
registerChartView(CandlestickView);
