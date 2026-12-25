// The tooltip as text drawn on the chart itself, for where there is no page.
import { isObject } from '../../util/util.ts';
import { Text } from '../../render/text.ts';
import type { TooltipContent } from './view.ts';
import { paddingOf } from './shared.ts';

/** How far the shadow reaches past each side. */
function shadowSize(style: any) {
  const blur = Math.max(0, style.shadowBlur || 0), x = Math.max(0, style.shadowOffsetX || 0), y = Math.max(0, style.shadowOffsetY || 0);
  return { left: Math.max(0, blur - x), right: Math.max(0, blur + x), top: Math.max(0, blur - y), bottom: Math.max(0, blur + y) };
}

export class RichTooltip implements TooltipContent {
  el: any = null;
  private at = [0, 0];
  private shown = false;
  private enterable = true;
  private inside = false;
  private always = false;
  private hideDelay = 0;
  private hideTimer: any;

  constructor(private api: any) { this.at = [0.5, 0.5]; }
  update(model: any) {
    this.always = model.get('alwaysShowContent');
    if (this.always) this.moveTo(this.at[0] * this.api.getWidth(), this.at[1] * this.api.getHeight());
  }
  show() {
    clearTimeout(this.hideTimer);
    this.el.show();
    this.shown = true;
  }
  setContent(content: any, styles: any, model: any, borderColor: any) {
    if (isObject(content)) throw new Error('Page elements cannot be shown in a tooltip drawn as rich text');
    const zr = this.api.getZr(), text = model.getModel('textStyle'), style: any = {
      rich: styles.richTextStyles, text: content, lineHeight: 22, borderWidth: 1, borderColor, textShadowColor: text.get('textShadowColor'),
      fill: model.get(['textStyle', 'color']), padding: paddingOf(model, 'richText'), verticalAlign: 'top', align: 'left',
    };
    for (const key of ['backgroundColor', 'borderRadius', 'shadowColor', 'shadowBlur', 'shadowOffsetX', 'shadowOffsetY']) style[key] = model.get(key);
    for (const key of ['textShadowBlur', 'textShadowOffsetX', 'textShadowOffsetY']) style[key] = text.get(key) || 0;
    if (this.el) zr.remove(this.el);
    const el = this.el = new Text({ style, z: model.get('z') });
    zr.add(el);
    el.on('mouseover', () => {
      if (this.enterable) {
        clearTimeout(this.hideTimer);
        this.shown = true;
      }
      this.inside = true;
    });
    el.on('mouseout', () => {
      if (this.enterable && this.shown) this.hideLater(this.hideDelay);
      this.inside = false;
    });
  }
  setEnterable(enterable: boolean) { this.enterable = enterable; }
  getSize() {
    const { width, height } = this.el.getBoundingRect(), shadow = shadowSize(this.el.style);
    return [width + shadow.left + shadow.right, height + shadow.top + shadow.bottom];
  }
  moveTo(x: number, y: number) {
    this.at = [x / this.api.getWidth(), y / this.api.getHeight()];
    if (!this.el) return;
    const { style } = this.el, shadow = shadowSize(style), border = Math.max(0, style.borderWidth || 0);
    this.el.attr({ x: x + border + shadow.left, y: y + border + shadow.top });
  }
  private hide() {
    this.el?.hide();
    this.shown = false;
  }
  hideLater(delay?: number) {
    if (!this.shown || (this.inside && this.enterable) || this.always) return;
    if (!delay) { this.hide(); return; }
    this.hideDelay = delay;
    this.shown = false;
    clearTimeout(this.hideTimer);
    this.hideTimer = setTimeout(() => this.hide(), delay);
  }
  isShow() { return this.shown; }
  dispose() {
    clearTimeout(this.hideTimer);
    if (this.el) this.api.getZr().remove(this.el);
    this.el = null;
  }
}
