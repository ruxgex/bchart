// The graphic component: groups, places relative to the parent, states, clicks that change, replace and remove.
option = {
  xAxis: { data: ['a', 'b', 'c'] },
  yAxis: {},
  series: [{ type: 'bar', data: [3, 5, 2] }],
  graphic: { elements: [
    { type: 'group', id: 'panel', right: 20, top: 20, width: 200, height: 120, bounding: 'raw', children: [
      { type: 'rect', id: 'back', left: 'center', top: 'middle', shape: { width: 200, height: 120, r: 10 }, style: { fill: '#eef', stroke: '#88a', lineWidth: 2 }, z: 1 },
      { type: 'text', id: 'words', left: 'center', top: 10, style: { text: 'Panel\n{b|bold} text', rich: { b: { fontWeight: 'bold', fill: '#c33' } }, fill: '#333', fontSize: 14 }, z: 2 },
      { type: 'circle', id: 'dot', right: 10, bottom: 10, shape: { r: 15 }, style: { fill: '#5a8' }, z: 2, cursor: 'move' },
      { type: 'polygon', id: 'poly', left: 10, bottom: 10, shape: { points: [[0, 0], [40, 0], [20, 30]] }, style: { fill: '#a58' }, z: 2 },
    ] },
    { type: 'rect', id: 'button', z: 10, left: 80, top: 30, shape: { width: 120, height: 36, r: 6 }, style: { fill: '#48c' }, textContent: { style: { text: 'press', fill: '#fff' } }, textConfig: { position: 'inside' },
      onclick: () => { myChart.setOption({ graphic: [{ id: 'dot', shape: { r: 25 }, style: { fill: '#f80' } }, { id: 'words', style: { text: 'Pressed' } }, { id: 'poly', $action: 'remove' }] }); } },
    { type: 'ring', id: 'ring', z: 10, left: '50%', top: '40%', shape: { r: 30, r0: 18 }, style: { fill: '#777' }, draggable: true },
    { type: 'sector', id: 'sector', z: 10, x: 350, y: 380, shape: { r: 40, startAngle: 0, endAngle: 4 }, style: { fill: '#383' }, rotation: 0.3, scaleX: 1.3 },
    { type: 'image', id: 'picture', z: 10, left: 100, bottom: 100, style: { image: 'data:image/svg+xml,%3Csvg xmlns="http://www.w3.org/2000/svg" width="40" height="40"%3E%3Crect width="40" height="40" fill="teal"/%3E%3C/svg%3E', width: 60, height: 40 } },
    { type: 'bezierCurve', id: 'curve', z: 10, shape: { x1: 250, y1: 60, x2: 420, y2: 120, cpx1: 300, cpy1: 0, percent: 0.8 }, style: { stroke: '#444', lineWidth: 3 } },
  ] },
};
