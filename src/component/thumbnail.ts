// A small picture of a whole graph, with a window on the part that is in view. Dragging and
// zooming there moves the graph.
import { getLayoutRect, layoutReference } from '../util/layout.ts';
import { ComponentModel, registerModel } from '../model/component.ts';
import { COLORS } from '../model/theme.ts';
import { lift } from '../core/settle.ts';
import { registerComponentView } from '../core/registry.ts';
import { ComponentView } from '../core/view.ts';
import { Group } from '../render/element.ts';
import { BoundingRect } from '../render/geom.ts';
import { Rect } from '../render/shapes.ts';
import { RoamController } from './roam.ts';

/** What a graph with a thumbnail talks to; null in `series.thumbnail` when it has none. */
export interface Thumbnail {
  /** Shows this group, drawn in the coordinates of the graph's layout. */
  show(picture: any): void;
  /** To be called when the graph was moved or zoomed. */
  follow(): void;
}

export class ThumbnailModel extends ComponentModel {
  static type = 'thumbnail';
  static layoutMode = 'box';
  static dependencies = ['series', 'geo'];
  /** The graph this one belongs to: the one it refers to, or else the first. */
  target(): any {
    if (!this.getShallow('show', true)) return null;
    const [referred] = this.getReferringComponents('series', { useDefault: false, enableAll: false, enableNone: false } as any).models;
    return referred ? referred.subType === 'graph' ? referred : null : this.ecModel.queryComponents({ mainType: 'series', subType: 'graph' })[0];
  }
}

class ThumbnailView extends ComponentView implements Thumbnail {
  static type = 'thumbnail';
  private model: ThumbnailModel;
  private api: any;
  private series: any;
  private controller: RoamController;
  private picture: any;
  /** The places the picture and the box around it have. */
  private fit: { x: number; y: number; scaleX: number; scaleY: number };
  private inner: BoundingRect;
  private window: any;

  render(model: ThumbnailModel, _ecModel: any, api: any) {
    this.leave();
    this.model = model;
    this.api = api;
    const series = this.series = model.target();
    if (!series) { this.paint([], null); return; }
    series.thumbnail = this;
    this.draw();
  }

  show(picture: any) {
    this.picture = picture;
    picture.silent = true;
    this.draw();
    lift(this.group, this.model.get('z') || 0, this.model.get('zlevel') || 0, -Infinity);
    const roam = this.series.get('roam');
    this.controller ||= new RoamController(this.api.getZr());
    if (!roam) { this.controller.disable(); return; }
    this.controller.enable(roam, { api: this.api, component: this.model, inside: (_e, x, y) => this.inner.contain(x, y) });
    this.controller.off('pan').off('zoom')
      .on('pan', ({ dx, dy }: any) => { const { kx, ky } = this.ratio(); this.send({ dx: -dx / kx, dy: -dy / ky }); })
      .on('zoom', ({ scale, originX, originY }: any) => {
        const { fit } = this, { kx, ky, x, y } = this.ratio();
        this.send({ zoom: 1 / scale, originX: (originX - fit.x) / kx + x, originY: (originY - fit.y) / ky + y });
      });
  }
  private send(extra: any) { this.api.dispatchAction({ type: 'graphRoam', animation: { duration: 0 }, seriesId: this.series.id, ...extra }); }

  private draw() {
    const { model, api, picture } = this, look = model.getModel('itemStyle'), style = look.getItemStyle(), windowStyle = model.getModel('windowStyle');
    style.fill ??= model.ecModel.get('backgroundColor') || COLORS.neutral00;
    const rect = getLayoutRect(model.getBoxLayoutParams(), layoutReference(model, api).rect), edge = (style.lineWidth || 0) / 2;
    const inner = this.inner = new BoundingRect(rect.x + edge, rect.y + edge, Math.max(rect.width - edge * 2, 0), Math.max(rect.height - edge * 2, 0));
    const frame: any = new Rect({ shape: { ...rect.plain(), r: look.getShallow('borderRadius', true) }, style, cursor: 'grab', z2: -1 });
    const content: any = new Group(), window: any = this.window = new Rect({ shape: { x: 0, y: 0, width: 0, height: 0, r: windowStyle.getShallow('borderRadius', true) }, style: windowStyle.getItemStyle(), cursor: 'grab', z2: 1 });
    this.fit = null;
    content.setClipPath(new Rect({ shape: inner.plain() }));
    if (picture) {
      const box = picture.getBoundingRect(), width = box.width || 1, height = box.height || 1, place = getLayoutRect({ left: 'center', top: 'center', aspect: width / height }, inner);
      const scaleX = place.width / width, scaleY = place.height / height;
      this.fit = { x: place.x - box.x * scaleX, y: place.y - box.y * scaleY, scaleX, scaleY };
      picture.attr(this.fit);
      content.add(picture);
    }
    content.add(window);
    this.follow();
    this.paint([content, frame], null);
  }
  /** How much smaller things are here than in the graph, and where the graph's origin is. */
  private ratio() {
    const { x, y, scaleX, scaleY } = this.series.ownView().overall;
    return { x, y, kx: this.fit.scaleX / scaleX, ky: this.fit.scaleY / scaleY };
  }
  follow() {
    const { fit, api } = this;
    if (!fit || !this.series?.ownView()) return;
    const { x, y, kx, ky } = this.ratio();
    this.window.setShape({ x: fit.x - x * kx, y: fit.y - y * ky, width: api.getWidth() * kx, height: api.getHeight() * ky });
  }

  private leave() {
    if (this.series?.thumbnail === this) this.series.thumbnail = null;
    this.series = this.picture = null;
    this.controller?.disable();
  }
  remove() { this.leave(); this.paint([], null); }
  dispose() { this.leave(); }
}

registerModel(ThumbnailModel);
registerComponentView(ThumbnailView);
