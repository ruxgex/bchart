// Drawing and moving selections with the pointer: rectangles, polygons, and bands along x or y.
import { clone } from '../../util/util.ts';
import { matrix, turnDirection } from '../../render/geom.ts';
import { Eventful, Group } from '../../render/element.ts';
import { Polygon, Polyline, Rect } from '../../render/shapes.ts';
import { COLORS } from '../../model/theme.ts';
import { onOtherSystem, releasePointer, takePointer } from '../roam.ts';

export type BrushType = 'rect' | 'polygon' | 'lineX' | 'lineY';
/** Part of the chart that brushes stay in. */
export interface Panel {
  panelId: string;
  /** What to draw for `brushType: 'auto'`. */
  defaultBrushType?: BrushType;
  contains(e: any, point: number[]): boolean;
  clip(points: number[][]): number[][];
  /** From where to where the bands of `lineX` (0) and `lineY` (1) reach. */
  across(k: 0 | 1): number[];
}
export interface CoverOption {
  brushType: any;
  id?: string;
  range?: any;
  panelId?: string;
  brushMode?: 'single' | 'multiple';
  brushStyle?: any;
  /** Whether covers can be moved and resized. */
  transformable?: boolean;
  /** Whether a click outside removes the cover. */
  removeOnClick?: boolean;
  z?: number;
}
export function rectPanel(panelId: string, area: any, api: any, model: any, options: { type?: BrushType; across?: 0 | 1 } = {}): Panel {
  const { x, y, width, height } = area, x2 = x + width, y2 = y + height;
  return {
    panelId, defaultBrushType: options.type,
    contains: (e, [px, py]) => px >= x && px <= x2 && py >= y && py <= y2 && !onOtherSystem(e, api, model),
    clip: points => points.map(([px, py]) => [Math.min(Math.max(px, x), x2), Math.min(Math.max(py, y), y2)]),
    across: k => (options.across ?? k) ? [x, x + (width || 0)] : [y, y + (height || 0)],
  };
}

const DEFAULTS: CoverOption = {
  brushType: null, brushStyle: { lineWidth: 2, stroke: COLORS.backgroundTint, fill: COLORS.borderTint }, transformable: true, brushMode: 'single', removeOnClick: false,
};
const complete = (base: CoverOption, option: Partial<CoverOption>): CoverOption => ({ ...base, ...option, brushStyle: { ...base.brushStyle, ...option.brushStyle } });
const GRIP = 6, CLICK = 6, Z = 10000;
const GRIPS: Record<BrushType, string[]> = { rect: ['w', 'e', 'n', 's', 'se', 'sw', 'ne', 'nw'], lineX: ['w', 'e'], lineY: ['n', 's'], polygon: [] };
const SIDES: Record<string, string> = { w: 'left', e: 'right', n: 'top', s: 'bottom' };
const LETTERS: Record<string, string> = { left: 'w', right: 'e', top: 'n', bottom: 's' };
const CURSORS: Record<string, string> = { w: 'ew', e: 'ew', n: 'ns', s: 'ns', ne: 'nesw', sw: 'nesw', nw: 'nwse', se: 'nwse' };
const isLine = (type: BrushType) => type === 'lineX' || type === 'lineY';
const quiet = (e: any) => { e.event?.preventDefault?.(); };

/** One selection on screen. */
class Cover extends Group {
  main: any;
  readonly grips = new Map<string, any>();
  constructor(private owner: BrushController, public setting: CoverOption) {
    super();
    if (setting.brushType === 'polygon') this.main = new Polyline({ silent: true });
    else {
      this.main = new Rect({ silent: true, draggable: true, drift: (dx: number, dy: number) => this.pull('nswe', dx, dy), ondragend: () => owner.report(true) });
      for (const name of GRIPS[setting.brushType as BrushType]) {
        this.grips.set(name, new Rect({ style: { opacity: 0 }, draggable: true, silent: true, invisible: true, drift: (dx: number, dy: number) => this.pull(name, dx, dy), ondragend: () => owner.report(true) }));
      }
    }
    this.main.useStyle(this.look());
    this.add(this.main);
    for (const grip of this.grips.values()) this.add(grip);
    this.lift();
  }
  private look() { return { strokeNoScale: true, ...this.setting.brushStyle }; }
  private lift() { this.traverse((el: any) => { el.z = el.z2 = this.setting.z ?? Z; }); }
  /** While being drawn a polygon is a line; now it becomes an area that can be moved. */
  finish() {
    if (this.setting.brushType !== 'polygon' || this.main instanceof Polygon) return;
    this.remove(this.main);
    this.main = new Polygon({ draggable: true, drift: (dx: number, dy: number) => this.shift(dx, dy), ondragend: () => this.owner.report(true) });
    this.add(this.main);
    this.lift();
  }
  restyle() {
    const { transformable } = this.setting, m = this.owner.group.getLocalTransform();
    this.main.useStyle(this.look());
    this.main.attr({ silent: !transformable, cursor: transformable ? 'move' : 'default' });
    this.grips.forEach((grip, name) => {
      const turned = name.split('').map(side => LETTERS[turnDirection(SIDES[side], m)]);
      if (turned[0] === 'e' || turned[0] === 'w') turned.reverse();
      grip.attr({ silent: !transformable, invisible: !transformable, cursor: transformable ? CURSORS[turned.join('')] + '-resize' : null });
    });
  }
  /** The two sides of the box around a cover that is not a polygon. */
  private box(): number[][] {
    const { brushType, range } = this.setting;
    return brushType === 'lineX' ? [range.slice(), [0, 100]] : brushType === 'lineY' ? [[0, 100], range.slice()] : range.map((side: number[]) => side.slice());
  }
  reshape() {
    const { owner, setting: { brushType, range, brushStyle, transformable } } = this, panel = owner.panelOf(this.setting);
    const clip = (points: number[][]) => panel ? panel.clip(points) : points.map(point => point.slice());
    if (brushType === 'polygon') { this.main.setShape({ points: clip(range) }); return; }
    const sides = this.box();
    if (isLine(brushType)) {
      const k = brushType === 'lineX' ? 0 : 1;
      sides[1 - k] = panel ? panel.across(k) : [0, owner.sizes()[1 - k]];
    }
    const place = (el: any, x: number, y: number, x2: number, y2: number) => {
      const [[a, b], [c, d]] = clip([[x, y], [x2, y2]]);
      el.setShape({ x: Math.min(a, c), y: Math.min(b, d), width: Math.abs(c - a), height: Math.abs(d - b) });
    };
    const [[x, x2], [y, y2]] = sides;
    place(this.main, x, y, x2, y2);
    if (!transformable) return;
    const line = brushStyle.lineWidth || 0, size = Math.max(line, GRIP), left = x - line / 2, right = x2 + line / 2, top = y - line / 2, bottom = y2 + line / 2;
    this.grips.forEach((grip, name) => {
      const has = (side: string) => name.includes(side);
      place(grip, has('e') ? right - size : left, has('s') ? bottom - size : top, has('w') ? left + size : right, has('n') ? top + size : bottom);
    });
  }
  /** Moves the named sides. */
  private pull(names: string, dx: number, dy: number) {
    const box = this.box(), delta = this.owner.localDelta(dx, dy), { setting } = this;
    for (const name of names) {
      const k = name === 'w' || name === 'e' ? 0 : 1;
      box[k][name === 'w' || name === 'n' ? 0 : 1] += delta[k];
    }
    for (const side of box) if (side[0] > side[1]) side.reverse();
    setting.range = setting.brushType === 'lineX' ? box[0] : setting.brushType === 'lineY' ? box[1] : box;
    this.refresh();
    this.owner.report(false);
  }
  private shift(dx: number, dy: number) {
    const [x, y] = this.owner.localDelta(dx, dy);
    for (const point of this.setting.range) { point[0] += x; point[1] += y; }
    this.refresh();
    this.owner.report(false);
  }
  refresh() { this.restyle(); this.reshape(); }
}

/** Triggers `brush` with `{ areas: [{ brushType, panelId, range }], isEnd, removeOnClick }`. */
export class BrushController extends Eventful {
  readonly group: any = new Group();
  private panels: Panel[] = null;
  private option: CoverOption = null;
  private covers: Cover[] = [];
  private track: number[][] = [];
  private dragging = false;
  private drawing: Cover = null;
  private panel: Panel;
  private globalPan = false;
  private handlers: Record<string, (e: any) => void> = {
    mousedown: e => this.press(e), mousemove: e => this.move(e), mouseup: e => this.release(e),
  };
  constructor(private zr: any) { super(); }

  mount(options: { enableGlobalPan?: boolean; x?: number; y?: number; rotation?: number } = {}) {
    const { x = 0, y = 0, rotation = 0, enableGlobalPan } = options;
    this.globalPan = enableGlobalPan;
    this.zr.add(this.group);
    this.group.attr({ x, y, rotation });
    return this;
  }
  dispose() {
    this.enable(null);
    this.clear();
    this.zr.remove(this.group);
    this.off();
  }
  /** Areas to brush in; without any it is the whole chart. */
  setPanels(panels: Panel[]) {
    this.panels = panels?.length ? panels : null;
    return this;
  }
  /** Starts or stops reacting to the pointer. */
  enable(option: Partial<CoverOption>) {
    if (this.option) {
      releasePointer(this.zr, this);
      for (const name in this.handlers) this.zr.off(name, this.handlers[name]);
      this.option = null;
    }
    if (!option?.brushType) return this;
    if (!this.globalPan) takePointer(this.zr, this);
    for (const name in this.handlers) this.zr.on(name, this.handlers[name]);
    this.option = complete(DEFAULTS, option);
    return this;
  }
  /** Shows the given selections, keeping the elements of those already there. */
  setCovers(options: Partial<CoverOption>[]) {
    const old = new Map<string, Cover>(), key = (option: Partial<CoverOption>, i: number) => `${option.id ?? '\0' + i}-${option.brushType}`;
    this.covers.forEach((cover, i) => old.set(key(cover.setting, i), cover));
    this.covers = options.map((given, i) => {
      const option = complete(this.option || DEFAULTS, given), name = key(option, i);
      let cover = old.get(name);
      old.delete(name);
      if (cover && cover === this.drawing) return cover;
      if (cover) cover.setting = option;
      else {
        cover = new Cover(this, option);
        this.group.add(cover);
        cover.finish();
      }
      cover.refresh();
      return cover;
    });
    for (const cover of old.values()) if (cover !== this.drawing) this.group.remove(cover);
    return this;
  }

  // ---- for the covers

  panelOf(option: CoverOption): Panel { return option.panelId != null ? this.panels?.find(panel => panel.panelId === option.panelId) : undefined; }
  sizes() { return [this.zr.getWidth(), this.zr.getHeight()]; }
  localDelta(dx: number, dy: number): number[] {
    const [a, b, c, d] = matrix.invert([], this.group.getLocalTransform());
    return [a * dx + c * dy, b * dx + d * dy];
  }
  report(isEnd: boolean, removeOnClick = false) {
    const areas = this.covers.map(({ setting: { brushType, panelId, range } }) => ({ brushType, panelId, range: clone(range) }));
    this.trigger('brush', { areas, isEnd, removeOnClick });
  }

  // ---- pointer

  /** The panel under the pointer; `null` stands for the whole chart, `undefined` for none. */
  private panelAt(e: any, point: number[]): Panel {
    if (!this.panels) return null;
    let found: Panel;
    for (const panel of this.panels) if (panel.contains(e, point)) found = panel;
    return found;
  }
  private local(e: any) { return this.group.transformCoordToLocal(e.offsetX, e.offsetY); }
  private clear(): boolean {
    const { length } = this.covers;
    for (const cover of this.covers) this.group.remove(cover);
    this.covers = [];
    return length > 0;
  }
  private press(e: any) {
    if (this.dragging) { this.release(e); return; }
    if (e.target?.draggable) return;
    quiet(e);
    const point = this.local(e);
    this.drawing = null;
    this.panel = this.panelAt(e, point);
    if (this.panel === undefined) return;
    this.dragging = true;
    this.track = [point];
  }
  private move(e: any) {
    const point = this.local(e);
    this.updateCursor(e, point);
    if (!this.dragging) return;
    quiet(e);
    if (this.draw(point, false)) this.report(false);
  }
  private release(e: any) {
    if (!this.dragging) return;
    quiet(e);
    const point = this.local(e), { option } = this, drawn = this.draw(point, true);
    const removed = !drawn && option.brushMode === 'single' && option.removeOnClick && this.panelAt(e, point) !== undefined && this.clear();
    this.dragging = false;
    this.track = [];
    this.drawing = null;
    if (drawn || removed) this.report(true, removed);
  }
  private updateCursor(e: any, point: number[]) {
    const [width, height] = this.sizes(), { offsetX: x, offsetY: y } = e;
    if (x < 0 || x > width || y < 0 || y > height) return;
    const panel = this.panelAt(e, point);
    if (panel === undefined) return;
    if (!this.dragging && this.covers.some(cover => (!panel || cover.setting.panelId === panel.panelId) && cover.main.contain(x, y))) return;
    this.zr.setCursorStyle('crosshair');
  }
  /** Extends the selection being drawn, and tells whether there is one: short moves are clicks. */
  private draw(point: number[], isEnd: boolean): boolean {
    const { track, option, panel } = this;
    track.push(point.slice());
    if (!this.drawing) {
      if (Math.hypot(point[0] - track[0][0], point[1] - track[0][1]) <= CLICK) return false;
      if (option.brushMode === 'single') this.clear();
      const setting = { ...option, brushStyle: { ...option.brushStyle }, brushType: option.brushType === 'auto' ? panel.defaultBrushType : option.brushType, panelId: panel ? panel.panelId : null };
      this.drawing = new Cover(this, setting);
      this.group.add(this.drawing);
      this.covers.push(this.drawing);
    }
    const cover = this.drawing, { setting } = cover, points = panel ? panel.clip(track) : track.map(at => at.slice()), first = points[0], last = points[points.length - 1];
    const side = (k: number) => [Math.min(first[k], last[k]), Math.max(first[k], last[k])];
    setting.range = setting.brushType === 'polygon' ? points : setting.brushType === 'rect' ? [side(0), side(1)] : side(setting.brushType === 'lineX' ? 0 : 1);
    if (isEnd) {
      cover.finish();
      cover.restyle();
    }
    cover.reshape();
    return true;
  }
}
