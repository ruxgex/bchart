// A custom series that uses most of what an element can say about itself.
const rows = [[1, 3, 'a'], [2, 6, 'b'], [3, 4, 'c'], [4, 8, 'd'], [5, 5, 'e']];
option = {
  tooltip: {},
  legend: {},
  xAxis: { min: 0, max: 6 },
  yAxis: { max: 10 },
  dataZoom: [{ type: 'inside' }],
  series: [{
    type: 'custom', name: 'boxes', dimensions: ['x', 'y', 'name'], encode: { x: 0, y: 1, tooltip: [1, 2], itemName: 2 }, selectedMode: 'multiple',
    data: rows, itemStyle: { borderWidth: 2, borderColor: '#345' }, clip: true,
    emphasis: { focus: 'self' },
    renderItem(params, api) {
      const at = api.coord([api.value(0), api.value(1)]), size = api.size([0.7, api.value(1)]);
      return {
        type: 'group', x: at[0], y: at[1], name: 'box', info: params.dataIndex,
        children: [
          { type: 'rect', name: 'body', shape: { x: -size[0] / 2, y: 0, width: size[0], height: size[1], r: [6, 6, 0, 0] }, style: { fill: api.visual('color'), stroke: '#345', lineWidth: 2 },
            emphasis: { style: { fill: '#fa5', shadowBlur: 10, shadowColor: '#0008' } }, blur: { style: { opacity: 0.2 } }, select: { style: { stroke: '#f00', lineWidth: 5 } }, transition: ['shape', 'style'], enterFrom: { style: { opacity: 0 } }, leaveTo: { style: { opacity: 0 }, shape: { height: 0 } } },
          { type: 'text', name: 'title', x: 0, y: -8, style: { text: api.value(2) + ' ' + api.value(1), textAlign: 'center', textVerticalAlign: 'bottom', fontSize: 16, fill: '#333' }, emphasis: { style: { fill: '#c00', fontSize: 22 } }, transition: ['x', 'y'] },
          { type: 'circle', shape: { cx: 0, cy: size[1] / 2, r: 12 }, style: { fill: '#fff' }, textContent: { type: 'text', style: { text: String(params.dataIndex), fill: '#345' }, emphasis: { style: { fill: '#c0c' } } }, textConfig: { position: 'inside' }, z2: 10 },
        ],
      };
    },
  }],
};
