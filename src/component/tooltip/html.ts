// The tooltip as a page element.
import { isArray, isDom, isFunction, isString, normalizeCssArray } from '../../util/util.ts';
import { convertToColorString } from '../../util/format.ts';
import { normalizeEvent } from '../../render/handler.ts';
import type { TooltipContent } from './view.ts';
import { confines, paddingOf } from './shared.ts';

const BASE = 'position:absolute;display:block;border-style:solid;white-space:nowrap;z-index:9999999;will-change:transform;';
const EASING = 'cubic-bezier(0.23,1,0.32,1)';
const OPPOSITE: Record<string, string> = { left: 'right', right: 'left', top: 'bottom' };

export class HTMLTooltip implements TooltipContent {
  el: HTMLElement = document.createElement('div');
  private container: HTMLElement;
  /** Position in the container, and the same as a share of the chart's size. */
  private at = [0, 0, 0, 0];
  private shown = false;
  private enterable = true;
  private inside = false;
  private always = false;
  private fades = false;
  private first = true;
  private longHidden = true;
  private hideDelay = 0;
  private hideTimer: any;
  private longTimer: any;
  private marker: HTMLElement;

  constructor(private api: any, appendTo: any) {
    const { el } = this, zr = api.getZr();
    (el as any).domBelongToZr = true;
    this.container = !appendTo ? null : isString(appendTo) ? document.querySelector(appendTo) as HTMLElement : isDom(appendTo) ? appendTo : isFunction(appendTo) ? appendTo(api.getDom()) : null;
    this.locate(api.getWidth() / 2, api.getHeight() / 2);
    (this.container || api.getDom()).appendChild(el);
    el.onmouseenter = () => {
      if (this.enterable) {
        clearTimeout(this.hideTimer);
        this.shown = true;
      }
      this.inside = true;
    };
    el.onmousemove = (event: any) => {
      // The chart below keeps following the mouse, unless the tooltip is there to be used.
      if (!this.enterable) zr.handler.dispatch('mousemove', normalizeEvent(zr.painter.getViewportRoot(), event));
    };
    el.onmouseleave = () => {
      this.inside = false;
      if (this.enterable && this.shown) this.hideLater(this.hideDelay);
    };
  }
  update(model: any) {
    const dom = this.api.getDom();
    if (!this.container && dom.style.position !== 'absolute' && getComputedStyle(dom).position === 'static') dom.style.position = 'relative';
    this.always = model.get('alwaysShowContent');
    if (this.always) this.moveTo(this.at[2] * this.api.getWidth(), this.at[3] * this.api.getHeight());
    this.fades = model.get('displayTransition') && model.get('transitionDuration') > 0;
    this.el.className = model.get('className') || '';
  }
  show(model: any, borderColor: any) {
    clearTimeout(this.hideTimer);
    clearTimeout(this.longTimer);
    const { el, at } = this, { style } = el;
    if (!el.innerHTML) style.display = 'none';
    else {
      style.cssText = BASE;
      this.dress(model);
      style.top = style.left = '0';
      style.transform = `translate3d(${at[0].toFixed(0)}px,${at[1].toFixed(0)}px,0)`;
      style.borderColor = convertToColorString(borderColor);
      const extra = model.get('extraCssText');
      if (extra) style.cssText += extra;
      style.pointerEvents = this.enterable ? 'auto' : 'none';
    }
    this.shown = true;
    this.first = false;
    this.longHidden = false;
  }
  private dress(model: any) {
    const { style } = this.el, text = model.getModel('textStyle'), duration = model.get('transitionDuration'), px = (name: string) => `${model.get(name)}px`;
    style.boxShadow = `${px('shadowOffsetX')} ${px('shadowOffsetY')} ${px('shadowBlur')} ${model.get('shadowColor')}`;
    if (!this.first && duration > 0) {
      // After a while without a tooltip it appears at its new place instead of flying there.
      const fade = `${duration / 2}s ${EASING}`;
      style.transition = [...this.fades ? [`opacity ${fade}`, `visibility ${fade}`] : [], ...this.longHidden ? [] : [`transform ${duration}s ${EASING}`]].join(',');
    }
    const background = model.get('backgroundColor'), border = model.get('borderColor'), color = text.getTextColor(), size = text.get('fontSize');
    if (background) style.backgroundColor = background;
    if (model.get('borderWidth') != null) style.borderWidth = px('borderWidth');
    if (border != null) style.borderColor = border;
    if (model.get('borderRadius') != null) style.borderRadius = px('borderRadius');
    if (color) style.color = color;
    style.font = text.getFont();
    if (size) style.lineHeight = `${text.get('lineHeight') ?? Math.round(+size * 3 / 2)}px`;
    const glow = text.get('textShadowColor'), blur = text.get('textShadowBlur') || 0;
    if (glow && blur) style.textShadow = `${text.get('textShadowOffsetX') || 0}px ${text.get('textShadowOffsetY') || 0}px ${blur}px ${glow}`;
    if (text.get('decoration')) style.textDecoration = text.get('decoration');
    if (text.get('align')) style.textAlign = text.get('align');
    style.padding = normalizeCssArray(paddingOf(model, 'html')).map((n: number) => `${n}px`).join(' ');
  }
  setContent(content: any, _styles: any, model: any, borderColor?: any, position?: any) {
    const { el } = this;
    if (content == null) { el.innerHTML = ''; return; }
    if (isString(content)) el.innerHTML = content;
    else if (content) {
      el.innerHTML = '';
      for (const node of isArray(content) ? content : [content]) if (isDom(node) && node.parentNode !== el) el.appendChild(node);
    }
    if (el.childNodes.length && isString(position) && position !== 'inside' && model.get('trigger') === 'item' && !confines(model)) this.addArrow(model, borderColor, position);
  }
  /** A corner of a turned square that points at the item. */
  private addArrow(model: any, borderColor: any, position: string) {
    const side = OPPOSITE[position] || 'top', arrow = document.createElement('div'), { style } = arrow;
    const width = model.get('borderWidth'), size = Math.max(Math.round(width) * 1.5, 6), sideways = side === 'left' || side === 'right';
    const degrees = { left: -225, right: -45, top: 225, bottom: 45 }[side], radian = degrees * Math.PI / 180;
    if (sideways) { style.top = '50%'; style.transform = `translateY(-50%) rotate(${degrees}deg)`; }
    else { style.left = '50%'; style.transform = `translateX(-50%) rotate(${degrees}deg)`; }
    const full = size + width, turned = full * (Math.abs(Math.cos(radian)) + Math.abs(Math.sin(radian)));
    const offset = Math.round(((turned - Math.SQRT2 * width) / 2 + Math.SQRT2 * width - (turned - full) / 2) * 100) / 100;
    (style as any)[side] = `-${offset}px`;
    style.position = 'absolute';
    style.width = style.height = `${size}px`;
    style.zIndex = '-1';
    style.borderBottom = style.borderRight = `${convertToColorString(borderColor)} solid ${width}px`;
    style.backgroundColor = model.get('backgroundColor');
    this.el.appendChild(arrow);
  }
  setEnterable(enterable: boolean) { this.enterable = enterable; }
  getSize() { return this.el ? [this.el.offsetWidth, this.el.offsetHeight] : [0, 0]; }

  /** From chart coordinates to those of the element the tooltip is in. */
  private locate(x: number, y: number) {
    const { api, container, at } = this, root = api.getZr().painter.getViewportRoot();
    if (container && root) {
      // A hidden square tells where absolutely positioned children start, and how they are scaled.
      if (!this.marker) {
        this.marker = document.createElement('div');
        this.marker.style.cssText = 'position:absolute;left:0;top:0;width:100px;height:100px;visibility:hidden;pointer-events:none;z-index:-1';
        container.appendChild(this.marker);
      }
      const from = root.getBoundingClientRect(), to = this.marker.getBoundingClientRect();
      const scaled = (box: DOMRect, size: number, own: number) => own ? size / own : 1;
      const sx = scaled(from, from.width, root.offsetWidth), sy = scaled(from, from.height, root.offsetHeight);
      at[0] = (from.left + x * sx - to.left) / (to.width / 100 || 1);
      at[1] = (from.top + y * sy - to.top) / (to.height / 100 || 1);
    } else {
      at[0] = x + (root?.offsetLeft || 0);
      at[1] = y + (root?.offsetTop || 0);
    }
    at[2] = x / api.getWidth();
    at[3] = y / api.getHeight();
  }
  moveTo(x: number, y: number) {
    if (!this.el) return;
    this.locate(x, y);
    const { style } = this.el, { at } = this;
    style.top = style.left = '0';
    style.transform = `translate3d(${at[0].toFixed(0)}px,${at[1].toFixed(0)}px,0)`;
  }
  private hide() {
    const { style } = this.el;
    if (this.fades) { style.visibility = 'hidden'; style.opacity = '0'; }
    else style.display = 'none';
    style.willChange = '';
    this.shown = false;
    this.longTimer = setTimeout(() => { this.longHidden = true; }, 500);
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
    clearTimeout(this.longTimer);
    this.marker?.remove();
    const { el } = this;
    el.onmouseenter = el.onmousemove = el.onmouseleave = null;
    el.remove();
    this.el = this.container = this.marker = null;
  }
}
