import bchart = require('bchart');
import charts = require('bchart/charts');

bchart.use([charts.BarChart]);
const option: bchart.EChartsOption = { series: [{ type: 'pie', data: [{ name: 'a', value: 1 }] }] };
bchart.init(null, null, { ssr: true, renderer: 'svg', width: 100, height: 100 }).setOption(option);
export const version: string = bchart.bchartVersion;
