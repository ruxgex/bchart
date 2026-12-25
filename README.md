# Bchart

A stupidly fast charting library, compatible with the [Apache ECharts](https://echarts.apache.org) API.

> [!WARNING]
> **This project is 100% vibecoded. Use it at your own risk.** It is not made for production use, and neither is Blood, the language its core is written in. It is just a fun experiment to try if you have very data-intensive applications.

**[Website: live comparison with ECharts, documentation and examples](https://ruxgex.github.io/bchart/)**

- **The API you know.** Options, events, actions, themes, datasets, custom series and server-side rendering work as in ECharts 6.1. All 23 chart types and all components are built in.
- **A compiled core.** Number crunching, layouts and the painting of long series run in a WebAssembly module written in [Blood](https://github.com/anomalyco/blood), with SIMD. TypeScript takes care of options, text, events and animation.
- **One file, no dependencies.** 400 KB gzipped with the core inside; the full build of ECharts has 368 KB.

```js
import * as echarts from 'bchart';

const chart = echarts.init(document.getElementById('main'));
chart.setOption({
  tooltip: {},
  xAxis: { data: ['Mon', 'Tue', 'Wed', 'Thu', 'Fri'] },
  yAxis: {},
  series: [{ type: 'bar', data: [23, 24, 18, 25, 27] }],
});
```

Any [ECharts example](https://echarts.apache.org/examples) or [option](https://echarts.apache.org/en/option.html) is documentation for Bchart too.

## Install

Bchart is not on npm yet. Build it once, then install the folder:

```sh
cd bcharts && npm install && npm run build
cd ../your-project && npm install ../bcharts
```

`import` and `require` both work. For a script tag take `dist/bchart.min.js`: it sets `window.bchart`, and `window.echarts` too if there is none.

**To replace ECharts without touching your code**, install Bchart under its name

```json
"dependencies": { "echarts": "file:../bcharts" }
```

or give your bundler the alias `{ echarts: 'bchart' }`. `echarts/core`, `echarts/charts`, `echarts/theme/…`, `echarts/i18n/…` and the types are all there. `echarts.version` is the version of ECharts that Bchart is compatible with, `echarts.bchartVersion` its own.

**Requirements.** A browser with WebAssembly SIMD, which Chrome and Edge have since version 91, Firefox since 89 and Safari since 16.4, or Node 18. So far Bchart has only been tested in Chrome 159 and Node 22 on Linux. Pages with a Content-Security-Policy have to allow `script-src 'wasm-unsafe-eval'`.

## Speed

Milliseconds from `setOption` to the finished picture, for a new chart and for new data in it: median of three runs of `npm run bench` in Chrome 159 on a laptop (Core i7-1165G7, integrated graphics). Every number includes waiting for the next frame, up to 17 ms, which is most of it for small charts.

| | First: ECharts | Bchart | Update: ECharts | Bchart |
| --- | ---: | ---: | ---: | ---: |
| Line, 1,000 points | 20 | 17 | 18 | 16 |
| Line, 100,000 | 110 | 35 | 116 | 31 |
| Line, 1,000,000 | 102 | 32 | 83 | 29 |
| 20 lines of 10,000 | 185 | 56 | 184 | 56 |
| Bars, 1,000 | 31 | 27 | 28 | 22 |
| Bars, 10,000 | 122 | 39 | 111 | 29 |
| Bars, 100,000 | 820 | 35 | 918 | 39 |
| Scatter, 1,000 points | 37 | 25 | 24 | 21 |
| Scatter, 10,000 | 417 | 20 | 408 | 16 |
| Scatter, 1,000,000 | 1,245 | 62 | 1,192 | 59 |
| Scatter with a visual map, 100,000 | 14,692 | 59 | 14,765 | 50 |
| Candlesticks, 200,000 | 1,236 | 41 | 1,274 | 37 |
| Heatmap, 100 × 100 | 401 | 33 | 390 | 30 |
| Heatmap, 500 × 400 | – | 134 | – | 103 |
| Routes, 100,000 | 123 | 54 | 154 | 39 |
| Network, 4,000 nodes and 12,000 edges | 412 | 74 | 460 | 54 |
| Force layout, 1,000 nodes | 3,645 | 616 | 3,823 | 624 |
| Parallel axes, 20,000 × 8 | 1,174 | 156 | 1,164 | 151 |
| Treemap, 4,000 nodes | 216 | 98 | 189 | 116 |
| Pie, 100 slices | 25 | 22 | 21 | 20 |

**Against TanStack Charts.** [TanStack Charts](https://tanstack.com/charts) 1.6.1 has an API of its own, so only the cases with a plain counterpart are compared. Same data, same machine, one run of `npm run bench`; it draws on its Canvas renderer (the default is SVG) without animation.

| | First: ECharts | TanStack | Bchart | Update: ECharts | TanStack | Bchart |
| --- | ---: | ---: | ---: | ---: | ---: | ---: |
| Line, 1,000 points | 19 | 27 | 19 | 17 | 20 | 16 |
| Line, 100,000 | 95 | 305 | 28 | 104 | 255 | 33 |
| Line, 1,000,000 | 105 | 3,465 | 32 | 79 | 2,865 | 31 |
| 20 lines of 10,000 | 183 | 496 | 54 | 180 | 490 | 54 |
| Bars, 1,000 | 31 | 30 | 24 | 27 | 23 | 23 |
| Bars, 10,000 | 118 | 79 | 39 | 110 | 66 | 30 |
| Bars, 100,000 | 825 | 623 | 45 | 902 | 524 | 35 |
| Scatter, 1,000 points | 33 | 34 | 25 | 24 | 24 | 19 |
| Scatter, 10,000 | 416 | 76 | 19 | 406 | 70 | 17 |
| Scatter, 100,000 | 129 | 591 | 22 | 121 | 510 | 22 |
| Scatter, 1,000,000 | 1,270 | 7,413 | 60 | 1,214 | 7,358 | 58 |
| Heatmap, 100 × 100 | 401 | 76 | 31 | 390 | 66 | 25 |
| Heatmap, 500 × 400 | – | 967 | 130 | – | 868 | 108 |

TanStack Charts gets every row here; its documentation advises aggregating large data first, which this does not measure. Its bars are given as `y1: 0, y2`: with `y` alone, `barY` stacks them, which takes about 40 s for 10,000 bars. Its heatmap cells have ten colours instead of a continuous scale.

ECharts draws many long series in portions, so that the page can react in between; Bchart draws them in one go. The longest time without a reaction was still shorter with Bchart, or about the same, in all but three cases of the benchmark: 20,000 lines on parallel axes (156 against 52 ms), points added to a million others (63 against 40 ms) and routes (54 against 41 ms).

Steps such as zooming and moving are as fast or faster, too: 14 instead of 30 ms for zooming a line of 100,000 points, 55 instead of 130 ms for moving a map of 3,000 regions. ECharts is ahead where the pointer moves over many separate elements, because it draws what is highlighted on a layer of its own: 1.9 against 4.2 ms per move on that map, 2.0 against 13.3 ms on calendars of eight years. (These were measured separately and are not part of `npm run bench`.)

## Compatibility

Every claim here comes from a script in `compat/` that runs ECharts 6.1 and Bchart side by side in Chrome. Pictures are compared pixel by pixel, without counting the empty background.

| Compared | Cases | Result |
| --- | --- | --- |
| Pictures of the official examples and of 25 more charts | 315 | 300 agree to 99 % or more, 308 to 95 % or more |
| … as SVG | 315 | 292 and 300 |
| … as SVG text made on the server | 315 | 285 and 299 |
| … in the dark theme | 315 | 302 and 308 |
| … at twice the resolution | 315 | 300 and 306 |
| Opening animations, at six moments | 315 | 278 agree to 99 % or more all the way |
| One item hovered, clicked, left: picture, tooltip, events | 3 × 315 | 298, 296 and 299 the same |
| Dragging, zooming, brushing, touch and more | 279 | 242 the same in picture, tooltip and events |
| Which item is under the pointer, all over the chart | 315 | 288 agree to 99 % or more |
| 21 kinds of changes afterwards: new data, theme, size, … | 21 × 315 | 6,243 agree to 99 % or more, 6,400 to 95 % or more |
| Every documented option, with several values each | 115,523 | 4,293 look different; in more than 2,800 of these ECharts throws an error, Bchart never does |
| Data with gaps, repeated names, texts, nothing at all, … | 874 | 50 look different; in 27 of these ECharts throws an error, Bchart never does |
| The 3D examples of echarts-gl | 60 | 53 agree to 99 % or more; the rest starts in random places or keeps moving |

What remains different has been looked at. It is chance (networks that start in random places), animations caught at another moment, rounding where thousands of transparent marks lie on top of each other, or one of the differences [below](#what-is-different).

## Long series

On a canvas, the core paints a long series (more than 2,000 items, without labels and animation) as one picture. There is nothing to configure: tooltips, hovering, selecting, brushing and visual maps still work item by item. `large: true` is respected where it changes the look, but not needed for speed.

Flat typed arrays are the fastest input, and `appendData` costs as much as the rows it adds, not as much as those already there:

```js
chart.setOption({
  xAxis: {}, yAxis: {},
  series: [{ type: 'scatter', symbolSize: 2, dimensions: ['x', 'y'], data: points }], // Float64Array [x0, y0, x1, y1, …]
});
socket.onmessage = event => chart.appendData({ seriesIndex: 0, data: new Float64Array(event.data) });
```

Unlike in ECharts, axes, sliders and bar widths follow the added rows, `appendData` also works for datasets, and the added rows survive later option changes.

## On the server

```js
const chart = echarts.init(null, null, { renderer: 'svg', ssr: true, width: 600, height: 400 });
chart.setOption(option);
const svg = chart.renderToSVGString(); // { cssAnimation: false, cssEmphasis: false, useViewBox: false } to leave parts out
chart.dispose();
```

The text contains opening animations and hover styles as CSS, and the same option always gives the same text. `hydrate` from `bchart/ssr/client` reports clicks on it without loading the library.

Charts can also be drawn on a canvas for Node, for example with `@napi-rs/canvas`:

```js
echarts.setPlatformAPI({ createCanvas: () => createCanvas(32, 32) });
const canvas = createCanvas(600, 400), chart = echarts.init(canvas);
chart.setOption({ ...option, animation: false });
const png = canvas.toBuffer('image/png');
```

## What is different

**Not there**

- Everything is built in. `echarts.use()` is accepted and has nothing to do, so there is no smaller build for a few charts.
- `extension/bmap`, and imports from inside ECharts other than those in the `exports` of [package.json](package.json).
- `useDirtyRect` is accepted without an effect.

**Extensions.** echarts-gl 2.1 (as its script or `echarts-gl/dist/echarts-gl.js`; its ES modules import the insides of ECharts), echarts-wordcloud, echarts-liquidfill and echarts-stat work.

**On purpose.** Where ECharts 6.1 has a bug or a rough edge, Bchart does not copy it:

- *Long series* appear at once instead of in portions, with cleaner edges, and thousands of faint lines add up to the right colour. Large scatter series honour visual maps and item styles. Highlighted lines of long series stay below the axes.
- *Animations* that are interrupted go on from where they are. Items that join into one or split, removed areas, end labels and sectors do not jump or blink. A new size of the chart shows at once.
- *Data* with gaps, repeated names, cycles or texts for numbers does not throw; what can be drawn is drawn. The option and data you pass in are never changed, and options from JSON cannot reach prototypes.
- *Graph:* edge labels show the value of the edge, pinned nodes stay pinned after dragging, edges coloured `'source'` or `'target'` take the node's own colour, categories given by name pass on their options.
- *Sankey:* updates glide, gaps shrink when they alone would fill the height, dragging follows the zoom, a cycle logs an error.
- *Chord:* a link from a node to itself has both its ends, and plain colours fill the ribbon.
- *Treemap:* colours stay the same when drilling down, and an action on one treemap leaves the others alone.
- *Theme river, single axis, inverted and circular category axes:* vertical layouts work, and ticks lie between the bands everywhere.
- *Parallel:* `axisAreaSelect` sent by code shows the area, too.
- *Timeline:* the steps of time and value timelines can be clicked and have their own look and tooltip.
- *Custom series:* `textContent: false` removes the text, `leaveAnimation` is honoured, `renderItem` runs in the order of the data.
- *Maps:* `convertFromPixel` undoes `convertToPixel` with a projection, too. Nothing is added to a map that happens to be called `china`.
- *Legend:* `'\n'` always breaks the line. *Heatmaps* keep the alpha of their colours. *Decals* with an opacity are painted once.
- *Touch:* pinching follows the fingers, slow taps still click, and a touch the browser takes over ends the drag.
- *Server output:* labels show their final numbers, only the last update is animated, force layouts are finished, timelines do not play, `prefers-reduced-motion` is respected.

## Working on Bchart

| Folder | |
| --- | --- |
| `core/` | The kernels in Blood: columns, sampling, curves, rasterizing, spatial index, layouts. They keep no state; `abi.blood` is what the outside sees. |
| `src/` | The shell in TypeScript: options, data, coordinate systems, components, charts, text, events, canvas and SVG painters. |
| `test/` | Unit tests. |
| `compat/` | The comparisons with ECharts. |
| `bench/` | The benchmark. |

```sh
npm run build        # everything in dist/
npm run check        # types
npm test             # unit tests; some of them need Chrome
npm run test:core    # tests of the kernels
npm run bench        # speed next to ECharts
npm run compat       # pictures of the examples next to those of ECharts, in compat/out
npm run site         # the website in site-dist/, after a build
```

The compiled core is part of the sources (`src/wasm/module.ts`), so only changes to `core/` need [Blood](https://github.com/anomalyco/blood) 0.0.22, together with `wasm-ld` and a Clang that can compile for wasm32 (`BLOOD_WASM_LD` and `BLOOD_CC` say where they are). The comparisons need a checkout of the ECharts examples; the scripts say how to get it. `CHROME` sets the browser.

## License

Apache-2.0. Bchart is an independent project, not affiliated with the Apache Software Foundation. [NOTICE](NOTICE) lists what it takes over from ECharts, zrender and d3.
