// Treemaps: nested tiles whose areas show the values of a hierarchy.
import { isFunction, normalizeCssArray } from '../../util/util.ts';
import { windowOpen } from '../../util/format.ts';
import { makeStyleMapper } from '../../model/model.ts';
import { registerAction, registerChartView } from '../../core/registry.ts';
import { enableHover, stateStyles } from '../../core/states.ts';
import { ChartView } from '../../core/view.ts';
import { motionOf } from '../../core/motion.ts';
import { RoamController } from '../../component/roam.ts';
import { targetNode, treeFocus, type TreeNode } from '../../data/tree.ts';
import { labelModels, setLabel } from '../../label/style.ts';
import { Group } from '../../render/element.ts';
import { Rect } from '../../render/shapes.ts';
import { registerRootAction } from '../helper/hierarchy.ts';
import { breadcrumb } from './breadcrumb.ts';
import { clampZoom, isMeant, zoomOf, ZOOMING, type TileLayout } from './layout.ts';
import type { TreemapSeriesModel } from './model.ts';
import './visual.ts';

/** What was drawn of a node. */
interface Tile { group: any; back?: any; content?: any; width: number; height: number; tiles: Map<string, Tile> }
const DRAG_THRESHOLD = 3, LEVEL = 100, Z2_BACK = 20, Z2_CONTENT = 30;

const lookOf = makeStyleMapper([['fill', 'color'], ['stroke', 'strokeColor'], ['lineWidth', 'strokeWidth'], ['shadowBlur'], ['shadowOffsetX'], ['shadowOffsetY'], ['shadowColor']]);
const edgeOf = (model: any) => ({ ...lookOf(model), fill: model.get('borderColor') });

const KEYS = ['itemStyle', 'label', 'upperLabel', 'emphasis', 'blur', 'select', 'cursor'];
type Scope = ReturnType<typeof scopeOf>;
/** What tiles are drawn with, but for their colours. */
function scopeOf(model: any) {
  const itemStyle = model.getModel('itemStyle'), emphasis = model.getModel('emphasis');
  return {
    model, look: { ...lookOf(itemStyle), stroke: null as any, lineWidth: null as any }, radius: itemStyle.get('borderRadius') || 0, cursor: model.getShallow('cursor'),
    labels: labelModels(model), headers: labelModels(model, 'upperLabel'), name: model.parentModel?.get('name'),
    focus: emphasis.get('focus'), blurScope: emphasis.get('blurScope'), disabled: emphasis.get('disabled'),
  };
}

class TreemapView extends ChartView {
  static type = 'treemap';
  private controller: RoamController;
  private series: TreemapSeriesModel;
  private drawn: Tile = null;
  /** Until then tiles are on their way, and the pointer has no effect. */
  private busyUntil = 0;
  private dragged = [0, 0];

  init(_ecModel: any, api: any) {
    this.controller = new RoamController(api.getZr())
      .on('pan', ({ dx, dy }: any) => { this.pan(dx, dy, api); })
      .on('zoom', ({ scale, originX, originY }: any) => { this.zoom(scale, originX, originY, api); }) as RoamController;
  }

  render(series: TreemapSeriesModel, _ecModel: any, api: any, payload: any) {
    if (!isMeant(payload, series)) return;
    const { layoutInfo } = series, data = series.getData(), { root } = data.tree, type = payload?.type, target = targetNode(payload, ZOOMING, series), before = this.drawn;
    const duration = series.get('animationDurationUpdate'), easing = series.get('animationEasing');
    const moves = !!before && series.get('animation') && (!type || ZOOMING.includes(type)) && !isFunction(duration) && duration > 0;
    const timing = { duration, delay: 0, easing: isFunction(easing) ? 'cubicOut' : easing || 'cubicOut', setToFinal: true };
    const main: any = new Group({ x: layoutInfo.x, y: layoutInfo.y }), tile: Tile = this.drawn = { group: main, width: 0, height: 0, tiles: new Map() };
    this.series = series;
    main.key = 'main';
    for (let i = 0; i < data.count(); i++) data.setItemGraphicEl(i, null);

    const direction = type === 'treemapRootToNode' && target ? payload.direction : null;
    /** New tiles grow from the far corner of what was their parent, or appear in place where they come back into view. */
    const enter = (el: any, node: TreeNode, up: Tile) => {
      const corner = !direction && up?.back ? up.back.shape : { width: 0, height: 0 }, grows = node.parentNode && direction !== 'rollUp', { width: x, height: y } = corner;
      const from = el.isGroup ? grows && { x: 0, y } : { style: { opacity: 0 }, ...(grows && { shape: { x, y, width: 0, height: 0 } }) };
      if (from) el.enter = () => { el.animateFrom(from, timing); };
    };
    /** Tiles that go away shrink into the middle of what is left of their surroundings, or fade below what is entered. */
    const leave = (old: Tile, now: Tile, isTarget: boolean) => {
      const x = now ? now.width / 2 : 0, y = now ? now.height / 2 : 0, gone = { opacity: 0 };
      for (const part of ['back', 'content'] as const) {
        const el = old[part];
        if (!el || now?.[part]) continue;
        el.leave = direction !== 'drillDown' ? { shape: { x, y, width: 0, height: 0 }, style: gone } : isTarget ? { shape: { x: 0, y: 0, width: now.width, height: now.height }, style: gone } : { style: gone };
      }
      for (const [key, child] of old.tiles) {
        if (now?.tiles.has(key)) continue;
        if (direction !== 'drillDown') child.group.leave = { x, y };
        leave(child, null, false);
      }
    };
    const scopes = series.scopes(KEYS, scopeOf);
    const draw = (node: TreeNode, up: Tile, upBefore: Tile) => {
      const layout: TileLayout = node.getLayout(), key = node.getId(), old = upBefore?.tiles.get(key);
      if (!layout?.isInView || (layout.invisible && !(moves && old))) return;
      const { width, height } = layout, group: any = new Group({ x: layout.x, y: layout.y }), own: Tile = { group, width, height, tiles: new Map() };
      group.key = key;
      up.group.add(group);
      up.tiles.set(key, own);
      if (!layout.isAboveViewRoot) this.fill(own, node, layout, series, scopes(node));
      if (moves) {
        if (!old) enter(group, node, upBefore);
        for (const part of ['back', 'content'] as const) if (own[part] && !old?.[part]) enter(own[part], node, upBefore);
      }
      for (const child of node.viewChildren) draw(child, own, old);
      if (moves && old) leave(old, own, node === target);
    };
    draw(root, tile, before);
    if (moves) {
      leave(before, tile, false);
      this.busyUntil = Date.now() + duration;
    } else this.busyUntil = 0;

    main.on('click', (e: any) => { this.click(e, api); });
    this.controller.enable(series.get('roam'), {
      api, component: series, trigger: series.get('roamTrigger'),
      inside: (_e, x, y) => main.getBoundingRect().contain(x - main.x, y - main.y),
    });
    const shown = target || (series.get('leafDepth', true) != null ? series.getViewRoot() : this.find(api.getWidth() / 2, api.getHeight() / 2, !before)) || root;
    const path = breadcrumb(series, api, shown, node => { if (!this.isBusy()) this.go(node.isAncestorOf(series.getViewRoot()) ? 'treemapRootToNode' : 'treemapZoomToNode', node, api); });
    if (path) { path.key = `path ${path.id}`; path.leave = null; }
    // Labels of new tiles fade in at the usual pace, even when the tiles themselves do not move.
    const base = motionOf(series), still = (): any => null, along = moves ? () => timing : still;
    this.paint([main, path], base || moves ? { labels: true, enter: base?.enter || still, update: along, leave: along } : null);
  }

  private fill(tile: Tile, node: TreeNode, layout: TileLayout, series: TreemapSeriesModel, scope: Scope) {
    const data = series.getData(), i = node.dataIndex, { width, height, group } = tile, { borderWidth, upperHeight, upperLabelHeight } = layout, { model, cursor } = scope;
    const isParent = node.viewChildren.length > 0, style = node.getVisual('style');
    const rect = (key: string, z2: number, shape: any, fill: any, stateLook: (model: any) => any) => {
      shape.r = scope.radius;
      const el: any = new Rect({ shape, z2: node.depth * LEVEL + z2 });
      el.key = key;
      el.useStyle({ ...scope.look, fill: fill ?? null });
      el.buildStates = () => { stateStyles(el, model, 'itemStyle', stateLook); };
      group.add(el);
      return el;
    };
    const back = tile.back = rect('back', Z2_BACK, { x: 0, y: 0, width, height }, style.stroke, edgeOf);
    if (isParent) {
      if (upperLabelHeight) this.label(back, node, scope, layout, series, style.stroke, { x: borderWidth, y: 0, width: width - 2 * borderWidth, height: upperHeight });
    } else {
      const content = tile.content = rect('content', Z2_CONTENT, { x: borderWidth, y: borderWidth, width: Math.max(width - 2 * borderWidth, 0), height: Math.max(height - 2 * borderWidth, 0) }, style.fill, lookOf);
      content.culling = true;
      back.disableMorphing = true;
      if (style.decal) content.style.decal = style.decal;
      if (cursor) content.cursor = cursor;
      this.label(content, node, scope, layout, series, style.fill, null);
    }
    const target = isParent ? back : group;
    data.setItemGraphicEl(i, target);
    enableHover(target, treeFocus(node, scope.focus), scope.blurScope, scope.disabled);
  }
  private label(el: any, node: TreeNode, scope: Scope, layout: TileLayout, series: TreemapSeriesModel, color: any, header: any) {
    const models = header ? scope.headers : scope.labels, name = node.getRawItem()?.name ?? scope.name;
    setLabel(el, models, {
      defaultText: models.normal.getShallow('show') && name != null ? `${name}` : null, inheritColor: color, defaultOpacity: node.getVisual('style').opacity,
      labelFetcher: series, labelDataIndex: node.dataIndex,
    });
    const label = el.getTextContent();
    if (!label) return;
    const [top, right, bottom, left] = normalizeCssArray(label.style.padding || 0), icon = !header && layout.isLeafRoot && series.get('drillDownIcon', true);
    const mark = (style: any) => { if (icon && style?.text != null) style.text = `${icon} ${style.text}`; };
    if (header) { el.setTextConfig({ layoutRect: header }); label.disableLabelLayout = true; }
    label.setStyle({ truncateMinChar: 2, lineOverflow: 'truncate' });
    mark(label.style);
    if (icon) {
      const build = label.buildStates;
      label.buildStates = () => { build?.(); mark(label.states.emphasis?.style); };
    }
    // Tiles change their size while they move, and the text is cut to fit.
    label.beforeUpdate = () => {
      const { width, height } = header || el.shape, w = Math.max(width - left - right, 0), h = Math.max(height - top - bottom, 0);
      if (label.style.width !== w || label.style.height !== h) label.setStyle({ width: w, height: h });
    };
  }

  // ---- moving around

  private isBusy() { return Date.now() < this.busyUntil; }
  private send(type: string, api: any, extra: any) { api.dispatchAction({ type, from: this.uid, seriesId: this.series.id, ...extra }); }
  private go(type: string, node: TreeNode, api: any) { this.send(type, api, { targetNode: node }); }
  private pan(dx: number, dy: number, api: any) {
    const at = this.series.getData().tree.root.getLayout(), { dragged } = this;
    if (this.isBusy() || !at) return;
    dragged[0] += dx;
    dragged[1] += dy;
    if (Math.abs(dragged[0]) <= DRAG_THRESHOLD && Math.abs(dragged[1]) <= DRAG_THRESHOLD) return;
    const [x, y] = dragged;
    this.dragged = [0, 0];
    this.send('treemapMove', api, { rootRect: { x: at.x + x, y: at.y + y, width: at.width, height: at.height } });
  }
  private zoom(scale: number, originX: number, originY: number, api: any) {
    const { series } = this, { layoutInfo: box } = series, at = series.getData().tree.root.getLayout();
    if (this.isBusy() || !at) return;
    const now = zoomOf(box, at), ratio = clampZoom(now * scale, series) / now, x = originX - box.x, y = originY - box.y;
    this.send('treemapRender', api, { rootRect: { x: x + (at.x - x) * ratio, y: y + (at.y - y) * ratio, width: at.width * ratio, height: at.height * ratio } });
  }
  private click(e: any, api: any) {
    const how = this.series.get('nodeClick', true), node = !this.isBusy() && how && this.find(e.offsetX, e.offsetY);
    if (!node) return;
    if (node.getLayout().isLeafRoot) this.go('treemapRootToNode', node, api);
    else if (how === 'zoomToNode') this.go('treemapZoomToNode', node, api);
    else if (how === 'link') {
      const model = node.getModel(), link = model.get('link', true);
      if (link) windowOpen(link, model.get('target', true) || 'blank');
    }
  }
  /**
   * The innermost tile at a point of the canvas. As in ECharts, the path is just the root when a chart first appears,
   * unless a tile covers more than half of it both ways; `bySize` finds that one from the middle of the canvas.
   */
  private find(x: number, y: number, bySize?: boolean): TreeNode {
    const { series } = this, { x: left, y: top } = bySize ? { x: 0, y: 0 } : series.layoutInfo;
    let found: TreeNode = null;
    const visit = (node: TreeNode, px: number, py: number) => {
      const at: TileLayout = node.getLayout();
      if (!at?.isInView) return;
      const dx = bySize ? px : px - at.x, dy = bySize ? py : py - at.y;
      if (!at.isAboveViewRoot) {
        if (dx < 0 || dy < 0 || dx > at.width || dy > at.height) return;
        found = node;
      }
      for (const child of node.viewChildren) visit(child, dx, dy);
    };
    visit(series.getData().tree.root, x - left, y - top);
    return found;
  }

  remove() { this.controller.disable(); this.drawn = null; this.busyUntil = 0; this.paint([], null); }
  dispose() { this.controller.dispose(); }
}
registerChartView(TreemapView);
for (const type of ['treemapZoomToNode', 'treemapRender', 'treemapMove']) registerAction({ type, update: 'updateView' }, () => {});
registerRootAction('treemap', ['treemapZoomToNode']);
