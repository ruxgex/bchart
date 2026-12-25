// Scatter series whose markers send out ripples.
import { registerModel } from '../model/component.ts';
import { SeriesModel } from '../model/series.ts';
import { registerChartView } from '../core/registry.ts';
import { EMPHASIS, NORMAL } from '../core/states.ts';
import { ChartView } from '../core/view.ts';
import { Group } from '../render/element.ts';
import { createSymbol, symbolOffsetOf, symbolSizeOf } from '../render/symbol.ts';
import { clipArea } from './helper/clip.ts';
import { pointsLayout } from './helper/points.ts';
import { buildSymbols, groupSymbol } from './helper/symbols.ts';

class EffectScatterSeriesModel extends SeriesModel {
  static type = 'series.effectScatter';
  static dependencies = ['grid', 'polar'];
  brushSelector(dataIndex: number, data: any, selectors: any) { return selectors.point(data.getItemLayout(dataIndex)); }
}
EffectScatterSeriesModel.prototype.hasSymbolVisual = true;

interface RippleLook { symbol: string; period: number; scale: number; number: number; brush: string; color: any; offset: number; z: number; zlevel: number }

/** Rings that grow and fade, each a bit later than the one before. */
class Ripples extends Group {
  constructor(public look: RippleLook) { super(); this.silent = true; }
  play() {
    const { symbol, period, scale, number, offset } = this.look;
    this.removeAll();
    for (let i = 0; i < number; i++) {
      const ring: any = createSymbol(symbol, -1, -1, 2, 2), delay = -i / number * period + offset;
      ring.attr({ style: { strokeNoScale: true }, z2: 99, silent: true, scaleX: 0.5, scaleY: 0.5 });
      ring.animate('', true).when(period, { scaleX: scale / 2, scaleY: scale / 2 }).delay(delay).start();
      ring.animate('style', true).when(period, { opacity: 0 }).delay(delay).start();
      this.add(ring);
    }
    this.paint();
  }
  private paint() {
    const { color, brush, z, zlevel } = this.look;
    this.eachChild((ring: any) => { ring.attr({ z, zlevel, style: { stroke: brush === 'stroke' ? color : null, fill: brush === 'fill' ? color : null } }); });
  }
  /** Rings that are on their way go on. */
  takeOver = (old: Ripples) => {
    const a = old.look, b = this.look;
    if (!old.childrenRef().length || !this.childrenRef().length || a.symbol !== b.symbol || a.period !== b.period || a.scale !== b.scale || a.number !== b.number) return;
    this.removeAll();
    for (const ring of old.children()) this.add(ring);
    this.paint();
  };
}

class EffectScatterView extends ChartView {
  static type = 'effectScatter';
  render(series: any) {
    const data = series.getData(), points = data.getLayout('points'), count = data.count(), onHover = series.get('showEffectOn') !== 'render';
    this.paint(points ? buildSymbols(data, points, { clip: clipArea(series) }).map((symbol: any) => {
      const i = symbol.ec.dataIndex, group = groupSymbol(symbol, points[i * 2], points[i * 2 + 1]), effect = data.getItemModel(i).getModel('rippleEffect');
      const size = symbolSizeOf(data.getItemVisual(i, 'symbolSize')), offset = symbolOffsetOf(data.getItemVisual(i, 'symbolOffset'), size);
      const ripples = new Ripples({
        symbol: data.getItemVisual(i, 'symbol'), period: effect.get('period') * 1000, scale: effect.get('scale'), number: effect.get('number'), brush: effect.get('brushType'),
        color: effect.get('color') || data.getItemVisual(i, 'style')?.fill, offset: i / count, z: series.getShallow('z') || 0, zlevel: series.getShallow('zlevel') || 0,
      });
      group.leave = null;
      ripples.key = 'ripples';
      [ripples.scaleX, ripples.scaleY] = size;
      if (offset) [ripples.x, ripples.y] = offset;
      ripples.rotation = (data.getItemVisual(i, 'symbolRotate') || 0) * Math.PI / 180 || 0;
      group.add(ripples);
      if (onHover) group.onHoverStateChange = (state: number) => { if (state === EMPHASIS) ripples.play(); else if (state === NORMAL) ripples.removeAll(); };
      else ripples.play();
      data.setItemGraphicEl(i, group);
      return group;
    }) : []);
  }
  remove() { this.paint([]); }
}
registerModel(EffectScatterSeriesModel);
registerChartView(EffectScatterView);
pointsLayout('effectScatter');
