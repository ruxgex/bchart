// Runs in the browser page, where both libraries are loaded: draws a small chart with one option set to some value
// in ECharts and in Bchart, and counts the pixels that differ.
(() => {
  const WIDTH = 420, HEIGHT = 300;
  // Chrome moves canvases between two rasterizers, which draw edges a little differently.
  const { getContext } = HTMLCanvasElement.prototype;
  HTMLCanvasElement.prototype.getContext = function (type, settings) { return getContext.call(this, type, type === '2d' ? { ...settings, willReadFrequently: true } : settings); };

  const days = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri'], first = [5, 20, 36, 10, 15], second = [12, 8, 20, 30, 25];
  const cartesian = (...series) => ({ xAxis: { type: 'category', data: days }, yAxis: {}, series });
  const pairs = [[1, 4], [2, 7], [3, 3], [5, 9], [6, 5]];
  const named = [{ name: 'one', value: 40 }, { name: 'two', value: 32 }, { name: 'three', value: 20 }, { name: 'four', value: 8 }];
  const tree = { name: 'root', children: [{ name: 'a', children: [{ name: 'a1', value: 4 }, { name: 'a2', value: 6, children: [{ name: 'a21', value: 2 }, { name: 'a22', value: 4 }] }] }, { name: 'b', value: 5, children: [{ name: 'b1', value: 3 }, { name: 'b2', value: 2 }] }, { name: 'c', value: 3 }] };
  const square = (name, x, y, w, h) => ({ type: 'Feature', properties: { name }, geometry: { type: 'Polygon', coordinates: [[[x, y], [x + w, y], [x + w, y + h], [x + w / 2, y + h * 1.2], [x, y + h], [x, y]]] } });
  const land = { type: 'FeatureCollection', features: [square('West', 0, 0, 10, 12), square('Middle', 10, 0, 8, 10), square('East', 18, 2, 9, 9), square('South', 6, -9, 14, 8)] };
  const cells = days.flatMap((_, x) => [0, 1, 2].map(y => [x, y, (x * 5 + y * 7) % 11]));
  const candles = [[20, 34, 10, 38], [40, 35, 30, 50], [31, 38, 33, 44], [38, 15, 5, 42], [15, 25, 12, 30]];
  const network = () => ({ data: [{ name: 'A', x: 50, y: 50, value: 3 }, { name: 'B', x: 150, y: 50, value: 5 }, { name: 'C', x: 100, y: 120, value: 2 }, { name: 'D', x: 200, y: 130, value: 1 }], links: [{ source: 'A', target: 'B', value: 4 }, { source: 'B', target: 'C', value: 2 }, { source: 'C', target: 'A', value: 1 }, { source: 'C', target: 'D', value: 3 }] });
  const dates = Array.from({ length: 28 }, (_, i) => [`2024-02-${String(i + 1).padStart(2, '0')}`, (i * 7) % 13]);

  /** Charts in which the options of a component or series have something to work on. */
  const bases = {
    title: () => [{ title: { text: 'Main title', subtext: 'Second line' } }],
    legend: path => [{ legend: { data: ['alpha', 'beta', 'gamma'] }, ...cartesian(...['alpha', 'beta', 'gamma'].map((name, i) => ({ name, type: i ? 'line' : 'bar', data: first.map(v => v + i * 5) }))) }]
      .concat(/^(page|scroll|type|height|width|orient|item)/.test(path) ? [{ legend: { type: 'scroll' }, ...cartesian(...Array.from({ length: 14 }, (_, i) => ({ name: 'series ' + i, type: 'line', data: first.map(v => v + i) }))) }] : []),
    grid: () => [{ grid: { show: true, backgroundColor: '#eee' }, ...cartesian({ type: 'bar', data: first }) }],
    xAxis: () => [cartesian({ type: 'bar', data: first }), { xAxis: { type: 'value' }, yAxis: {}, series: [{ type: 'scatter', data: pairs }] },
      { xAxis: { type: 'time' }, yAxis: {}, series: [{ type: 'line', data: dates }] }],
    yAxis: () => [cartesian({ type: 'bar', data: first }), { yAxis: { type: 'category', data: days }, xAxis: {}, series: [{ type: 'bar', data: first }] }],
    polar: () => [{ polar: {}, angleAxis: { type: 'category', data: days }, radiusAxis: {}, series: [{ type: 'bar', coordinateSystem: 'polar', data: first }] }],
    radiusAxis: () => [{ polar: {}, angleAxis: { type: 'category', data: days }, radiusAxis: {}, series: [{ type: 'bar', coordinateSystem: 'polar', data: first }] },
      { polar: {}, radiusAxis: { type: 'category', data: days }, angleAxis: {}, series: [{ type: 'bar', coordinateSystem: 'polar', data: first }] }],
    angleAxis: () => bases.radiusAxis(),
    radar: () => [{ radar: { indicator: days.map(name => ({ name, max: 40 })) }, series: [{ type: 'radar', data: [{ name: 'x', value: first }, { name: 'y', value: second }] }] }],
    'dataZoom-inside': () => [{ dataZoom: [{ type: 'inside', start: 20, end: 70 }], ...cartesian({ type: 'bar', data: first }) }],
    'dataZoom-slider': () => [{ dataZoom: [{ type: 'slider', start: 20, end: 70 }], ...cartesian({ type: 'line', data: first }) }],
    'visualMap-continuous': () => [{ visualMap: [{ type: 'continuous', min: 0, max: 10, calculable: true }], xAxis: { type: 'category', data: days }, yAxis: { type: 'category', data: ['p', 'q', 'r'] }, series: [{ type: 'heatmap', data: cells }] }],
    'visualMap-piecewise': () => [{ visualMap: [{ type: 'piecewise', min: 0, max: 10, splitNumber: 4 }], xAxis: { type: 'category', data: days }, yAxis: { type: 'category', data: ['p', 'q', 'r'] }, series: [{ type: 'heatmap', data: cells }] }],
    tooltip: () => [{ tooltip: { trigger: 'axis' }, ...cartesian({ type: 'bar', name: 'one', data: first }, { type: 'line', name: 'two', data: second }), act: 'tip' },
      { tooltip: {}, ...cartesian({ type: 'bar', name: 'one', data: first }), act: 'tip' }],
    axisPointer: () => [{ axisPointer: { show: true }, tooltip: { trigger: 'axis' }, ...cartesian({ type: 'bar', data: first }, { type: 'line', data: second }), act: 'tip' }],
    toolbox: () => [{ toolbox: { feature: { saveAsImage: {}, restore: {}, dataView: {}, dataZoom: {}, magicType: { type: ['line', 'bar', 'stack'] }, brush: { type: ['rect', 'polygon', 'clear'] } } }, ...cartesian({ type: 'bar', data: first }) }],
    geo: () => [{ geo: { map: 'land', regions: [{ name: 'East' }, { name: 'West' }] } }],
    parallel: () => [{ parallel: { parallelAxisDefault: {} }, parallelAxis: [0, 1, 2, 3].map(dim => ({ dim, name: 'axis ' + dim })), series: [{ type: 'parallel', data: [[1, 5, 3, 8], [4, 2, 7, 3], [6, 6, 1, 5]] }] }],
    parallelAxis: () => [{ parallel: {}, parallelAxis: [0, 1, 2].map(dim => ({ dim, name: 'axis ' + dim })), series: [{ type: 'parallel', data: [[1, 5, 3], [4, 2, 7], [6, 6, 1]] }] }],
    singleAxis: () => [{ singleAxis: { type: 'value' }, series: [{ type: 'scatter', coordinateSystem: 'singleAxis', data: first.map(v => [v]) }] }, { singleAxis: { type: 'category', data: days }, series: [{ type: 'scatter', coordinateSystem: 'singleAxis', data: days.map((_, i) => [i, 3]) }] }],
    timeline: () => ['time', 'category'].map(axisType => ({ baseOption: { timeline: { axisType, data: ['2020', '2021', '2022', '2023'], autoPlay: false, currentIndex: 1 }, ...cartesian({ type: 'bar', data: first }) }, options: [0, 1, 2, 3].map(i => ({ series: [{ data: first.map(v => v + i * 3) }] })) })),
    calendar: () => [{ calendar: { range: '2024-02', cellSize: 30 }, series: [{ type: 'heatmap', coordinateSystem: 'calendar', data: dates }], visualMap: { show: false, max: 13 } }],
    matrix: () => [{ matrix: { x: { data: ['A', { value: 'B', children: ['B1', 'B2'] }, 'C'] }, y: { data: ['u', 'v', 'w'] }, corner: { data: [{ coord: [-1, -1], value: 'corner' }] }, body: { data: [{ coord: ['A', 'u'], value: 'body' }] } }, series: [{ type: 'scatter', coordinateSystem: 'matrix', data: [['A', 'v', 3], ['C', 'w', 5]] }] }],
    thumbnail: () => [{ thumbnail: { show: true }, series: [{ type: 'graph', layout: 'none', roam: true, ...network() }] }],
    'series-line': () => [cartesian({ type: 'line', name: 'one', data: first }, { type: 'line', name: 'two', data: second })],
    'series-bar': path => [cartesian({ type: 'bar', name: 'one', data: first }, { type: 'bar', name: 'two', data: second }), ...(/^(barM|barW|barG|barC|round|label\.pos|showB|backg|clip|itemStyle)/.test(path) ? [{ polar: {}, angleAxis: { type: 'category', data: days }, radiusAxis: {}, series: [{ type: 'bar', coordinateSystem: 'polar', data: first }] }, { polar: {}, radiusAxis: { type: 'category', data: days }, angleAxis: {}, series: [{ type: 'bar', coordinateSystem: 'polar', data: first }] }] : [])],
    'series-pie': () => [{ series: [{ type: 'pie', radius: '60%', data: named }] }],
    'series-scatter': () => [{ xAxis: {}, yAxis: {}, series: [{ type: 'scatter', symbolSize: 20, data: pairs }] }],
    'series-effectScatter': () => [{ xAxis: {}, yAxis: {}, series: [{ type: 'effectScatter', symbolSize: 20, data: pairs }] }],
    'series-radar': () => [{ radar: { indicator: days.map(name => ({ name, max: 40 })) }, series: [{ type: 'radar', data: [{ name: 'x', value: first }, { name: 'y', value: second }] }] }],
    'series-tree': () => [{ series: [{ type: 'tree', data: [tree], initialTreeDepth: -1 }] }],
    'series-treemap': () => [{ series: [{ type: 'treemap', data: tree.children, levels: [{}, {}, {}] }] }],
    'series-sunburst': () => [{ series: [{ type: 'sunburst', radius: ['10%', '90%'], data: tree.children, levels: [{}, {}, {}] }] }],
    'series-boxplot': () => [{ xAxis: { type: 'category', data: days }, yAxis: {}, series: [{ type: 'boxplot', data: days.map((_, i) => [i + 1, i + 4, i + 6, i + 9, i + 14]) }] }],
    'series-candlestick': () => [{ xAxis: { type: 'category', data: days }, yAxis: {}, series: [{ type: 'candlestick', data: candles }] }],
    'series-heatmap': path => [{ visualMap: { show: false, max: 10 }, xAxis: { type: 'category', data: days }, yAxis: { type: 'category', data: ['p', 'q', 'r'] }, series: [{ type: 'heatmap', data: cells }] }, ...(/^(point|blur|min|max)[SO]/.test(path) ? [{ visualMap: { show: false, max: 10 }, geo: { map: 'land' }, series: [{ type: 'heatmap', coordinateSystem: 'geo', data: [[5, 5, 9], [12, 4, 4], [20, 6, 7]] }] }] : [])],
    'series-map': () => [{ series: [{ type: 'map', map: 'land', data: [{ name: 'East', value: 3 }, { name: 'West', value: 8 }, { name: 'South', value: 5 }] }] }],
    'series-parallel': () => bases.parallel(),
    'series-lines': () => [{ geo: { map: 'land', silent: true }, series: [{ type: 'lines', coordinateSystem: 'geo', data: [{ coords: [[2, 5], [22, 6]] }, { coords: [[12, -5], [5, 8]] }, { coords: [[24, 4], [14, 8]] }] }] }],
    'series-graph': path => [{ series: [{ type: 'graph', layout: 'none', symbolSize: 24, roam: true, ...network(), categories: [{ name: 'k' }, { name: 'l' }] }] }, ...(/^(circular|layout|symbolSize|edgeSymbol|autoCurveness)/.test(path) ? [{ series: [{ type: 'graph', layout: 'circular', symbolSize: 24, ...network() }] }] : [])],
    'series-sankey': () => [{ series: [{ type: 'sankey', levels: [{ depth: 0 }, { depth: 1 }], data: ['a', 'b', 'c', 'd', 'e'].map(name => ({ name })), links: [['a', 'c', 5], ['b', 'c', 3], ['c', 'd', 6], ['c', 'e', 2], ['b', 'e', 2]].map(([source, target, value]) => ({ source, target, value })) }] }],
    'series-funnel': () => [{ series: [{ type: 'funnel', data: named }] }],
    'series-gauge': () => [{ series: [{ type: 'gauge', data: [{ value: 42, name: 'speed' }] }] }],
    'series-pictorialBar': path => [cartesian({ type: 'pictorialBar', symbol: 'triangle', data: first }), ...(/^(symbol|data\.symbol)/.test(path) ? [cartesian({ type: 'pictorialBar', symbol: 'circle', symbolSize: 14, symbolRepeat: true, symbolClip: true, data: first })] : [])],
    'series-themeRiver': () => [{ singleAxis: { type: 'time' }, series: [{ type: 'themeRiver', data: dates.slice(0, 8).flatMap(([day, v]) => [[day, v + 3, 'x'], [day, 10 - v / 2, 'y'], [day, 5, 'z']]) }] }],
    'series-chord': () => [{ series: [{ type: 'chord', data: ['a', 'b', 'c', 'd'].map(name => ({ name })), links: [['a', 'b', 5], ['b', 'c', 3], ['c', 'd', 6], ['a', 'd', 2]].map(([source, target, value]) => ({ source, target, value })) }] }],
    'series-custom': () => [cartesian({ type: 'custom', data: first, renderItem: (params, api) => { const at = api.coord([api.value(0), api.value(1)]), size = api.size([1, api.value(1)]); return { type: 'rect', shape: { x: at[0] - size[0] / 4, y: at[1], width: size[0] / 2, height: size[1] }, style: api.style() }; } })],
  };
  /** Where a pointer finds the parts that react to it. */
  const places = {
    legend: [[210, 288]], toolbox: [[400, 24], [370, 24]], timeline: [[150, 270], [90, 268]], 'dataZoom-slider': [[160, 278]], geo: [[320, 150], [100, 150]], 'visualMap-continuous': [[25, 150]], 'series-map': [[320, 150]], radar: [[210, 60]], calendar: [[200, 100]], matrix: [[100, 100]],
  };

  const isObject = value => value !== null && typeof value === 'object';
  const copy = value => Array.isArray(value) ? value.map(copy) : isObject(value) ? Object.fromEntries(Object.entries(value).map(([key, v]) => [key, copy(v)])) : value;
  /** Sets an option by its path in the documentation, where `data.label.show` means that of an item. */
  function assign(at, keys, value) {
    const [key, ...rest] = keys;
    if (Array.isArray(at)) {
      if (/^\d+$/.test(key)) {
        let pair = at.find(Array.isArray);
        if (!pair) at.push(pair = [{}, {}]);
        if (!rest.length) return;
        if (!isObject(pair[key])) pair[key] = {};
        return assign(pair[key], rest, value);
      }
      if (!at.length) at.push({});
      const i = Math.min(1, at.length - 1);
      if (!isObject(at[i]) || Array.isArray(at[i])) at[i] = { value: at[i] };
      return assign(at[i], keys, value);
    }
    const name = key === '<style_name>' ? 'a' : key;
    if (!rest.length) { at[name] = value; return; }
    if (!isObject(at[name])) at[name] = {};
    assign(at[name], rest, value);
  }
  const read = (at, keys) => { for (const key of keys) at = Array.isArray(at) ? at[Math.min(1, at.length - 1)]?.[key] : at?.[key]; return at; };

  const marks = {
    markPoint: { data: [{ type: 'max', name: 'high' }, { type: 'min', name: 'low' }] },
    markLine: { data: [{ type: 'average', name: 'mean' }, [{ type: 'min' }, { type: 'max' }]] },
    markArea: { data: [[{ name: 'area', xAxis: 1 }, { xAxis: 2 }]] },
  };
  /** Many options only show when others are set as well. */
  const COMPANIONS = {
    borderColor: { borderWidth: 3 }, borderWidth: { borderColor: '#a03' }, borderType: { borderWidth: 3, borderColor: '#a03' }, borderDashOffset: { borderWidth: 3, borderColor: '#a03', borderType: [10, 5] },
    borderCap: { borderWidth: 6, borderColor: '#a03', borderType: [10, 9] }, borderJoin: { borderWidth: 8, borderColor: '#a03' }, borderMiterLimit: { borderWidth: 8, borderColor: '#a03', borderJoin: 'miter' },
    dashOffset: { type: [10, 5], width: 3 }, cap: { width: 8, type: [10, 9] }, join: { width: 8 }, miterLimit: { width: 8, join: 'miter' },
    shadowColor: { shadowBlur: 10 }, shadowBlur: { shadowColor: '#333' }, shadowOffsetX: { shadowBlur: 3, shadowColor: '#333' }, shadowOffsetY: { shadowBlur: 3, shadowColor: '#333' },
    textBorderColor: { textBorderWidth: 3 }, textBorderWidth: { textBorderColor: '#fc0' }, textBorderType: { textBorderColor: '#fc0', textBorderWidth: 2 }, textBorderDashOffset: { textBorderColor: '#fc0', textBorderWidth: 2, textBorderType: [5, 3] },
    textShadowColor: { textShadowBlur: 4 }, textShadowBlur: { textShadowColor: '#06c' }, textShadowOffsetX: { textShadowBlur: 2, textShadowColor: '#06c' }, textShadowOffsetY: { textShadowBlur: 2, textShadowColor: '#06c' },
  };
  const TEXT = { padding: { backgroundColor: '#dde' }, borderRadius: { backgroundColor: '#dde' }, width: { backgroundColor: '#dde' }, height: { backgroundColor: '#dde' }, lineHeight: { backgroundColor: '#dde' }, overflow: { width: 24 }, lineOverflow: { height: 10, width: 24, overflow: 'break' }, ellipsis: { width: 24, overflow: 'truncate' }, align: { width: 60, backgroundColor: '#dde' }, verticalAlign: { height: 30, backgroundColor: '#dde' } };

  /** Data as it may come: with gaps, texts for numbers, extreme values, repeated or incomplete items. */
  const numbers = (list, change) => JSON.parse(JSON.stringify(list, (key, v) => typeof v === 'number' && !/^(source|target|x|y)$/.test(key) ? change(v) : v));
  const ODD = {
    none: () => undefined, null: () => null, empty: () => [], one: list => [list[0]], repeated: list => list.map(() => list[0]),
    gaps: list => [null, list[0], undefined, ...list.slice(1), '-', NaN, {}], 'gap in the middle': list => list.map((item, i) => i === 1 ? '-' : item),
    'empty values': list => [list[0], { value: null }, { value: '-' }, { value: '' }, { value: [] }, { name: 'nameless' }, ...list.slice(1)],
    texts: list => list.map(item => typeof item === 'number' ? String(item) : Array.isArray(item) ? item.map(String) : item && 'value' in item ? { ...item, value: String(item.value) } : item),
    zeros: list => numbers(list, () => 0), negative: list => numbers(list, v => -v), 'some negative': list => numbers(list, v => v % 2 ? v : -v), huge: list => numbers(list, v => v * 1e15), tiny: list => numbers(list, v => v * 1e-12), same: list => numbers(list, () => 5),
    'extra values': list => list.map(item => Array.isArray(item) ? [...item, 7, 8] : item), 'missing values': list => list.map((item, i) => Array.isArray(item) && i % 2 ? item.slice(0, 1) : item),
    names: list => list.map((item, i) => ({ ...(Array.isArray(item) || typeof item !== 'object' ? { value: item } : item), name: ['', 'constructor', 'a\nb', ' ', '<b>', '0'][i % 6] })),
    ids: list => list.map((item, i) => ({ ...(Array.isArray(item) || typeof item !== 'object' ? { value: item } : item), id: i % 3 })),
  };
  const ODD_CATEGORIES = { none: () => undefined, empty: () => [], gaps: () => ['a', null, 'c', undefined, 'e'], numbers: () => [3, 1, 2, 3, 1], repeated: () => ['a', 'b', 'a', 'b', 'c'], blank: () => ['', '', 'x', ' ', '-'], objects: () => [{ value: 'a', textStyle: { color: 'red' } }, { value: null }, 'c', { textStyle: { color: 'blue' } }], fewer: () => ['a', 'b'], long: () => ['a rather long name of a category', 'b', 'c c c c c c c c c c c', 'd', 'e'] };

  function prepare(name, base, path, value, known) {
    if (path.startsWith('@')) {
      const [series] = base.series, [list, part] = path === '@links' ? [series.links, 'links'] : [series.data, 'data'];
      if (path === '@categories') { const axis = [].concat(base.xAxis || base.angleAxis || [])[0]; if (!axis || axis.type && axis.type !== 'category') return null; axis.type = 'category'; axis.data = ODD_CATEGORIES[value](); }
      else if (!list) return null;
      else series[part] = ODD[value](list);
      series.label = { show: true, ...series.label };
      return base;
    }
    const option = base, keys = path.split('.'), series = name.startsWith('series-'), [main] = name.split('-');
    const holder = option.baseOption || option;
    const target = series ? holder.series[0] : [].concat(holder[main])[0];
    if (!Array.isArray(holder[main]) && !series) holder[main] = target;
    for (const mark in marks) if (keys[0] === mark) target[mark] = copy(marks[mark]);
    if (keys[0] === 'areaStyle' || keys[1] === 'areaStyle' || path.includes('areaStyle')) target.areaStyle ??= {};
    if (path.startsWith('backgroundStyle')) target.showBackground = true;
    if (path.startsWith('nameTextStyle') || path.startsWith('nameTruncate') || /^name[GRL]/.test(path)) target.name = 'A longer name';
    if (/^effect\./.test(path)) target.effect = { show: false };
    if (/label|Label|endLabel/.test(path) && series) for (const part of ['label']) if (known.has(`${part}.show`) && !path.startsWith(part)) target[part] = { show: true, ...target[part] };
    // Switches of everything the option is in.
    for (let i = 1; i < keys.length; i++) {
      const outer = keys.slice(0, i), flag = [...outer, 'show'].join('.');
      if (known.has(flag) && flag !== path) assign(target, [...outer, 'show'], true);
      // The normal state has to show what another one restyles.
      const plain = outer.filter(key => !/^(emphasis|blur|select)$/.test(key));
      if (plain.length < outer.length && plain.length && known.has([...plain, 'show'].join('.'))) assign(target, [...plain, 'show'], true);
    }
    const last = keys[keys.length - 1], beside = keys.slice(0, -1), isText = known.has([...beside, 'fontSize'].join('.')) || known.has([...beside, 'textBorderColor'].join('.')), others = { ...COMPANIONS[last], ...(isText && TEXT[last]) };
    for (const key in others) if (read(target, [...beside, key]) === undefined) assign(target, [...beside, key], others[key]);
    if (path.includes('<style_name>')) assign(target, [...keys.slice(0, keys.indexOf('rich')), 'formatter'], '{a|rich} text');
    if (/(^|\.)select\./.test(path) && series) target.selectedMode = 'multiple';
    if (/(^|\.)blur\./.test(path) && series) { target.emphasis = { ...target.emphasis, focus: 'self' }; }
    assign(target, keys, value);
    // The other marks of a component only show with a size or a name.
    return option;
  }

  /** Repeats random numbers for both libraries. */
  const random = Math.random;
  const seeded = seed => () => { seed = seed * 16807 % 2147483647; return seed / 2147483647; };
  const holders = {};
  function draw(lib, option, act) {
    const div = holders[lib === window.echarts ? 'a' : 'b'] ||= document.body.appendChild(Object.assign(document.createElement('div'), { style: `width:${WIDTH}px;height:${HEIGHT}px;position:absolute;left:0;top:0` }));
    Math.random = seeded(7);
    let chart, tip = '';
    try {
      chart = lib.init(div, null, { width: WIDTH, height: HEIGHT });
      chart.setOption(option);
      window.advance(200, 100);
      if (act) { act(chart); window.advance(1200, 200); }
      const box = Array.from(document.querySelectorAll('div')).find(el => el.style.zIndex === '9999999');
      if (box) {
        // The order of declarations doesn't matter.
        for (const el of [box, ...box.querySelectorAll('[style]')]) el.setAttribute('style', Array.from(el.style, key => `${key}:${el.style.getPropertyValue(key)}`).sort().join(';'));
        tip = box.outerHTML;
      }
      const canvas = chart.renderToCanvas({ backgroundColor: '#fff', pixelRatio: 1 });
      const scratch = document.createElement('canvas');
      scratch.width = WIDTH; scratch.height = HEIGHT;
      const ctx = scratch.getContext('2d', { willReadFrequently: true });
      ctx.drawImage(canvas, 0, 0);
      return { tip, canvas: scratch, pixels: ctx.getImageData(0, 0, WIDTH, HEIGHT).data };
    } finally {
      Math.random = random;
      chart?.dispose();
      div.innerHTML = '';
      for (const el of Array.from(document.body.children)) if (el.style.zIndex === '9999999') el.remove();
      window.forgetTimers();
    }
  }

  function actor(name, base, path) {
    const act = base.act;
    delete base.act;
    const series = name.startsWith('series-');
    if (act === 'tip' || (series && /(^|\.)tooltip\./.test(path))) return chart => chart.dispatchAction({ type: 'showTip', seriesIndex: 0, dataIndex: 1 });
    if (/^axisPointer\./.test(path) || /\.axisPointer\./.test(path)) return chart => chart.dispatchAction({ type: 'updateAxisPointer', currTrigger: 'mousemove', x: 230, y: 165 });
    const state = /(^|\.)(emphasis|blur|select|hoverAnimation)(\.|$)/.exec(path)?.[2];
    if (!state) return null;
    const mark = /^mark(Point|Line|Area)/.exec(path)?.[0];
    if (mark || !series) {
      return chart => {
        for (const [x, y] of mark ? window.markPlaces?.[mark] || [] : places[name] || [[210, 150]]) chart.getZr().handler.dispatch('mousemove', { zrX: x, zrY: y, offsetX: x, offsetY: y, stop() {}, event: { zrX: x, zrY: y, offsetX: x, offsetY: y } });
      };
    }
    if (state === 'select') return chart => chart.dispatchAction({ type: 'select', seriesIndex: 0, dataIndex: 1 });
    return chart => chart.dispatchAction({ type: 'highlight', seriesIndex: 0, dataIndex: state === 'blur' ? 2 : 1 });
  }

  /** Runs in both libraries; returns what differs. */
  /** Awkward data also has to give a tooltip. */
  const asked = chart => { chart.setOption({ tooltip: {} }); for (const type of ['highlight', 'downplay', 'showTip']) chart.dispatchAction({ type, seriesIndex: 0, dataIndex: 1 }); };
  function compareOne(name, path, value, known, which, keep) {
    const results = [];
    const count = bases[name](path).length;
    for (let i = 0; i < count; i++) {
      if (which != null && which !== i) continue;
      // Options are not shared, so that nothing one library writes into them reaches the other.
      const make = () => { Math.random = seeded(3); const base = copy(bases[name](path)[i]); Math.random = random; const act = path.startsWith('@') ? asked : actor(name, base, path), option = prepare(name, base, path, value, known); return option && [{ animation: false, stateAnimation: { duration: 0 }, ...option }, act]; };
      const outcome = [window.echarts, window.bchart].map(lib => { try { const made = make(); if (!made) return null; const [option, act] = made; if (option.baseOption) option.baseOption.animation = false; return draw(lib, option, act); } catch (error) { return { error: String(error?.stack || error).split('\n').slice(0, 3).join(' | ') }; } });
      const [a, b] = outcome;
      if (!a) continue;
      if (a.error || b.error) { if (!a.error !== !b.error) results.push({ which: i, error: b.error ? `Bchart: ${b.error}` : `ECharts: ${a.error}` }); continue; }
      let differing = 0, faint = 0;
      const p = new Uint32Array(a.pixels.buffer), q = new Uint32Array(b.pixels.buffer);
      for (let k = 0; k < p.length; k++) {
        if (p[k] === q[k]) continue;
        const o = k * 4, d = Math.abs(a.pixels[o] - b.pixels[o]) + Math.abs(a.pixels[o + 1] - b.pixels[o + 1]) + Math.abs(a.pixels[o + 2] - b.pixels[o + 2]);
        if (d > 90) differing++;
        else if (d > 20) faint++;
      }
      const tips = a.tip !== b.tip;
      if (differing || faint || tips || keep) results.push({ which: i, differing, faint, ...(tips && { tips: [a.tip, b.tip] }), ...(keep && { pictures: [a.canvas.toDataURL(), b.canvas.toDataURL()] }) });
    }
    return results;
  }

  window.prepareSweep = () => {
    for (const lib of [window.echarts, window.bchart]) lib.registerMap('land', land);
  };
  window.sweep = (cases, knownByName, keep) => {
    const known = {};
    for (const name in knownByName) known[name] = new Set(knownByName[name]);
    const out = [];
    for (const { name, path, value, which } of cases) {
      const results = compareOne(name, path, value, known[name], which, keep);
      for (const result of results) out.push({ name, path, value, ...result });
    }
    return out;
  };
})();
