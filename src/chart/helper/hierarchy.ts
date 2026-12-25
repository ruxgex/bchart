// What the charts of nested areas share: treemap and sunburst.
import { isObject } from '../../util/util.ts';
import { getDecalFromPalette, Model } from '../../model/model.ts';
import { conditionFromPayload } from '../../model/refer.ts';
import { SeriesModel } from '../../model/series.ts';
import { registerAction } from '../../core/registry.ts';
import { createTree, targetNode, treePath, type TreeNode } from '../../data/tree.ts';
import { sharing } from './sharing.ts';

export class HierarchySeriesModel extends SeriesModel {
  /** Options by depth, between those of the items and those of the series. */
  levelModels: Model[] = [];
  private viewRoot: TreeNode;

  protected levelsOf(option: any): any[] { return option.levels || []; }
  getInitialData(option: any) {
    const levels = this.levelModels = this.levelsOf(option).map(level => new Model(level, this, this.ecModel));
    const tree = createTree({ name: option.name, children: option.data }, this, {
      sum: true,
      dress: data => data.wrapMethod('getItemModel', (model, i) => {
        const level = levels[tree?.getNodeByDataIndex(i)?.depth];
        return level ? new Model(model.option, level, this.ecModel) : model;
      }),
    });
    return tree.data;
  }
  /** What nodes are drawn with; those without any of the settings in `keys` share it with others of their level. */
  scopes<T>(keys: readonly string[], make: (model: any) => T): (node: TreeNode) => T {
    const data = this.getData(), { tree } = data, scopeOf = sharing(data, keys, make, i => tree.getNodeByDataIndex(i).depth);
    return node => scopeOf(node.dataIndex);
  }
  optionUpdated() { this.resetViewRoot(); }
  /** The node that fills the chart. */
  getViewRoot() { return this.viewRoot; }
  resetViewRoot(node = this.viewRoot) {
    const { root } = this.getRawData().tree;
    this.viewRoot = node && root.contains(node) ? node : root;
  }
  getDataParams(dataIndex: number, dataType?: string) {
    const params = super.getDataParams(dataIndex, dataType);
    const { data } = params, node = this.getData().tree.getNodeByDataIndex(dataIndex);
    params.treePathInfo = treePath(node, this);
    // Branches may leave their value out; formatters find the sum there.
    if (isObject(data) && (data as any).value == null) params.data = { ...data, value: node.getValue() };
    return params;
  }
  enableAriaDecal() {
    const scope = {};
    this.getData().tree.eachNode((node: TreeNode) => { node.setVisual('decal', getDecalFromPalette(this.ecModel, branchName(node), scope)); });
  }
}
/** What the colours of a node are picked by: the name of the branch it is on. */
export function branchName(node: TreeNode): string {
  while (node.depth > 1) node = node.parentNode;
  return node.name || `${node.dataIndex}`;
}

/** The action that makes a node fill the chart. */
export function registerRootAction(subType: string, accepted: string[] = []) {
  const type = `${subType}RootToNode`;
  registerAction({ type, update: 'updateView' }, (payload: any, ecModel: any) => {
    ecModel.eachComponent(conditionFromPayload(payload, 'series', subType), (series: HierarchySeriesModel) => {
      const node = targetNode(payload, [type, ...accepted], series);
      if (!node) return;
      payload.direction = node.isAncestorOf(series.getViewRoot()) ? 'rollUp' : 'drillDown';
      series.resetViewRoot(node);
    });
  });
}
