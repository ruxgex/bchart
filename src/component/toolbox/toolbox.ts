// The toolbox: a row of icons, each run by a feature. Features live in the files next to this one.
import { extend, isString, merge } from '../../util/util.ts';
import { box, getLayoutRect, layoutReference, positionElement } from '../../util/layout.ts';
import { Model } from '../../model/model.ts';
import { ComponentModel, getUID, registerModel } from '../../model/component.ts';
import { registerComponentView } from '../../core/registry.ts';
import { ComponentView } from '../../core/view.ts';
import { enterEmphasis } from '../../core/states.ts';
import { Group } from '../../render/element.ts';
import { createIcon } from '../../render/shapes.ts';
import { makeFont, Text, textRect } from '../../render/text.ts';
import { background } from '../background.ts';
import { itemTooltip } from '../tooltip/config.ts';

export abstract class ToolboxFeature {
  uid = getUID('toolbox-feature');
  model: any;
  ecModel: any;
  api: any;
  featureName: string;
  getIcons?(): Record<string, string>;
  abstract onclick(ecModel: any, api: any, icon: string): void;
  render?(model: any, ecModel: any, api: any, payload: any): void;
  updateView?(model: any, ecModel: any, api: any, payload: any): void;
  dispose?(ecModel: any, api: any): void;
}
interface FeatureClass { new(): ToolboxFeature; defaults(locale: (path: string) => any): any }
const features: Record<string, FeatureClass> = {};
export const registerFeature = (name: string, Feature: FeatureClass) => { features[name] = Feature; };

/** Names starting with `my` are features the user describes in the option. */
class UserFeature extends ToolboxFeature {
  onclick(ecModel: any, api: any, icon: string) { this.model.option.onclick?.call(this, ecModel, api, icon); }
}

export class ToolboxModel extends ComponentModel {
  static type = 'toolbox';
  static layoutMode = { type: 'box', ignoreSize: true };
  private fromTheme: any;
  init(option: any, parent: any, ecModel: any) {
    // The features of the theme only style those the option asks for.
    const theme = ecModel.getTheme().get('toolbox'), own = theme?.feature;
    if (own) {
      this.fromTheme = extend({}, own);
      theme.feature = {};
    }
    super.init(option, parent, ecModel);
    if (own) theme.feature = own;
  }
  optionUpdated() {
    const { feature } = this.option as any;
    for (const name of Object.keys(feature || {})) {
      if (!features[name] || !feature[name]) continue;
      if (this.fromTheme?.[name]) {
        merge(feature[name], this.fromTheme[name]);
        this.fromTheme[name] = null;
      }
      merge(feature[name], features[name].defaults(path => this.ecModel.getLocaleModel().get(['toolbox', name, path])));
    }
  }
}

class ToolboxView extends ComponentView {
  static type = 'toolbox';
  private active = new Map<string, ToolboxFeature>();

  render(model: any, ecModel: any, api: any, payload: any) {
    const show = model.get('show'), options = show ? model.get('feature') || {} : {}, icons = new Group(), { group } = this;
    for (const [name, feature] of this.active) if (show && !(name in options)) this.drop(name, feature, ecModel, api);
    for (const name of Object.keys(options)) {
      const option = options[name], own = new Model(option, model, ecModel) as any;
      let feature = this.active.get(name);
      if (!own.get('show')) {
        if (feature) this.drop(name, feature, ecModel, api);
        continue;
      }
      if (!feature) {
        const Feature = name.startsWith('my') ? UserFeature : features[name];
        if (!Feature) continue;
        feature = new Feature();
        feature.featureName = name;
        this.active.set(name, feature);
      }
      if (payload?.newTitle != null && payload.featureName === name) option.title = payload.newTitle;
      Object.assign(feature, { model: own, ecModel, api });
      this.icons(own, feature, name, model, ecModel, api).forEach(icon => icons.add(icon));
      own.setIconStatus = (icon: string, status: string) => {
        (own.option.iconStatus ||= {})[icon] = status;
        const el = own.iconPaths[icon];
        if (el) (status === 'emphasis' ? api.enterEmphasis : api.leaveEmphasis)(el);
      };
      feature.render?.(own, ecModel, api, payload);
    }
    if (!show) { this.paint([], null); return; }

    const container = layoutReference(model, api).rect, position = model.getBoxLayoutParams(), padding = model.get('padding');
    const room = getLayoutRect(position, container, padding);
    box(model.get('orient'), icons, model.get('itemGap'), room.width, room.height);
    icons.setPosition([0, 0]);
    positionElement(icons, position, container, padding);
    group.setPosition([icons.x, icons.y]);
    if (model.get('orient') !== 'vertical') this.keepTitlesInside(icons, model, api);
    this.paint([...icons.children(), background(icons.getBoundingRect(), model)], null);
  }
  updateView(_model: any, ecModel: any, api: any, payload: any) {
    for (const feature of this.active.values()) feature.updateView?.(feature.model, ecModel, api, payload);
  }
  dispose(ecModel: any, api: any) { for (const [name, feature] of this.active) this.drop(name, feature, ecModel, api); }
  private drop(name: string, feature: ToolboxFeature, ecModel: any, api: any) {
    feature.dispose?.(ecModel, api);
    this.active.delete(name);
  }

  private icons(own: any, feature: ToolboxFeature, name: string, model: any, ecModel: any, api: any): any[] {
    const size = +model.get('itemSize'), plain = own.getModel('iconStyle'), strong = own.getModel(['emphasis', 'iconStyle']);
    const asMap = (value: any) => isString(value) ? { [name]: value } : value || {};
    const icons = asMap(feature.getIcons ? feature.getIcons() : own.get('icon')), titles = asMap(own.get('title'));
    own.iconPaths = {};
    return Object.keys(icons).map(key => {
      const el = createIcon(icons[key], {}, { x: -size / 2, y: -size / 2, width: size, height: size }), title = titles[key];
      el.key = `${name}_${key}`;
      el.setStyle(plain.getItemStyle());
      el.ensureState('emphasis').style = strong.getItemStyle();
      const text = new Text({
        style: {
          text: title, align: strong.get('textAlign'), borderRadius: strong.get('textBorderRadius'), padding: strong.get('textPadding'), fill: null,
          font: makeFont({
            fontStyle: strong.get('textFontStyle') ?? ecModel.get(['textStyle', 'fontStyle']),
            fontWeight: strong.get('textFontWeight') ?? ecModel.get(['textStyle', 'fontWeight']),
            fontSize: strong.get('textFontSize') ?? ecModel.get(['textStyle', 'fontSize']),
            fontFamily: strong.get('textFontFamily') ?? ecModel.get(['textStyle', 'fontFamily']),
          }),
        },
        ignore: true,
      });
      el.setTextContent(text);
      itemTooltip(el, model, key, null, { title });
      (el as any).title = title;
      el.on('mouseover', () => {
        const hover = strong.getItemStyle(), right = model.get('right'), bottom = model.get('bottom');
        const side = model.get('orient') === 'vertical' ? right == null && model.get('left') !== 'right' ? 'right' : 'left'
          : bottom == null && model.get('top') !== 'bottom' ? 'bottom' : 'top';
        text.setStyle({ fill: strong.get('textFill') || hover.fill || hover.stroke || '#000', backgroundColor: strong.get('textBackgroundColor') });
        el.setTextConfig({ position: strong.get('textPosition') || side });
        text.ignore = !model.get('showTitle');
        api.enterEmphasis(el);
      });
      el.on('mouseout', () => {
        if (own.get(['iconStatus', key]) !== 'emphasis') api.leaveEmphasis(el);
        text.hide();
      });
      if (own.get(['iconStatus', key]) === 'emphasis') enterEmphasis(el);
      el.on('click', () => feature.onclick(ecModel, api, key));
      own.iconPaths[key] = el;
      return el;
    });
  }

  /** Titles near the edge of the canvas are moved so that they can be read. */
  private keepTitlesInside(icons: any, model: any, api: any) {
    const size = +model.get('itemSize');
    icons.eachChild((el: any) => {
      if (!el.title) return;
      const state = el.ensureState('emphasis'), config = state.textConfig ||= {}, text = el.getTextContent().ensureState('emphasis'), style = text.style ||= {};
      const rect = textRect(el.title, makeFont(style)), x = el.x + icons.x, y = el.y + icons.y + size, above = y + rect.height > api.getHeight();
      if (above) config.position = 'top';
      const offset = above ? -5 - rect.height : size + 10;
      if (x + rect.width / 2 > api.getWidth()) { config.position = ['100%', offset]; style.align = 'right'; }
      else if (x - rect.width / 2 < 0) { config.position = [0, offset]; style.align = 'left'; }
    });
  }
}
registerModel(ToolboxModel);
registerComponentView(ToolboxView);
