// Regions that can be chosen, by the map series and by the geo component.
const squares = echarts.getMap('squares') || echarts.registerMap('squares', { type: 'FeatureCollection', features: Array.from({ length: 9 }, (_, i) => {
  const x = i % 3 * 10, y = Math.floor(i / 3) * 10;
  return { type: 'Feature', properties: { name: 'r' + i }, geometry: { type: 'Polygon', coordinates: [[[x, y], [x + 9, y], [x + 9, y + 9], [x, y + 9], [x, y]]] } };
}) });
option = {
  tooltip: {},
  visualMap: { min: 0, max: 8, left: 'center', orient: 'horizontal', seriesIndex: 0, calculable: true },
  geo: { map: 'squares', left: 380, top: 40, width: 280, height: 280, selectedMode: 'multiple', aspectScale: 1, roam: true, label: { show: true }, emphasis: { focus: 'self', itemStyle: { areaColor: '#fb7' } }, select: { itemStyle: { areaColor: '#7bf' }, label: { color: '#c00' } }, regions: [{ name: 'r4', selected: true, itemStyle: { areaColor: '#ddd' }, emphasis: { itemStyle: { areaColor: '#000' } } }, { name: 'r8', silent: true }] },
  series: [
    { type: 'map', map: 'squares', left: 40, top: 40, width: 280, height: 280, aspectScale: 1, selectedMode: 'single', label: { show: true }, data: Array.from({ length: 8 }, (_, i) => ({ name: 'r' + i, value: i, selected: i === 2 })), select: { itemStyle: { areaColor: '#c6f', borderWidth: 3 } } },
    { type: 'scatter', coordinateSystem: 'geo', symbolSize: 14, data: [[4.5, 4.5, 1], [24.5, 14.5, 2]] },
  ],
};
