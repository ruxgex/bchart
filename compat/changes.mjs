// What can happen to a chart after its first option. Each function runs in the page, in both libraries.
//   node compat/run.mjs --then=<name>[,<name>…] [example…]
export const changes = {
  resize: chart => chart.resize({ width: 520, height: 380 }),
  tiny: chart => { chart.resize({ width: 0, height: 0 }); chart.resize({ width: 700, height: 525 }); },
  empty: chart => chart.setOption({}),
  same: chart => chart.setOption(chart.getOption()),
  afresh: chart => chart.setOption(chart.getOption(), true),
  clear: chart => { const option = chart.getOption(); chart.clear(); chart.setOption(option); },
  restore: chart => chart.dispatchAction({ type: 'restore' }),
  dark: chart => chart.setTheme('dark'),
  /** The first half of the data only. */
  half: chart => {
    const { series, dataset } = chart.getOption(), cut = list => Array.isArray(list) && list.length > 3 ? list.slice(0, Math.ceil(list.length / 2)) : list;
    chart.setOption({
      series: series.map(one => one && Array.isArray(one.data) && one.data.length > 3 ? { data: cut(one.data) } : {}),
      ...dataset?.length ? { dataset: dataset.map(one => Array.isArray(one.source) ? { source: cut(one.source) } : {}) } : {},
    });
  },
  /** Half of the data, then all of it again. */
  regrow: chart => {
    const { series } = chart.getOption(), long = one => one && Array.isArray(one.data) && one.data.length > 3;
    chart.setOption({ series: series.map(one => long(one) ? { data: one.data.slice(0, one.data.length >> 1) } : {}) });
    chart.setOption({ series: series.map(one => long(one) ? { data: one.data } : {}) });
  },
  reverse: chart => chart.setOption({ series: chart.getOption().series.map(one => one && Array.isArray(one.data) ? { data: one.data.slice().reverse() } : {}) }),
  /** The first series alone, first by replacing the series, then back. */
  first: chart => chart.setOption({ series: chart.getOption().series.slice(0, 1) }, { replaceMerge: ['series'] }),
  others: chart => chart.setOption({ series: chart.getOption().series.slice(1) }, { replaceMerge: ['series'] }),
  nodata: chart => chart.setOption({ series: chart.getOption().series.map(one => one && Array.isArray(one.data) ? { data: [] } : {}) }),
  legend: chart => {
    const legend = chart.getModel().getComponent('legend');
    const name = legend ? legend.getData()[0]?.get('name') : chart.getModel().getSeriesByIndex(0)?.name;
    if (name) chart.dispatchAction({ type: 'legendToggleSelect', name });
  },
  zoom: chart => chart.dispatchAction({ type: 'dataZoom', dataZoomIndex: 0, start: 30, end: 60 }),
  narrow: chart => { const vm = chart.getModel().getComponent('visualMap'); if (vm) chart.dispatchAction({ type: 'selectDataRange', visualMapIndex: 0, selected: vm.type === 'visualMap.piecewise' ? { 0: false, 1: true } : (([a, b]) => [a + (b - a) * 0.3, a + (b - a) * 0.7])(vm.getExtent()) }); },
  highlight: chart => chart.dispatchAction({ type: 'highlight', seriesIndex: 0, dataIndex: 1 }),
  select: chart => chart.setOption({ series: chart.getOption().series.map(() => ({ selectedMode: 'multiple' })) }) || chart.dispatchAction({ type: 'select', seriesIndex: 0, dataIndex: [0, 2] }),
  title: chart => chart.setOption({ title: { text: 'Another title', left: 'center' }, grid: { top: 80 } }),
  axes: chart => {
    const option = chart.getOption(), turn = list => (list || []).map(axis => ({ inverse: !axis.inverse, splitLine: { show: true } }));
    chart.setOption({ xAxis: turn(option.xAxis), yAxis: turn(option.yAxis) });
  },
};
