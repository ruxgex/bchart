// What candlesticks and box plots share: items that are a box with whiskers, standing on one axis.
import { indexedSource } from '../../data/source.ts';
import { createDimensions } from '../../data/dimensions.ts';
import { SeriesData } from '../../data/series-data.ts';
import { axesDefaulter, coordInfo, dimensionType, SeriesModel } from '../../model/series.ts';
import { ChartView } from '../../core/view.ts';
import { enableHover } from '../../core/states.ts';
import { gridClip } from './clip.ts';

/** Where the corners and the ends of the whiskers are, and the line the box opens from. */
export interface BoxLayout { ends: number[][]; baseline: number }

export abstract class BoxSeriesModel extends SeriesModel {
  static dependencies = ['xAxis', 'yAxis', 'grid'];
  /** What the columns after the position mean. */
  declare valueNames: string[];
  private base: 'x' | 'y';

  getInitialData(option: any): SeriesData {
    const { axes } = coordInfo(this), type = (dim: string) => axes.get(dim).get('type'), encode = this.getEncode();
    const category = type('x') === 'category' ? 'x' : type('y') === 'category' ? 'y' : null;
    const layout = category ? null : option.layout || (type('y') === 'time' ? 'vertical' : 'horizontal');
    const base = this.base = category || (layout === 'vertical' ? 'y' : 'x'), other = base === 'x' ? 'y' : 'x';
    // On a category axis the items leave their position out.
    const counted = !!option.data && !!category && encode?.[category] == null;
    const coordDimensions = [
      { name: base, type: dimensionType(type(base)), ordinalMeta: category && axes.get(base).getOrdinalMeta(), otherDims: { tooltip: false, itemName: 0 }, dimsDef: ['base'] },
      { name: other, type: dimensionType(type(other)), dimsDef: this.valueNames.map(name => ({ name, defaultTooltip: true })) },
    ];
    const source = counted ? indexedSource(this.getSource()) : this.getSource();
    const dims = createDimensions(source, {
      coordDimensions, dimensionsCount: this.valueNames.length + 1, encodeDefine: encode, encodeDefaulter: axesDefaulter(this, coordDimensions),
    } as any);
    const data = new SeriesData(dims, this);
    data.initData(source, null, null, counted ? 0 : -1);
    return data;
  }
  getBaseAxis(): any { return coordInfo(this).axes.get(this.base).axis; }
  getWhiskerBoxesLayout() { return this.base === 'x' ? 'horizontal' : 'vertical'; }
}

export abstract class BoxView extends ChartView {
  /** The element of one item, with its style. */
  abstract box(data: any, i: number, layout: any, series: any): any;

  boxes(series: any): any[] {
    const data = series.getData(), system = series.coordinateSystem, along = series.getWhiskerBoxesLayout() === 'horizontal' ? 1 : 0;
    const area = series.get('clip', true) && system.getArea(), out: any[] = [], keys = data.keys();
    let clip: any;
    for (let i = 0; i < data.count(); i++) {
      if (!data.hasValue(i)) continue;
      const layout = data.getItemLayout(i) as BoxLayout, { ends } = layout;
      const inside = area ? ends.reduce((n, [x, y]) => n + (area.contain(x, y) ? 1 : 0), 0) : ends.length;
      if (!inside) continue;
      const el = this.box(data, i, layout, series), item = data.getItemModel(i), emphasis = item.getModel('emphasis');
      el.key = keys[i];
      el.z2 = 100;
      el.style.strokeNoScale = true;
      el.enter = { shape: { points: ends.map(point => along ? [point[0], layout.baseline] : [layout.baseline, point[1]]) } };
      el.leave = null;
      if (inside < ends.length) {
        if (!clip) {
          clip = gridClip(system, series);
          clip.enter = null;
        }
        el.setClipPath(clip);
      }
      enableHover(el, emphasis.get('focus'), emphasis.get('blurScope'), emphasis.get('disabled'));
      data.setItemGraphicEl(i, el);
      out.push(el);
    }
    return out;
  }
  remove() { this.paint([]); }
}
