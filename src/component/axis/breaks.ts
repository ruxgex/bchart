// Axis breaks: the torn edges across the plot, the gap in the axis line, their labels, and folding
// them in and out.
import { asc } from '../../util/number.ts';
import { registerAction } from '../../core/registry.ts';
import { breakId, breakPairs, type Break } from '../../coord/scale.ts';
import { labelsOverlap, moveLabel } from '../../label/layout.ts';
import { parseFinder } from '../../model/refer.ts';
import { Group } from '../../render/element.ts';
import { matrix, Point, subPixelOptimize, subPixelOptimizeLine, vector, type Mat } from '../../render/geom.ts';
import { Line, Polygon, Polyline } from '../../render/shapes.ts';

/** The breaks both of whose ends are on the axis. */
function visibleBreaks({ scale }: any): Break[] {
  const ticks = scale.getTicks({ breakTicks: 'only_break' });
  return breakPairs(ticks, (tick: any) => tick.break).map(([start]) => ticks[start].break.parsedBreak);
}
const expand = (axisModel: any, api: any, { start, end }: any) => () => {
  api.dispatchAction({ type: 'expandAxisBreak', breaks: [{ start, end }], [`${axisModel.axis.dim}AxisIndex`]: axisModel.componentIndex });
};

/** Numbers that look random but are the same each time, so that a tear keeps its shape. */
function shreds(seed: string): () => number {
  let state = 2166136261;
  for (let i = 0; i < seed.length; i++) state = Math.imul(state ^ seed.charCodeAt(i), 16777619);
  return () => {
    state = state + 0x6d2b79f5 | 0;
    let t = Math.imul(state ^ state >>> 15, 1 | state);
    t = t + Math.imul(t ^ t >>> 7, 61 | t) ^ t;
    return ((t ^ t >>> 14) >>> 0) / 4294967296;
  };
}

/** What covers the plot, `rect`, where values are left out. */
export function breakAreas(axisModel: any, rect: any, api: any): any[] {
  const { axis } = axisModel;
  if (axis.scale.isBlank() || !axis.scale.hasBreaks?.()) return [];
  const model = axisModel.getModel('breakArea'), least = Math.max(2, model.get('zigzagMinSpan') || 0), most = Math.max(least, model.get('zigzagMaxSpan') || 0);
  const lean = model.get('zigzagAmplitude'), clickable = model.get('expandOnClick'), z = model.get('zigzagZ'), { fill, opacity, stroke, lineWidth, lineDash } = model.getModel('itemStyle').getItemStyle();
  const across = axis.isHorizontal(), top = across ? rect.y : rect.x, bottom = top + (across ? rect.height : rect.width);
  return visibleBreaks(axis).map(({ vmin, vmax, gapReal, breakOption }) => {
    const id = breakId(breakOption), random = shreds(id), sides = asc([vmin, vmax].map(value => axis.toGlobalCoord(axis.dataToCoord(value, true)))).map(at => subPixelOptimize(at, 1, true));
    const edges: number[][][] = [[], []];
    for (let at = top, turn = -1; ; turn = -turn) {
      const end = at >= bottom, shift = end || at === top ? 0 : turn * lean;
      if (end) at = bottom;
      sides.forEach((side, k) => edges[k].push(across ? [side + shift, at] : [at, side + shift]));
      if (end) break;
      at += least + random() * (most - least);
    }
    const group: any = new Group(), style = { stroke, lineWidth, lineDash, fill: 'none' };
    const add = (name: string, el: any) => { el.key = `break_${name}`; el.z = z; group.add(el); };
    group.key = `break_${id}`;
    group.ignoreModelZ = true;
    group.silent = !clickable;
    if (clickable) group.on('click', expand(axisModel, api, breakOption));
    add('a', new Polyline({ shape: { points: edges[0] }, style }));
    if (gapReal !== 0) {
      add('b', new Polyline({ shape: { points: edges[1] }, style }));
      add('c', new Polygon({ shape: { points: edges[0].concat(edges[1].slice().reverse()) }, style: { fill, opacity } }));
    }
    return group;
  });
}

/** The axis line without the parts that are left out. */
export function brokenLine(axisModel: any, transform: Mat, base: any): any[] {
  const { axis } = axisModel, [lo, hi] = asc(axis.getExtent().slice()), out: any[] = [];
  const segment = (from: number, to: number, before: string, after: string) => {
    const align = (a: number[], b: number[]) => {
      const { x1, y1, x2, y2 } = subPixelOptimizeLine({}, { x1: a[0], y1: a[1], x2: b[0], y2: b[1] }, base.style);
      return [[x1, y1], [x2, y2]];
    };
    // Ends line up with ticks.
    const end = (along: number) => align(vector.applyTransform([], [along, 0], transform), vector.applyTransform([], [along, 5], transform))[0];
    const [[x1, y1], [x2, y2]] = align(end(from), end(to)), line = new Line({ shape: { x1, y1, x2, y2 }, ...base });
    line.key = `line_${before}\0${after}`;
    out.push(line);
  };
  const gaps = visibleBreaks(axis).map(({ vmin, vmax, breakOption }) => ({ id: breakId(breakOption), sides: asc([axis.dataToCoord(vmin, true), axis.dataToCoord(vmax, true)]) }));
  let at = lo, before = '';
  for (const { id, sides } of gaps.sort((a, b) => a.sides[0] - b.sides[0])) {
    const from = Math.max(sides[0], lo);
    if (at <= from) segment(at, from, before, id);
    at = Math.min(sides[1], hi);
    before = id;
  }
  if (at <= hi) segment(at, hi, before, '');
  return out;
}

/** Moves the labels at both ends of a break apart, but not further than needed to still sit at their ticks. */
export function separateBreakLabels(axisModel: any, rotation: number, labels: any[]) {
  if (!axisModel.axis.scale.hasBreaks?.()) return;
  const setting = axisModel.get(['breakLabelLayout', 'moveOverlap'], true);
  if (setting !== true && setting !== 'auto') return;
  for (const [start, end] of breakPairs(labels, item => item.info.tick.break)) {
    const pair = [labels[start], labels[end]], move = new Point();
    if (!labelsOverlap(pair[0], pair[1], move, { direction: -(axisModel.axis.inverse ? rotation + Math.PI : rotation), touchThreshold: 0, bidirectional: false })) continue;
    // Seen along the axis.
    const level = matrix.rotate([], matrix.create(), -rotation), seen = pair.map(item => item.transform ? matrix.mul([], level, item.transform) : level);
    const { width, height } = pair[0].localRect, tilt = Math.abs(seen[0][1]);
    let share = 0.5;
    if (width * tilt < 1e-5 || height * tilt < 1e-5) {
      const rects = pair.map((item, i) => item.localRect.clone().applyTransform(seen[i]));
      const middle = new Point((pair[0].label.x + pair[1].label.x) / 2, (pair[0].label.y + pair[1].label.y) / 2).transform(level), dx = move.clone().transform(level).x;
      const edge = (rects[0].x + rects[1].x + rects[dx >= 0 ? 0 : 1].width + dx) / 2 - middle.x, lowest = Math.min(edge, edge - dx), highest = Math.max(edge, edge - dx);
      share = (edge - (highest < 0 ? highest : lowest > 0 ? lowest : 0)) / dx;
    }
    moveLabel(pair[0], -move.x * share, -move.y * share);
    moveLabel(pair[1], move.x * (1 - share), move.y * (1 - share));
  }
}

/** Labels at a break open it when clicked, if the axis reacts to events at all. */
export function breakLabelEvent(axisModel: any, api: any, label: any, data: any, { vmin, vmax, breakOption }: Break) {
  data.break = { start: vmin, end: vmax };
  label.on('click', expand(axisModel, api, breakOption));
}

const AXES = ['xAxis', 'yAxis', 'singleAxis'];
for (const [type, next] of [['expandAxisBreak', () => true], ['collapseAxisBreak', () => false], ['toggleAxisBreak', (open: boolean) => !open]] as [string, (open: boolean) => boolean][]) {
  registerAction({
    type, event: 'axisbreakchanged', update: 'update',
    refineEvent: (results: any[]) => ({ eventContent: { breaks: results.flat() } }),
  }, (payload: any, ecModel: any) => {
    const found = parseFinder(ecModel, payload), changed: any[] = [];
    for (const main of AXES) for (const model of found[`${main}Models`] || []) for (const wanted of payload.breaks || []) {
      const option = wanted && [model.get('breaks', true)].flat().find((brk: any) => brk && brk.start === wanted.start && brk.end === wanted.end);
      if (!option) continue;
      const old = { isExpanded: !!option.isExpanded };
      option.isExpanded = next(old.isExpanded);
      changed.push({ [`${main}Index`]: model.componentIndex, start: option.start, end: option.end, isExpanded: option.isExpanded, old });
    }
    return changed;
  });
}
