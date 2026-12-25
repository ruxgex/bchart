// The colours of the tiles, handed down from parents to children.
import { isArray } from '../../util/util.ts';
import { modifyAlpha, modifyHSL } from '../../util/color.ts';
import { registerVisual } from '../../core/registry.ts';
import { VisualMapping } from '../../visual/mapping.ts';
import type { TreeNode } from '../../data/tree.ts';
import type { TreemapSeriesModel } from './model.ts';

const CHANNELS = ['color', 'colorAlpha', 'colorSaturation'] as const;
type Look = Partial<Record<typeof CHANNELS[number], any>>;
const given = (value: any) => (value != null && value !== 'none' ? value : null);

function colorOf(look: Look): string {
  let color = given(look.color);
  if (!color) return undefined;
  const saturation = given(look.colorSaturation), alpha = given(look.colorAlpha);
  if (saturation) color = modifyHSL(color, null, null, saturation);
  return alpha ? modifyAlpha(color, alpha) : color;
}

const KEYS = [...CHANNELS, 'itemStyle', 'colorMappingBy', 'visualDimension', 'visualMin', 'visualMax'];
/** The settings for the colour of a node and those of its children. */
function scopeOf(model: any) {
  const itemStyle = model.getModel('itemStyle'), [by, dimension, min, max] = ['colorMappingBy', 'visualDimension', 'visualMin', 'visualMax'].map(key => model.get(key));
  return { edge: itemStyle.get('borderColor'), saturation: itemStyle.get('borderColorSaturation'), ranges: CHANNELS.map(name => { const range = model.get(name); return isArray(range) && range.length ? range : null; }), by, dimension, min, max };
}

/** How a node tells its children apart. */
function mappingOf(node: TreeNode, { ranges, by, dimension, min, max }: ReturnType<typeof scopeOf>, look: Look): { mapping: VisualMapping; by: any } {
  const at = ranges.findIndex((range, i) => (i === 0 || given(look.color)) && range), type = CHANNELS[at], visual = ranges[at];
  if (!type) return null;
  if (type === 'color' && (by === 'index' || by === 'id')) return { mapping: new VisualMapping({ type, visual, mappingMethod: 'category', loop: true }), by };
  const extent = [Infinity, -Infinity];
  for (const child of node.children) {
    const value = child.getValue(dimension);
    if (value < extent[0]) extent[0] = value;
    if (value > extent[1]) extent[1] = value;
  }
  if (min != null && min < extent[0]) extent[0] = min;
  if (max != null && max > extent[1]) extent[1] = max;
  return { mapping: new VisualMapping({ type, visual, mappingMethod: 'linear', dataExtent: extent }), by: null };
}

registerVisual((ecModel: any) => {
  ecModel.eachSeriesByType('treemap', (series: TreemapSeriesModel) => {
    const data = series.getData(), base = series.getModel('itemStyle'), scopes = series.scopes(KEYS, scopeOf);
    const dress = (node: TreeNode, handed: Look) => {
      const layout = node.getLayout();
      if (!layout?.isInView || layout.invisible) return;
      const scope = scopes(node), own = node.getRawItem()?.itemStyle, level = series.levelModels[node.depth]?.option.itemStyle, look: Look = {};
      for (const name of CHANNELS) look[name] = own?.[name] ?? level?.[name] ?? handed[name] ?? base.get(name);
      const style = data.ensureUniqueItemVisual(node.dataIndex, 'style'), color = colorOf(look);
      style.stroke = scope.saturation == null ? scope.edge : color != null ? modifyHSL(color, null, null, scope.saturation) : null;
      if (!node.viewChildren.length) { style.fill = color; return; }
      const found = mappingOf(node, scope, look);
      node.viewChildren.forEach((child, i) => {
        if (!child.getLayout()?.isInView) return;
        const next = { ...look };
        if (found) {
          const { mapping, by } = found;
          next[mapping.type as keyof Look] = mapping.map(by === 'index' ? i : by === 'id' ? series.mapIdToIndex(child.getId()) : child.getValue(scope.dimension));
        }
        dress(child, next);
      });
    };
    dress(data.tree.root, {});
  });
});
