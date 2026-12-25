// The box components such as titles, legends and toolboxes can have behind them.
import { normalizeCssArray } from '../util/util.ts';
import { Rect } from '../render/shapes.ts';

export function background(rect: any, model: any, padding = normalizeCssArray(model.get('padding'))) {
  const style = model.getItemStyle(['color', 'opacity']);
  style.fill = model.get('backgroundColor');
  const el = new Rect({
    shape: {
      x: rect.x - padding[3], y: rect.y - padding[0], width: rect.width + padding[1] + padding[3], height: rect.height + padding[0] + padding[2],
      r: model.get('borderRadius'),
    },
    style, silent: true, z2: -1,
  });
  el.key = 'background';
  return el;
}
