// Many parallel axes, of which those near the pointer spread.
const n = 24;
option = {
  parallel: { left: 40, right: 40, top: 60, bottom: 30, axisExpandable: true, axisExpandCenter: 12, axisExpandCount: 5, axisExpandWidth: 80, axisExpandTriggerOn: 'click', parallelAxisDefault: { type: 'value', nameLocation: 'end' } },
  parallelAxis: Array.from({ length: n }, (_, i) => ({ dim: i, name: 'd' + i })),
  series: [{ type: 'parallel', lineStyle: { width: 1, opacity: 0.6 }, data: Array.from({ length: 30 }, () => Array.from({ length: n }, () => Math.round(Math.random() * 100))) }],
};
