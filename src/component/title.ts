import { registerModel, ComponentModel } from '../model/component.ts';
import { registerComponentView } from '../core/registry.ts';
import { ComponentView } from '../core/view.ts';
import { ecData } from '../core/states.ts';
import { getLayoutRect, layoutReference } from '../util/layout.ts';
import { windowOpen } from '../util/format.ts';
import { Group } from '../render/element.ts';
import { Text } from '../render/text.ts';
import { textStyle } from '../label/style.ts';
import { background } from './background.ts';

class TitleModel extends ComponentModel {
  static type = 'title';
  static layoutMode = { type: 'box', ignoreSize: true };
}

class TitleView extends ComponentView {
  static type = 'title';
  render(model: any, _ecModel: any, api: any) {
    const { group } = this;
    if (!model.get('show')) { this.paint([], null); return; }
    const triggers = model.get('triggerEvent', true);
    const text = (part: string, link: string, target: string, specified: any) => {
      const own = model.getModel(part);
      const el = new Text({ style: textStyle(own, { disableBox: true }, { fill: own.getTextColor(), ...specified }), z2: 10, silent: !link && !triggers });
      if (link) el.on('click', () => windowOpen(link, '_' + model.get(target)));
      if (triggers) ecData(el).eventData = { componentType: 'title', componentIndex: model.componentIndex };
      return el;
    };
    const title = text('textStyle', model.get('link'), 'target', { text: model.get('text') }), subtext = model.get('subtext');
    const subtitle = text('subtextStyle', model.get('sublink'), 'subtarget', { text: subtext, y: title.getBoundingRect().height + model.get('itemGap'), verticalAlign: 'top' });
    const content = new Group();
    content.add(title);
    if (subtext) content.add(subtitle);

    const size = content.getBoundingRect(), position = { ...model.getBoxLayoutParams(), width: size.width, height: size.height };
    const rect = getLayoutRect(position, layoutReference(model, api).rect, model.get('padding'));
    let { x, y } = rect, align = model.get('textAlign'), verticalAlign = model.get('textBaseline') ?? model.get('textVerticalAlign');
    if (!align) {
      align = model.get('left') || model.get('right');
      if (align === 'middle') align = 'center';
      if (align === 'right') x += rect.width;
      else if (align === 'center') x += rect.width / 2;
    }
    if (!verticalAlign) {
      verticalAlign = model.get('top') || model.get('bottom');
      if (verticalAlign === 'center') verticalAlign = 'middle';
      if (verticalAlign === 'bottom') y += rect.height;
      else if (verticalAlign === 'middle') y += rect.height / 2;
      verticalAlign = verticalAlign || 'top';
    }
    group.setPosition([x, y]);
    title.setStyle({ align, verticalAlign });
    subtitle.setStyle({ align, verticalAlign });
    const box = background(content.getBoundingRect(), model, rect.margin);
    box.z2 = 0;
    box.subPixelOptimize = true;
    this.paint([...content.children(), box], null);
  }
}
registerModel(TitleModel);
registerComponentView(TitleView);
