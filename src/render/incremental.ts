// Draws many displayables as one: what extensions use for large amounts of marks.
import { Displayable, REDRAW } from './element.ts';
import { BoundingRect } from './geom.ts';
import { brushSingle } from './canvas.ts';

export class IncrementalDisplayable extends Displayable {
  type = 'incremental';
  incremental = 1;
  private kept: any[] = [];
  private passing: any[] = [];

  traverse(cb: (el: any) => any, context?: any) { cb.call(context, this); }
  getCursor() { return 0; }
  innerAfterBrush() {}
  clearDisplaybles() { this.kept = []; this.passing = []; this.markRedraw(); }
  clearTemporalDisplayables() { this.passing = []; }
  addDisplayable(el: any, temporary?: boolean) { (temporary ? this.passing : this.kept).push(el); this.markRedraw(); }
  addDisplayables(list: any[], temporary?: boolean) { for (const el of list) this.addDisplayable(el, temporary); }
  getDisplayables() { return this.kept; }
  getTemporalDisplayables() { return this.passing; }
  eachPendingDisplayable(cb: (el: any) => void) { this.kept.forEach(cb); this.passing.forEach(cb); }
  update() {
    super.update();
    for (const el of this.kept.concat(this.passing)) { el.parent = this; el.update(); el.parent = null; }
  }
  getBoundingRect() {
    if (!this._rect) {
      const rect = new BoundingRect(Infinity, Infinity, -Infinity, -Infinity);
      for (const el of this.kept) {
        const own = el.getBoundingRect().clone();
        if (el.needLocalTransform()) own.applyTransform(el.getLocalTransform([]));
        rect.union(own);
      }
      this._rect = rect;
    }
    return this._rect;
  }
  contain(x: number, y: number): boolean {
    const [px, py] = this.transformCoordToLocal(x, y);
    return this.getBoundingRect().contain(px, py) && this.kept.some(el => el.contain(x, y));
  }
  paint(ctx: any, dpr: number, width: number, height: number) {
    for (const el of this.kept.concat(this.passing)) brushSingle(ctx, el, dpr, width, height);
    this.__dirty &= ~REDRAW;
  }
}
