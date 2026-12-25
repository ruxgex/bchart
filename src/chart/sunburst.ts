// Sunbursts: a hierarchy as rings around a circle, each node a sector outside that of its parent.
import { extend, isArray, isFunction, isNumber, isString } from '../util/util.ts';
import { windowOpen } from '../util/format.ts';
import { lift } from '../util/color.ts';
import { isRadianAroundZero, parsePercent } from '../util/number.ts';
import { conditionFromPayload } from '../model/refer.ts';
import { registerModel } from '../model/component.ts';
import { COLORS } from '../model/theme.ts';
import { registerAction, registerChartView, registerLayout, registerVisual } from '../core/registry.ts';
import { enableHover } from '../core/states.ts';
import { ChartView } from '../core/view.ts';
import { motionOf } from '../core/motion.ts';
import { targetNode, treeFocus, type TreeNode } from '../data/tree.ts';
import { sectorRadius } from '../label/sector.ts';
import { labelModels, STATES, textStyle } from '../label/style.ts';
import { Sector } from '../render/shapes.ts';
import { Text } from '../render/text.ts';
import { branchName, HierarchySeriesModel, registerRootAction } from './helper/hierarchy.ts';

const TURN = Math.PI * 2, RADIAN = Math.PI / 180;

export class SunburstSeriesModel extends HierarchySeriesModel {
  static type = 'series.sunburst';
}
Object.assign(SunburstSeriesModel.prototype, { ignoreStyleOnData: true });
registerModel(SunburstSeriesModel);

/** Orders the children below a node, for good. */
function sortBelow(root: TreeNode, how: any) {
  const sign = how === 'asc' ? 1 : -1;
  root.eachNode((node: TreeNode) => {
    if (node.children.length < 2) return;
    const items = node.children.map(child => { const value = child.getValue(); return { child, value, dataIndex: child.dataIndex, params: { depth: child.depth, height: child.height, dataIndex: child.dataIndex, getValue: () => value } }; });
    items.sort(isFunction(how) ? (a, b) => how(a.params, b.params) : (a, b) => ((a.value - b.value) * sign || (b.dataIndex - a.dataIndex) * sign));
    node.children = items.map(item => item.child);
  });
}

registerLayout((ecModel: any, api: any) => {
  ecModel.eachSeriesByType('sunburst', (series: SunburstSeriesModel) => {
    const both = (value: any, first = value) => (isArray(value) ? value : [first, value]), width = api.getWidth(), height = api.getHeight(), half = Math.min(width, height) / 2;
    const center = both(series.get('center')), radius = both(series.get('radius'), 0), cx = parsePercent(center[0], width), cy = parsePercent(center[1], height);
    const inner = parsePercent(radius[0], half), outer = parsePercent(radius[1], half), start = -series.get('startAngle') * RADIAN, least = series.get('minAngle') * RADIAN;
    const viewRoot = series.getViewRoot(), { root } = series.getData().tree, sort = series.get('sort'), clockwise = series.get('clockwise'), sign = clockwise ? 1 : -1;
    if (sort != null) sortBelow(viewRoot, sort);
    const sum = viewRoot.getValue(), unit = TURN / (sum || viewRoot.children.filter(child => !isNaN(child.getValue())).length), even = sum === 0 && series.get('stillShowZeroSum');
    // Away from the root, the innermost ring leads back up.
    const offset = viewRoot.depth > 0 ? -1 : 1, step = (outer - inner) / (viewRoot.height - offset || 1);
    /** Returns the angle a node takes up. */
    const place = (node: TreeNode, from: number): number => {
      let turn = 0;
      if (node !== root) {
        const angle = Math.max(even ? unit : node.getValue() * unit, least), ring = node.depth - viewRoot.depth - offset, level = series.levelModels[node.depth]?.option;
        const [r0, r] = level?.radius ?? [level?.r0, level?.r];
        turn = sign * angle;
        node.setLayout({
          angle, startAngle: from, endAngle: from + turn, clockwise, cx, cy,
          r0: r0 != null ? parsePercent(r0, half) : inner + step * ring, r: r != null ? parsePercent(r, half) : inner + step * (ring + 1),
        });
      }
      let at = from;
      for (const child of node.children) at += place(child, at);
      return turn;
    };
    if (viewRoot.depth > 0) root.setLayout({ angle: TURN, startAngle: start, endAngle: start + TURN, clockwise, cx, cy, r0: inner, r: inner + step });
    place(viewRoot, start);
  });
});

registerVisual((ecModel: any) => {
  const scope = {};
  ecModel.eachSeriesByType('sunburst', (series: SunburstSeriesModel) => {
    const data = series.getData(), { root } = data.tree, styleOf = series.scopes(['itemStyle'], model => model.getModel('itemStyle').getItemStyle());
    root.eachNode((node: TreeNode) => {
      const style = { ...styleOf(node) };
      if (!style.fill) {
        const color = node === root ? COLORS.neutral50 : series.getColorFromPalette(branchName(node), scope);
        style.fill = node.depth > 1 && isString(color) ? lift(color, (node.depth - 1) / (root.height - 1) * 0.5) : color;
      }
      extend(data.ensureUniqueItemVisual(node.dataIndex, 'style'), style);
    });
  });
});

const full = (angle: number) => { const turns = angle % TURN; return turns < 0 ? turns + TURN : turns; };

const textConfig = (label: any, model: any, fill: any) => ({ outsideFill: label.get('color') === 'inherit' ? fill : null, inside: (label.get('position') ?? model.get(['label', 'position'])) !== 'outside' });

const KEYS = ['itemStyle', 'label', 'emphasis', 'blur', 'select', 'cursor'];
type Scope = ReturnType<typeof scopeOf>;
/** What sectors are drawn with, but for their colours. */
function scopeOf(model: any) {
  const emphasis = model.getModel('emphasis'), labels = labelModels(model), { normal } = labels;
  /** The settings of a label in a state; one without settings of its own takes the normal ones. */
  const settings = (own: any, state: boolean) => {
    const get = (key: string) => own.get(key) ?? normal.get(key);
    return { rotate: get('rotate'), distance: get('distance') || 0, align: get('align'), outside: get('position') === 'outside', style: { ...textStyle(own, {}, null, state, true), verticalAlign: get('verticalAlign') || 'middle' }, show: own.get('show') };
  };
  let states: any;
  return {
    model, itemStyle: model.getModel('itemStyle'), cursor: model.getShallow('cursor'), focus: emphasis.get('focus'), blurScope: emphasis.get('blurScope'), disabled: emphasis.get('disabled'),
    normal, least: normal.get('minAngle'), silent: !!normal.get('silent'), plain: settings(normal, false),
    states: () => states ||= Object.fromEntries(STATES.map(name => [name, settings(labels[name], true)])),
  };
}

class SunburstView extends ChartView {
  static type = 'sunburst';

  render(series: SunburstSeriesModel, _ecModel: any, api: any) {
    const data = series.getData(), { root } = data.tree, viewRoot = series.getViewRoot(), sectors: any[] = [], zeros = series.get('renderLabelForZeroData');
    const jump = (node: TreeNode) => { if (node !== series.getViewRoot()) api.dispatchAction({ type: 'sunburstRootToNode', from: this.uid, seriesId: series.id, targetNode: node }); };
    for (let i = 0; i < data.count(); i++) data.setItemGraphicEl(i, null);
    const scopes = series.scopes(KEYS, scopeOf);
    viewRoot.eachNode((node: TreeNode) => {
      if (node === root || !(zeros || node.getValue())) return;
      const sector = this.sector(series, node, scopes(node));
      sectors.push(sector);
      if (node !== viewRoot) sector.on('click', () => {
        const model = node.getModel(), how = model.get('nodeClick'), link = model.get('link');
        if (how === 'rootToNode') jump(node);
        else if (how === 'link' && link) windowOpen(link, model.get('target', true) || '_blank');
      });
    });
    if (viewRoot !== root) {
      const back = this.sector(series, root, scopes(root));
      back.on('click', () => { jump(viewRoot.parentNode); });
      sectors.push(back);
    }
    const motion = motionOf(series);
    this.paint(sectors, motion && { ...motion, leave: () => null });
  }

  private sector(series: SunburstSeriesModel, node: TreeNode, scope: Scope): any {
    const layout = node.getLayout(), { model } = scope, style = node.getVisual('style');
    const { angle, ...shape } = layout, el: any = new Sector({ shape: { ...shape, cornerRadius: sectorRadius(scope.itemStyle, shape) ?? 0 }, z2: 2 });
    el.key = node.getId();
    el.enter = { shape: { r: layout.r0 } };
    el.useStyle({ ...style, lineJoin: 'bevel' });
    if (scope.cursor) el.cursor = scope.cursor;
    el.buildStates = () => {
      for (const name of STATES) {
        const own = model.getModel([name, 'itemStyle']), state = el.ensureState(name), corner = sectorRadius(own, shape);
        state.style = own.getItemStyle();
        if (corner) state.shape = { cornerRadius: corner };
        state.textConfig = textConfig(model.getModel([name, 'label']), model, state.style.fill);
      }
    };
    this.label(el, series, node, scope, layout);
    series.getData().setItemGraphicEl(node.dataIndex, el);
    enableHover(el, treeFocus(node, scope.focus), scope.blurScope, scope.disabled);
    return el;
  }
  private label(el: any, series: SunburstSeriesModel, node: TreeNode, scope: Scope, { startAngle, endAngle, r0, r, cx, cy }: any) {
    const angle = endAngle - startAngle, middle = (startAngle + endAngle) / 2, { least } = scope, label: any = new Text({ z2: 4 });
    /** How the label looks and lies in a state. */
    const dress = ({ rotate, distance, align: side, outside, style }: Scope['plain'], into: any, name?: string) => {
      const text = series.getFormattedLabel(node.dataIndex, name || 'normal') || (name ? null : node.name);
      const facing = full(rotate === 'tangential' ? Math.PI / 2 - middle : middle), flips = facing > Math.PI / 2 && !isRadianAroundZero(facing - Math.PI / 2) && facing < Math.PI * 1.5;
      let align: string, at: number, turn = 0;
      if (outside) { at = r + distance; align = flips ? 'right' : 'left'; }
      else if (side === 'left') { at = r0 + distance; align = flips ? 'right' : 'left'; }
      else if (side === 'right') { at = r - distance; align = flips ? 'left' : 'right'; }
      else { at = r0 === 0 && isRadianAroundZero(angle - TURN) ? 0 : (r + r0) / 2; align = 'center'; }
      if (rotate === 'radial') turn = full(-middle) + (flips ? Math.PI : 0);
      else if (rotate === 'tangential') turn = full(Math.PI / 2 - middle) + (flips ? Math.PI : 0);
      else if (isNumber(rotate)) turn = rotate * RADIAN;
      into.x = at * Math.cos(middle) + cx;
      into.y = at * Math.sin(middle) + cy;
      into.rotation = full(turn);
      return { ...style, ...(text ? { text } : null), align };
    };
    label.useStyle(dress(scope.plain, label));
    const place = { x: label.x, y: label.y, rotation: label.rotation };
    label.silent = scope.silent;
    label.ignore = !(scope.plain.show && !(least != null && Math.abs(angle) < least * RADIAN));
    label.buildStates = () => {
      const settings: any = scope.states();
      for (const name of STATES) {
        const state = label.ensureState(name), { show } = settings[name];
        state.style = dress(settings[name], state, name);
        // What stays the same is left to the normal state, which may be on its way.
        if (state.x === place.x && state.y === place.y && state.rotation === place.rotation) { delete state.x; delete state.y; delete state.rotation; }
        if (show != null) state.ignore = !show;
      }
    };
    el.setTextContent(label);
    el.setTextConfig(textConfig(scope.normal, scope.model, el.style.fill));
  }

  containPoint([x, y]: number[], series: any): boolean {
    const layout = series.getData().getItemLayout(0), distance = layout && Math.hypot(x - layout.cx, y - layout.cy);
    return !!layout && distance <= layout.r && distance >= layout.r0;
  }
}
registerChartView(SunburstView);
registerRootAction('sunburst');

/** The names highlighting had before all charts shared the same actions. */
const legacy = (type: string, now: string) => registerAction({ type, update: 'none' }, (payload: any, ecModel: any, api: any) => {
  const next = { ...payload, type: now };
  ecModel.eachComponent(conditionFromPayload(payload, 'series', 'sunburst'), (series: SunburstSeriesModel) => {
    const node = targetNode(payload, [type], series);
    if (node) next.dataIndex = node.dataIndex;
  });
  api.dispatchAction(next);
});
legacy('sunburstHighlight', 'highlight');
legacy('sunburstUnhighlight', 'downplay');
