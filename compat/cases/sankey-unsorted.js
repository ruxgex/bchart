option = {
  series: [
    { type: 'sankey', sort: null, right: '55%', data: ['a', 'b', 'c', 'x', 'y', 'z'].map(name => ({ name })), label: { position: 'inside' }, lineStyle: { color: 'gradient' },
      links: [['a', 'z', 5], ['b', 'x', 3], ['c', 'y', 4], ['a', 'x', 1], ['c', 'z', 2]].map(([source, target, value]) => ({ source, target, value })) },
    { type: 'sankey', left: '55%', right: 60, nodeAlign: 'left', edgeLabel: { show: true, formatter: '{c}!' }, data: [{ name: 'a', value: 20 }, { name: 'b', depth: 2 }, { name: 'c', localX: 0.4, localY: 0.5 }, { name: 'd', itemStyle: { color: '#c30', borderRadius: 6 } }],
      levels: [{ depth: 0, itemStyle: { color: '#080' }, lineStyle: { color: 'source', opacity: 0.6 } }, { depth: 1, label: { color: 'red' } }],
      links: [['a', 'b', 5], ['a', 'c', 3], ['c', 'd', 2]].map(([source, target, value]) => ({ source, target, value })) },
  ],
};
