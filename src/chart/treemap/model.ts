import { isArray } from '../../util/util.ts';
import { registerModel } from '../../model/component.ts';
import { nameValue } from '../../component/tooltip-markup.ts';
import { HierarchySeriesModel } from '../helper/hierarchy.ts';

const listed = (value: any) => (isArray(value) ? value : value ? [value] : []);

export class TreemapSeriesModel extends HierarchySeriesModel {
  static type = 'series.treemap';
  static layoutMode = 'box';
  layoutInfo: any;
  private places = new Map<string, number>();

  /** Unless levels say otherwise, the branches below the root get the colours of the palette. */
  protected levelsOf(option: any): any[] {
    const levels = super.levelsOf(option), given = (key: string) => levels.some(level => level?.itemStyle?.[key] || (level?.[key] && level[key] !== 'none'));
    const first = { ...levels[0] }, colors = listed(this.ecModel.get('color')), decals = listed(this.ecModel.get(['aria', 'decal', 'decals']));
    if (!given('color')) first.color = colors.slice();
    if (!given('decal') && decals.length) first.decal = decals.slice();
    return [first, ...levels.slice(1)];
  }
  formatTooltip(dataIndex: number) { return nameValue({ name: this.getData().getName(dataIndex), value: this.getRawValue(dataIndex) }); }
  getDataParams(dataIndex: number, dataType?: string) {
    const params = super.getDataParams(dataIndex, dataType);
    params.treeAncestors = params.treePathInfo;
    return params;
  }
  /** Numbers ids in the order they first show up, so that nodes keep their colours when others come and go. */
  mapIdToIndex(id: string): number {
    if (!this.places.has(id)) this.places.set(id, this.places.size);
    return this.places.get(id);
  }
}
registerModel(TreemapSeriesModel);
