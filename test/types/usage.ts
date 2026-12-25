// Compiled, not run, by test/package.test.mjs: code written against ECharts' types has to fit Bchart's.
import * as bchart from 'bchart';
import * as core from 'bchart/core';
import { BarChart, LineChart, type BarSeriesOption, type LineSeriesOption } from 'bchart/charts';
import { GridComponent, TooltipComponent, type GridComponentOption, type TooltipComponentOption } from 'bchart/components';
import { LabelLayout, UniversalTransition } from 'bchart/features';
import { CanvasRenderer, SVGRenderer } from 'bchart/renderers';
import { hydrate } from 'bchart/ssr/client';
import { gexf, prepareBoxplotData } from 'bchart/extension/dataTool';
import type { EChartsOption, SeriesOption } from 'bchart/types/dist/option';
import 'bchart/theme/dark.js';
import 'bchart/theme/macarons';
import 'bchart/i18n/langDE';
import 'bchart/lib/chart/bar';
import { parsePercent } from 'bchart/lib/util/number';
import { Circle } from 'bchart/lib/util/graphic.js';

core.use([BarChart, LineChart, GridComponent, TooltipComponent, LabelLayout, UniversalTransition, CanvasRenderer, SVGRenderer]);
type Option = core.ComposeOption<BarSeriesOption | LineSeriesOption | GridComponentOption | TooltipComponentOption>;

const small: Option = { grid: {}, tooltip: { trigger: 'axis' }, xAxis: { data: ['a'] }, yAxis: {}, series: [{ type: 'bar', data: [1] }] };
const option: EChartsOption = {
  title: { text: 'Title' },
  xAxis: { type: 'category', data: ['a', 'b'] },
  yAxis: { type: 'value', axisLabel: { formatter: value => `${value} %` } },
  tooltip: { formatter: params => Array.isArray(params) ? params[0].name : params.name },
  series: [{ type: 'line', smooth: true, data: [1, 2], areaStyle: { color: new bchart.graphic.LinearGradient(0, 0, 0, 1, [{ offset: 0, color: 'red' }]) } }],
};
const chart: bchart.ECharts = bchart.init(document.createElement('div'), 'dark', { renderer: 'svg', useCoarsePointer: true });
chart.setOption(option, { replaceMerge: ['series'] });
core.init(document.createElement('div')).setOption(small);
chart.on('click', params => { const { dataIndex, value }: bchart.ECElementEvent = params; console.log(dataIndex, value); });
const url: string = chart.getDataURL({ pixelRatio: 2 }), place: number | number[] = chart.convertToPixel('grid', [1, 2]);
const versions: string = bchart.version + bchart.bchartVersion + core.bchartVersion;
hydrate(document.body, { on: { click: ({ seriesIndex }) => console.log(seriesIndex) } });
const boxes: number[][] = prepareBoxplotData([[1, 2, 3]]).boxData, graph = gexf.parse('<gexf/>');
export const series: SeriesOption[] = [];
const half: number = parsePercent('50%', 10), dot = new Circle({ shape: { r: half } });
export default { dot, url, place, versions, boxes, graph };

// @ts-expect-error there is no such series
export const wrong: EChartsOption = { series: [{ type: 'nonsense' }] };
