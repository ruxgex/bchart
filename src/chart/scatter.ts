// Scatter series: one marker per item.
import { registerModel } from '../model/component.ts';
import { SeriesModel } from '../model/series.ts';
import { registerChartView } from '../core/registry.ts';
import { ChartView } from '../core/view.ts';
import { clipArea } from './helper/clip.ts';
import { buildCloud } from './helper/cloud.ts';
import { joinCrowd, type Crowd } from './helper/crowd.ts';
import { pointsLayout } from './helper/points.ts';
import { buildSymbols } from './helper/symbols.ts';
import './helper/jitter.ts';

export class ScatterSeriesModel extends SeriesModel {
  static type = 'series.scatter';
  static dependencies = ['grid', 'polar', 'geo', 'singleAxis', 'calendar', 'matrix'];
  brushSelector(dataIndex: number, data: any, selectors: any) { return selectors.point(data.getItemLayout(dataIndex)); }
}
ScatterSeriesModel.prototype.hasSymbolVisual = true;

class ScatterView extends ChartView {
  static type = 'scatter';
  /** Long series are drawn as one. */
  crowd: Crowd;
  render(series: any, _ecModel: any, api: any) {
    const data = series.getData(), points = data.getLayout('points'), options = { clip: clipArea(series) }, clouds = points && buildCloud(series, points, options, api, this.crowd);
    if (clouds) this.paint(clouds, null); else this.paint(points ? buildSymbols(data, points, options) : []);
    joinCrowd(this, clouds?.[0]);
  }
  remove() {
    this.crowd = null;
    this.paint([]);
  }
}
registerModel(ScatterSeriesModel);
registerChartView(ScatterView);
pointsLayout('scatter');
