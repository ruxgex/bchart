// The path to the node in the middle of a treemap.
import { getLayoutRect, layoutReference, positionElement } from '../../util/layout.ts';
import { ecData, enableHover } from '../../core/states.ts';
import { treePath, type TreeNode } from '../../data/tree.ts';
import { textStyle } from '../../label/style.ts';
import { Group } from '../../render/element.ts';
import { Polygon } from '../../render/shapes.ts';
import { Text } from '../../render/text.ts';
import type { TreemapSeriesModel } from './model.ts';

const PADDING = 8, GAP = 8, ARROW = 5, Z2 = 1e5;

/** `isFirst` items have a straight left side, `isLast` ones no arrow. */
function outline(x: number, width: number, height: number, isFirst: boolean, isLast: boolean) {
  const left = isFirst ? x : x - ARROW, points = [[left, 0], [x + width, 0]];
  if (!isLast) points.push([x + width + ARROW, height / 2]);
  points.push([x + width, height], [left, height]);
  if (!isFirst) points.push([x, height / 2]);
  return points;
}

export function breadcrumb(series: TreemapSeriesModel, api: any, target: TreeNode, select: (node: TreeNode) => void): any {
  const model = series.getModel('breadcrumb');
  if (!model.get('show') || !target) return null;
  const group = new Group(), itemStyle = model.getModel('itemStyle'), emphasis = model.getModel('emphasis'), text = itemStyle.getModel('textStyle'), place = model.option, container = layoutReference(series, api).rect;
  const position = { left: place.left, right: place.right, top: place.top, bottom: place.bottom }, room = getLayoutRect(position, container).width, least = model.get('emptyItemWidth'), height = model.get('height');
  const items = target.getAncestors(true).map(node => {
    const given = node.getModel().get('name'), name = given == null ? '' : `${given}`;
    return { node, name, width: Math.max(text.getTextRect(name).width + PADDING * 2, least) };
  });
  let total = items.reduce((sum, { width }) => sum + width + GAP, 0), x = 0;
  items.forEach(({ node, name, width }, i) => {
    // Where the path is too long, the items at its start lose their names.
    if (total > room) { total -= width - least; width = least; name = null; }
    const el: any = new Polygon({ shape: { points: outline(x, width, height, i === 0, i === items.length - 1) }, style: { lineJoin: 'bevel', ...itemStyle.getItemStyle() }, z2: Z2 });
    const label: any = new Text({ style: { ...textStyle(text, {}, null, false, true), text: name } });
    el.setTextContent(label);
    el.setTextConfig({ position: 'inside' });
    el.disableLabelAnimation = true;
    label.ensureState('emphasis').style = { ...textStyle(emphasis.getModel(['itemStyle', 'textStyle']), {}, null, true, true), text: name };
    el.ensureState('emphasis').style = emphasis.getModel('itemStyle').getItemStyle();
    enableHover(el, emphasis.get('focus'), emphasis.get('blurScope'), emphasis.get('disabled'));
    el.on('click', () => { select(node); });
    ecData(el).eventData = {
      componentType: 'series', componentSubType: 'treemap', componentIndex: series.componentIndex, seriesIndex: series.seriesIndex, seriesName: series.name, seriesType: 'treemap',
      selfType: 'breadcrumb', nodeData: { dataIndex: node.dataIndex, name: node.name }, treePathInfo: treePath(node, series),
    };
    group.add(el);
    x += width + GAP;
  });
  positionElement(group, position, container);
  return group;
}
