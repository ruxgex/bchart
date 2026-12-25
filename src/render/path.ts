// Records canvas path commands so shapes can be measured, hit-tested and serialized
// without a canvas.
import { BoundingRect, curve, type Mat } from './geom.ts';

export const CMD = { M: 1, L: 2, C: 3, Q: 4, A: 5, Z: 6, R: 7 };
const PI2 = Math.PI * 2;
const mod = (radian: number) => { const n = Math.round(radian / Math.PI * 1e8) / 1e8; return (n % 2) * Math.PI; };

export function normalizeArc(start: number, end: number, anticlockwise: boolean): [number, number] {
  let a = mod(start);
  if (a < 0) a += PI2;
  let b = end + a - start;
  if (!anticlockwise && b - a >= PI2) b = a + PI2;
  else if (anticlockwise && a - b >= PI2) b = a - PI2;
  else if (!anticlockwise && a > b) b = a + (PI2 - mod(a - b));
  else if (anticlockwise && a < b) b = a - (PI2 - mod(b - a));
  return [a, b];
}

/** Forwards commands to a canvas, leaving out line steps shorter than (ux, uy). */
export class SparsePen {
  private x = 0; private y = 0;
  private farX = 0; private farY = 0; private far = 0;
  constructor(private ctx: any, private ux: number, private uy: number) {}
  /** Draws the farthest point left out since the last drawn one. */
  flush() {
    if (this.far > 0) { this.ctx.lineTo(this.farX, this.farY); this.far = 0; }
  }
  moveTo(x: number, y: number) { this.flush(); this.ctx.moveTo(x, y); this.x = x; this.y = y; }
  lineTo(x: number, y: number) {
    const dx = Math.abs(x - this.x), dy = Math.abs(y - this.y);
    if (dx > this.ux || dy > this.uy) {
      this.ctx.lineTo(x, y);
      this.x = x; this.y = y; this.far = 0;
    } else {
      const d = dx * dx + dy * dy;
      if (d > this.far) { this.far = d; this.farX = x; this.farY = y; }
    }
  }
  bezierCurveTo(x1: number, y1: number, x2: number, y2: number, x: number, y: number) { this.flush(); this.ctx.bezierCurveTo(x1, y1, x2, y2, x, y); this.x = x; this.y = y; }
  quadraticCurveTo(x1: number, y1: number, x: number, y: number) { this.flush(); this.ctx.quadraticCurveTo(x1, y1, x, y); this.x = x; this.y = y; }
  arc(cx: number, cy: number, r: number, start: number, end: number, anticlockwise?: boolean) {
    this.flush(); this.ctx.arc(cx, cy, r, start, end, anticlockwise);
    this.x = cx + Math.cos(end) * r; this.y = cy + Math.sin(end) * r;
  }
  ellipse(cx: number, cy: number, rx: number, ry: number, rotation: number, start: number, end: number, anticlockwise?: boolean) {
    this.flush(); this.ctx.ellipse(cx, cy, rx, ry, rotation, start, end, anticlockwise);
    this.x = cx + Math.cos(end) * rx; this.y = cy + Math.sin(end) * ry;
  }
  arcTo(x1: number, y1: number, x2: number, y2: number, r: number) { this.flush(); this.ctx.arcTo(x1, y1, x2, y2, r); this.x = x2; this.y = y2; }
  rect(x: number, y: number, w: number, h: number) { this.flush(); this.ctx.rect(x, y, w, h); this.x = x; this.y = y; }
  closePath() { this.flush(); this.ctx.closePath(); }
}

/** What to do along a path. */
interface Tracer {
  start(x: number, y: number): void;
  /** `curved` for the pieces of a curve. */
  line(ax: number, ay: number, bx: number, by: number, curved: boolean): void;
  /** Without this, arcs come in short lines like other curves. */
  arc?(cx: number, cy: number, rx: number, ry: number, from: number, delta: number): void;
  /** Whether a curve that stays within a box can as well be one line. */
  skip?(x0: number, y0: number, x1: number, y1: number): boolean;
}

export class PathProxy {
  static CMD = CMD;
  data: number[] = [];
  private startX = 0; private startY = 0; private x = 0; private y = 0;
  private polylines: number[][] = null;
  /** Pixels per unit; curves are flattened as finely as that calls for. */
  private unit = 1;

  beginPath() { this.data.length = 0; this.polylines = null; return this; }
  reset() { return this.beginPath(); }
  setScale(x: number, y = x) {
    const unit = Math.max(Math.abs(x), Math.abs(y)) || 1;
    if (unit > this.unit * 1.5 || unit < this.unit / 8) { this.unit = unit; this.polylines = null; }
    return this;
  }
  getContext(): any { return null; }
  len() { return this.data.length; }
  moveTo(x: number, y: number) { this.data.push(CMD.M, x, y); this.startX = this.x = x; this.startY = this.y = y; return this; }
  lineTo(x: number, y: number) {
    if (!this.data.length) return this.moveTo(x, y);
    this.data.push(CMD.L, x, y); this.x = x; this.y = y; return this;
  }
  bezierCurveTo(x1: number, y1: number, x2: number, y2: number, x: number, y: number) { this.data.push(CMD.C, x1, y1, x2, y2, x, y); this.x = x; this.y = y; return this; }
  quadraticCurveTo(x1: number, y1: number, x: number, y: number) { this.data.push(CMD.Q, x1, y1, x, y); this.x = x; this.y = y; return this; }
  arc(cx: number, cy: number, r: number, start: number, end: number, anticlockwise?: boolean) { return this.ellipse(cx, cy, r, r, 0, start, end, anticlockwise); }
  ellipse(cx: number, cy: number, rx: number, ry: number, rotation: number, start: number, end: number, anticlockwise?: boolean) {
    const [a, b] = normalizeArc(start, end, !!anticlockwise);
    this.data.push(CMD.A, cx, cy, rx, ry, a, b - a, rotation, anticlockwise ? 0 : 1);
    if (!this.x && !this.y && this.data.length === 9) { this.startX = Math.cos(a) * rx + cx; this.startY = Math.sin(a) * ry + cy; }
    this.x = Math.cos(b) * rx + cx; this.y = Math.sin(b) * ry + cy;
    return this;
  }
  arcTo(x1: number, y1: number, x2: number, y2: number, _r: number) { this.lineTo(x1, y1); return this.lineTo(x2, y2); }
  rect(x: number, y: number, w: number, h: number) { this.data.push(CMD.R, x, y, w, h); this.x = this.startX = x; this.y = this.startY = y; return this; }
  closePath() { this.data.push(CMD.Z); this.x = this.startX; this.y = this.startY; return this; }
  toStatic() {}

  /** Replays the commands. `percent` < 1 stops after that share of the length. */
  rebuildPath(ctx: any, percent = 1) {
    const d = this.data;
    if (percent < 1) return this.rebuildPartial(ctx, percent);
    for (let i = 0; i < d.length;) {
      switch (d[i++]) {
        case CMD.M: ctx.moveTo(d[i], d[i + 1]); i += 2; break;
        case CMD.L: ctx.lineTo(d[i], d[i + 1]); i += 2; break;
        case CMD.C: ctx.bezierCurveTo(d[i], d[i + 1], d[i + 2], d[i + 3], d[i + 4], d[i + 5]); i += 6; break;
        case CMD.Q: ctx.quadraticCurveTo(d[i], d[i + 1], d[i + 2], d[i + 3]); i += 4; break;
        case CMD.A: {
          const start = d[i + 4], end = start + d[i + 5];
          if (d[i + 2] === d[i + 3] && !d[i + 6]) ctx.arc(d[i], d[i + 1], d[i + 2], start, end, !d[i + 7]);
          else ctx.ellipse(d[i], d[i + 1], d[i + 2], d[i + 3], d[i + 6], start, end, !d[i + 7]);
          i += 8;
          break;
        }
        case CMD.R: ctx.rect(d[i], d[i + 1], d[i + 2], d[i + 3]); i += 4; break;
        case CMD.Z: ctx.closePath(); break;
      }
    }
  }

  private rebuildPartial(ctx: any, percent: number) {
    if (!(percent > 0)) return;
    let left = this.length() * percent;
    for (const line of this.flatten()) {
      ctx.moveTo(line[0], line[1]);
      for (let i = 2; i < line.length; i += 2) {
        const dx = line[i] - line[i - 2], dy = line[i + 1] - line[i - 1], d = Math.sqrt(dx * dx + dy * dy);
        if (d >= left) {
          const t = d ? left / d : 0;
          ctx.lineTo(line[i - 2] + dx * t, line[i - 1] + dy * t);
          return;
        }
        left -= d;
        ctx.lineTo(line[i], line[i + 1]);
      }
    }
  }

  length(): number {
    let total = 0;
    for (const line of this.flatten()) {
      for (let i = 2; i < line.length; i += 2) total += Math.hypot(line[i] - line[i - 2], line[i + 1] - line[i - 1]);
    }
    return total;
  }

  getBoundingRect(): BoundingRect {
    let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
    const add = (x: number, y: number) => { if (x < x0) x0 = x; if (x > x1) x1 = x; if (y < y0) y0 = y; if (y > y1) y1 = y; };
    const d = this.data;
    let x = 0, y = 0, sx = 0, sy = 0;
    for (let i = 0; i < d.length;) {
      switch (d[i++]) {
        case CMD.M: x = sx = d[i]; y = sy = d[i + 1]; i += 2; add(x, y); break;
        case CMD.L: x = d[i]; y = d[i + 1]; i += 2; add(x, y); break;
        case CMD.C: {
          const [a, b, c, e, f, g] = [d[i], d[i + 1], d[i + 2], d[i + 3], d[i + 4], d[i + 5]];
          for (const t of curve.cubicExtrema(x, a, c, f).concat(curve.cubicExtrema(y, b, e, g))) add(curve.cubicAt(x, a, c, f, t), curve.cubicAt(y, b, e, g, t));
          x = f; y = g; i += 6; add(x, y);
          break;
        }
        case CMD.Q: {
          const [a, b, c, e] = [d[i], d[i + 1], d[i + 2], d[i + 3]];
          const tx = (x - a) / (x - 2 * a + c), ty = (y - b) / (y - 2 * b + e);
          for (const t of [tx, ty]) if (t > 0 && t < 1) add(curve.quadraticAt(x, a, c, t), curve.quadraticAt(y, b, e, t));
          x = c; y = e; i += 4; add(x, y);
          break;
        }
        case CMD.A: {
          const [cx, cy, rx, ry, start, delta, psi] = [d[i], d[i + 1], d[i + 2], d[i + 3], d[i + 4], d[i + 5], d[i + 6]];
          i += 8;
          const cos = Math.cos(psi), sin = Math.sin(psi);
          const at = (t: number) => { const u = Math.cos(t) * rx, v = Math.sin(t) * ry; return [cx + u * cos - v * sin, cy + u * sin + v * cos]; };
          const lo = Math.min(start, start + delta), hi = Math.max(start, start + delta);
          const first = at(start), last = at(start + delta);
          add(first[0], first[1]); add(last[0], last[1]);
          const ax = psi ? Math.atan2(-ry * sin, rx * cos) : 0, ay = psi ? Math.atan2(ry * cos, rx * sin) : Math.PI / 2;
          for (const base of [ax, ay]) {
            for (let t = base + Math.ceil((lo - base) / Math.PI) * Math.PI; t <= hi; t += Math.PI) { const p = at(t); add(p[0], p[1]); }
          }
          x = last[0]; y = last[1];
          break;
        }
        case CMD.R: x = sx = d[i]; y = sy = d[i + 1]; add(x, y); add(x + d[i + 2], y + d[i + 3]); i += 4; break;
        case CMD.Z: x = sx; y = sy; break;
      }
    }
    return x0 === Infinity ? new BoundingRect(0, 0, 0, 0) : new BoundingRect(x0, y0, x1 - x0, y1 - y0);
  }

  /** Goes along the path piece by piece. */
  private trace({ start, line, arc, skip }: Tracer) {
    const d = this.data, { unit } = this;
    let x = 0, y = 0, sx = 0, sy = 0, open = false;
    const begin = (px: number, py: number) => { x = sx = px; y = sy = py; open = true; start(px, py); };
    const to = (px: number, py: number, curved = false) => {
      if (!open) begin(x, y);
      line(x, y, px, py, curved);
      x = px; y = py;
    };
    for (let i = 0; i < d.length;) {
      switch (d[i++]) {
        case CMD.M: begin(d[i], d[i + 1]); i += 2; break;
        case CMD.L: to(d[i], d[i + 1]); i += 2; break;
        case CMD.C: {
          const x0 = x, y0 = y, a = d[i], b = d[i + 1], c = d[i + 2], e = d[i + 3], f = d[i + 4], g = d[i + 5];
          i += 6;
          if (skip?.(Math.min(x0, a, c, f), Math.min(y0, b, e, g), Math.max(x0, a, c, f), Math.max(y0, b, e, g))) { to(f, g, true); break; }
          const n = Math.min(64, Math.max(4, Math.ceil(Math.sqrt((Math.hypot(a - x0, b - y0) + Math.hypot(c - a, e - b) + Math.hypot(f - c, g - e)) * unit) * 0.9)));
          for (let k = 1; k < n; k++) to(curve.cubicAt(x0, a, c, f, k / n), curve.cubicAt(y0, b, e, g, k / n), true);
          to(f, g, true);
          break;
        }
        case CMD.Q: {
          const x0 = x, y0 = y, a = d[i], b = d[i + 1], c = d[i + 2], e = d[i + 3];
          i += 4;
          if (skip?.(Math.min(x0, a, c), Math.min(y0, b, e), Math.max(x0, a, c), Math.max(y0, b, e))) { to(c, e, true); break; }
          const n = Math.min(48, Math.max(4, Math.ceil(Math.sqrt((Math.hypot(a - x0, b - y0) + Math.hypot(c - a, e - b)) * unit) * 0.9)));
          for (let k = 1; k < n; k++) to(curve.quadraticAt(x0, a, c, k / n), curve.quadraticAt(y0, b, e, k / n), true);
          to(c, e, true);
          break;
        }
        case CMD.A: {
          const cx = d[i], cy = d[i + 1], rx = d[i + 2], ry = d[i + 3], from = d[i + 4], delta = d[i + 5], psi = d[i + 6], cos = Math.cos(psi), sin = Math.sin(psi);
          i += 8;
          const at = (t: number, go: (px: number, py: number, curved?: boolean) => void) => {
            const u = Math.cos(t) * rx, v = Math.sin(t) * ry;
            if (psi) go(cx + u * cos - v * sin, cy + u * sin + v * cos, true);
            else go(cx + u, cy + v, true);
          };
          at(from, (px, py) => { if (open) to(px, py); else begin(px, py); });
          if (arc && !psi) {
            arc(cx, cy, rx, ry, from, delta);
            at(from + delta, (px, py) => { x = px; y = py; });
            break;
          }
          const r = Math.max(Math.abs(rx), Math.abs(ry)) * unit, step = r > 0.4 ? 2 * Math.acos(1 - 0.1 / r) : Math.PI / 2, n = Math.max(1, Math.ceil(Math.abs(delta) / step));
          for (let k = 1; k <= n; k++) at(from + delta * k / n, to);
          break;
        }
        case CMD.R: {
          const px = d[i], py = d[i + 1], w = d[i + 2], h = d[i + 3];
          i += 4;
          begin(px, py); to(px + w, py); to(px + w, py + h); to(px, py + h); to(px, py);
          break;
        }
        case CMD.Z:
          if (open && (x !== sx || y !== sy)) to(sx, sy);
          x = sx; y = sy; open = false;
          break;
      }
    }
  }
  /** Approximates the path with polylines that stay within a fraction of a pixel. */
  flatten(): number[][] {
    if (!this.polylines) {
      const out: number[][] = this.polylines = [];
      let line: number[];
      this.trace({ start: (x, y) => { out.push(line = [x, y]); }, line: (_ax, _ay, x, y) => { line.push(x, y); } });
    }
    return this.polylines;
  }

  /** Points on the outline are inside, so neighbours that share an edge leave no gap. */
  containFill(x: number, y: number): boolean {
    let winding = 0, touched = false, sx = 0, sy = 0, lx = 0, ly = 0;
    // A piece that goes from one side of the horizontal line through the point to the other counts if it does so to the right of the point.
    const cross = (at: number, down: boolean) => { if (at === x) touched = true; else if (at > x) winding += down ? 1 : -1; };
    const line = (ax: number, ay: number, bx: number, by: number) => {
      if (ay <= y !== by <= y) cross(ax + (y - ay) / (by - ay) * (bx - ax), by > ay);
      else if (by === y && (bx === x || (ay === y && ax > x !== bx > x))) touched = true;
      lx = bx; ly = by;
    };
    const close = () => { if (lx !== sx || ly !== sy) line(lx, ly, sx, sy); };
    this.trace({
      start(px, py) { close(); sx = lx = px; sy = ly = py; },
      line,
      arc(cx, cy, rx, ry, from, delta) {
        const end = from + delta, rise = (y - cy) / ry, half = Math.abs(rise) <= 1 ? Math.sqrt(1 - rise * rise) * rx : 0;
        // From one turning point to the next.
        for (let t = from; ;) {
          let next = delta > 0 ? (Math.floor(t / Math.PI + 0.5 + 1e-9) + 0.5) * Math.PI : (Math.ceil(t / Math.PI - 0.5 - 1e-9) - 0.5) * Math.PI;
          if (delta > 0 ? !(next < end) : !(next > end)) next = end;
          const ay = cy + Math.sin(t) * ry, by = cy + Math.sin(next) * ry;
          if (ay <= y !== by <= y) cross(cx + (Math.cos((t + next) / 2) < 0 ? -half : half), by > ay);
          else if (by === y && x === cx + Math.cos(next) * rx) touched = true;
          t = next;
          if (t === end) break;
        }
        lx = cx + Math.cos(end) * rx; ly = cy + Math.sin(end) * ry;
      },
      // How often a curve crosses the line altogether follows from its ends.
      skip: (x0, y0, x1, y1) => x < x0 || x > x1 || y < y0 || y > y1,
    });
    close();
    return touched || winding !== 0;
  }
  /**
   * As generous as zrender: straight lines can be hit up to their width beyond their ends, which makes fine jagged ones
   * easier to catch, and arcs up to their width away.
   */
  containStroke(x: number, y: number, lineWidth: number): boolean {
    // What curves are replaced by may be this far from them; closer to the rim they are looked at once more.
    const w = Math.max(lineWidth, 0), limit = w * w / 4, off = 0.3 / this.unit, sure = Math.max(w / 2 - off, 0) ** 2, maybe = (w / 2 + off) ** 2;
    let hit = false, unsure = false;
    this.trace({
      start() {},
      line(ax, ay, bx, by, curved) {
        if (hit || (ax < x - w && bx < x - w) || (ax > x + w && bx > x + w) || (ay < y - w && by < y - w) || (ay > y + w && by > y + w)) return;
        const dx = bx - ax, dy = by - ay, l2 = dx * dx + dy * dy, along = l2 ? ((x - ax) * dx + (y - ay) * dy) / l2 : 0, t = curved || !l2 ? Math.max(0, Math.min(1, along)) : along;
        const ex = ax + t * dx - x, ey = ay + t * dy - y, far = ex * ex + ey * ey;
        if (far <= (curved ? sure : limit)) hit = true;
        else if (curved && far <= maybe) unsure = true;
      },
      arc(cx, cy, rx, ry, from, delta) {
        const px = (x - cx) * ry / rx, py = y - cy;
        if (hit || !w || !(Math.abs(Math.hypot(px, py) - Math.abs(ry)) <= w)) return;
        const lo = Math.min(from, from + delta), turn = (Math.atan2(py, px) - lo) % PI2;
        hit = Math.abs(delta) % PI2 < 1e-4 || (turn < 0 ? turn + PI2 : turn) <= Math.abs(delta);
      },
      skip: (x0, y0, x1, y1) => x < x0 - w || x > x1 + w || y < y0 - w || y > y1 + w,
    });
    return hit || (unsure && w > 0 && this.nearest(x, y, true).distance <= w / 2);
  }

  /** The point of the path, or only of its curves, closest to (x, y), and how far away it is. Points inside a rectangle are on it. */
  nearest(x: number, y: number, curves = false): { x: number; y: number; distance: number } {
    const d = this.data, best = { x: 0, y: 0, distance: Infinity };
    const offer = (px: number, py: number) => {
      const distance = Math.hypot(px - x, py - y);
      if (distance < best.distance) { best.x = px; best.y = py; best.distance = distance; }
    };
    let cx = 0, cy = 0, sx = 0, sy = 0;
    const line = (ax: number, ay: number, bx: number, by: number) => {
      if (curves) return;
      const dx = bx - ax, dy = by - ay, l2 = dx * dx + dy * dy, t = l2 ? Math.max(0, Math.min(1, ((x - ax) * dx + (y - ay) * dy) / l2)) : 0;
      offer(ax + t * dx, ay + t * dy);
    };
    /** Coarse steps first, then ever smaller ones around the best. */
    const search = (at: (t: number) => number[]) => {
      const far = (t: number) => { const p = at(t); return Math.hypot(p[0] - x, p[1] - y); };
      let t = 0, least = Infinity;
      for (let u = 0; u <= 1; u += 0.05) { const e = far(u); if (e < least) { least = e; t = u; } }
      for (let step = 0.025; step > 1e-4;) {
        const a = Math.max(t - step, 0), b = Math.min(t + step, 1), ea = far(a), eb = far(b);
        if (ea < least) { least = ea; t = a; } else if (eb < least) { least = eb; t = b; } else step /= 2;
      }
      const p = at(t);
      offer(p[0], p[1]);
    };
    for (let i = 0; i < d.length;) {
      switch (d[i++]) {
        case CMD.M: cx = sx = d[i]; cy = sy = d[i + 1]; i += 2; break;
        case CMD.L: line(cx, cy, d[i], d[i + 1]); cx = d[i]; cy = d[i + 1]; i += 2; break;
        case CMD.C: {
          const ax = cx, ay = cy, p = d.slice(i, i + 6);
          search(t => [curve.cubicAt(ax, p[0], p[2], p[4], t), curve.cubicAt(ay, p[1], p[3], p[5], t)]);
          cx = p[4]; cy = p[5]; i += 6;
          break;
        }
        case CMD.Q: {
          const ax = cx, ay = cy, p = d.slice(i, i + 4);
          search(t => [curve.quadraticAt(ax, p[0], p[2], t), curve.quadraticAt(ay, p[1], p[3], t)]);
          cx = p[2]; cy = p[3]; i += 4;
          break;
        }
        case CMD.A: {
          const [ox, oy, rx, ry, start, delta, psi] = d.slice(i, i + 7), cos = Math.cos(psi), sin = Math.sin(psi);
          i += 8;
          const at = (t: number) => { const u = Math.cos(t) * rx, v = Math.sin(t) * ry; return [ox + u * cos - v * sin, oy + u * sin + v * cos]; };
          if (rx === ry) {
            // Turn towards the point, unless that direction is outside the arc: then one of its ends is closest.
            const lo = Math.min(start, start + delta), angle = Math.atan2(y - oy, x - ox) - psi, turn = lo + (((angle - lo) % PI2) + PI2) % PI2;
            if (turn <= lo + Math.abs(delta) + 1e-9) { const p = at(turn); offer(p[0], p[1]); }
            else for (const t of [start, start + delta]) { const p = at(t); offer(p[0], p[1]); }
          } else search(t => at(start + delta * t));
          const from = at(start), to = at(start + delta);
          if (i <= 9) { sx = from[0]; sy = from[1]; }
          cx = to[0]; cy = to[1];
          break;
        }
        case CMD.R: {
          const [rx, ry, w, h] = d.slice(i, i + 4);
          i += 4;
          if (!curves) offer(Math.min(Math.max(x, Math.min(rx, rx + w)), Math.max(rx, rx + w)), Math.min(Math.max(y, Math.min(ry, ry + h)), Math.max(ry, ry + h)));
          cx = sx = rx; cy = sy = ry;
          break;
        }
        case CMD.Z: line(cx, cy, sx, sy); cx = sx; cy = sy; break;
      }
    }
    return best;
  }

  /** Point and angle at a share of the length, for effects that travel along the path. */
  pointAt(percent: number): { x: number; y: number; angle: number } {
    let left = this.length() * percent;
    const lines = this.flatten();
    let last = { x: 0, y: 0, angle: 0 };
    for (const line of lines) {
      for (let i = 2; i < line.length; i += 2) {
        const dx = line[i] - line[i - 2], dy = line[i + 1] - line[i - 1], d = Math.hypot(dx, dy);
        const angle = Math.atan2(dy, dx);
        if (d >= left && d) return { x: line[i - 2] + dx * left / d, y: line[i - 1] + dy * left / d, angle };
        left -= d;
        last = { x: line[i], y: line[i + 1], angle };
      }
    }
    return last;
  }

  /** For a `steady` text the commands do not depend on the numbers, and `halves` cuts arcs in two, so that browsers can blend it with another one. */
  toSVG(precision = 4, steady = false, halves = false): string {
    const scale = Math.pow(10, precision), f = (v: number) => { const r = Math.abs(v) < 1e12 ? Math.round(v * scale) / scale : v; return r === 0 ? 0 : r; };
    const out: string[] = [];
    let here = '', first = '';
    const go = (command: string, x: number, y: number) => { here = `${f(x)} ${f(y)}`; if (command[0] === 'M') first = here; out.push(command + here); };
    // Like a canvas, leaves out what has no place, and starts where the first part begins.
    const { isFinite } = Number, begin = (x: number, y: number) => { if (!out.length) go('M', x, y); };
    this.rebuildPath({
      moveTo: (x: number, y: number) => { if (isFinite(x + y)) go('M', x, y); },
      lineTo: (x: number, y: number) => { if (isFinite(x + y)) go(out.length ? 'L' : 'M', x, y); },
      bezierCurveTo: (a: number, b: number, c: number, d: number, x: number, y: number) => { if (isFinite(a + b + c + d + x + y)) { begin(a, b); go(`C${f(a)} ${f(b)} ${f(c)} ${f(d)} `, x, y); } },
      quadraticCurveTo: (a: number, b: number, x: number, y: number) => { if (isFinite(a + b + x + y)) { begin(a, b); go(`Q${f(a)} ${f(b)} `, x, y); } },
      arc(cx: number, cy: number, r: number, start: number, end: number, ccw: boolean) { this.ellipse(cx, cy, r, r, 0, start, end, ccw); },
      ellipse(cx: number, cy: number, rx: number, ry: number, psi: number, start: number, end: number, ccw: boolean) {
        if (!isFinite(cx + cy + rx + ry + psi + start + end)) return;
        const cos = Math.cos(psi), sin = Math.sin(psi), delta = end - start, large = Math.abs(delta) > Math.PI ? 1 : 0;
        const at = (command: string, t: number) => { const u = Math.cos(t) * rx, v = Math.sin(t) * ry; go(command, cx + u * cos - v * sin, cy + u * sin + v * cos); };
        const turn = (flag: number) => `A${f(rx)} ${f(ry)} ${f(psi * 180 / Math.PI)} ${flag} ${ccw ? 0 : 1} `, before = here;
        at(out.length ? 'L' : 'M', start);
        // No line to where the pen is already.
        if (out.length > 1 && here === before && !steady) out.pop();
        if (halves) { at(turn(0), start + delta / 2); at(turn(0), end); return; }
        if (Math.abs(delta) >= PI2 - 1e-4) at(turn(1), start + (ccw ? -1 : 1) * Math.PI);
        at(turn(large), end);
      },
      rect: (x: number, y: number, w: number, h: number) => { if (isFinite(x + y + w + h)) { go('M', x, y); out.push(`l${f(w)} 0l0 ${f(h)}l${f(-w)} 0Z`); } },
      closePath: () => { if (out.length) { here = first; out.push('Z'); } },
    });
    return out.join('');
  }

  transform(m: Mat) {
    const d = this.data;
    const tx = (x: number, y: number) => m[0] * x + m[2] * y + m[4], ty = (x: number, y: number) => m[1] * x + m[3] * y + m[5];
    const out: number[] = [];
    for (let i = 0; i < d.length;) {
      const cmd = d[i++];
      if (cmd === CMD.Z) { out.push(cmd); continue; }
      if (cmd === CMD.R) {
        const [x, y, w, h] = [d[i], d[i + 1], d[i + 2], d[i + 3]];
        i += 4;
        out.push(CMD.M, tx(x, y), ty(x, y), CMD.L, tx(x + w, y), ty(x + w, y), CMD.L, tx(x + w, y + h), ty(x + w, y + h), CMD.L, tx(x, y + h), ty(x, y + h), CMD.Z);
        continue;
      }
      if (cmd === CMD.A) {
        const sx = Math.hypot(m[0], m[1]), sy = Math.hypot(m[2], m[3]), flip = m[0] * m[3] - m[1] * m[2] < 0;
        const angle = Math.atan2(m[1] / sx, m[0] / sx);
        const [cx, cy, rx, ry, start, delta, psi, cw] = d.slice(i, i + 8);
        i += 8;
        out.push(cmd, tx(cx, cy), ty(cx, cy), rx * sx, ry * sy, flip ? -start : start, flip ? -delta : delta, psi + angle, flip ? 1 - cw : cw);
        continue;
      }
      out.push(cmd);
      for (let n = cmd === CMD.C ? 3 : cmd === CMD.Q ? 2 : 1; n--; i += 2) out.push(tx(d[i], d[i + 1]), ty(d[i], d[i + 1]));
    }
    this.data = out;
    this.polylines = null;
  }
  clone() { const p = new PathProxy(); p.data = this.data.slice(); return p; }
}

/** Parses an SVG path string. */
export function parsePathData(d: string): PathProxy {
  const path = new PathProxy();
  if (!d) return path;
  const tokens = d.match(/[a-zA-Z]|[-+]?(?:\d+\.?\d*|\.\d+)(?:[eE][-+]?\d+)?/g) || [];
  let i = 0, x = 0, y = 0, sx = 0, sy = 0, cpx = 0, cpy = 0, prev = '', cmd = '';
  const num = () => +tokens[i++];
  const isNum = () => i < tokens.length && !/^[a-zA-Z]$/.test(tokens[i]);
  // Arc flags may be glued to the next number ("a1 1 0 01.5.5").
  const flag = () => {
    const t = tokens[i];
    if (t.length > 1 && (t[0] === '0' || t[0] === '1')) { tokens[i] = t.slice(1); return +t[0]; }
    i++;
    return +t;
  };
  while (i < tokens.length) {
    if (!isNum()) cmd = tokens[i++];
    else if (cmd === 'M') cmd = 'L';
    else if (cmd === 'm') cmd = 'l';
    const rel = cmd >= 'a', ox = rel ? x : 0, oy = rel ? y : 0;
    const op = cmd.toUpperCase();
    if (op === 'Z') { path.closePath(); x = sx; y = sy; prev = op; if (isNum()) i++; continue; }
    if (!isNum()) { prev = op; continue; }
    switch (op) {
      case 'M': x = num() + ox; y = num() + oy; sx = x; sy = y; path.moveTo(x, y); break;
      case 'L': x = num() + ox; y = num() + oy; path.lineTo(x, y); break;
      case 'H': x = num() + ox; path.lineTo(x, y); break;
      case 'V': y = num() + oy; path.lineTo(x, y); break;
      case 'C': case 'S': {
        let x1 = x, y1 = y;
        if (op === 'C') { x1 = num() + ox; y1 = num() + oy; } else if (prev === 'C' || prev === 'S') { x1 = 2 * x - cpx; y1 = 2 * y - cpy; }
        cpx = num() + ox; cpy = num() + oy; x = num() + ox; y = num() + oy;
        path.bezierCurveTo(x1, y1, cpx, cpy, x, y);
        break;
      }
      case 'Q': case 'T': {
        if (op === 'Q') { cpx = num() + ox; cpy = num() + oy; } else if (prev === 'Q' || prev === 'T') { cpx = 2 * x - cpx; cpy = 2 * y - cpy; } else { cpx = x; cpy = y; }
        x = num() + ox; y = num() + oy;
        path.quadraticCurveTo(cpx, cpy, x, y);
        break;
      }
      case 'A': {
        const rx = num(), ry = num(), psi = num(), large = flag(), sweep = flag(), x0 = x, y0 = y;
        x = num() + ox; y = num() + oy;
        svgArc(path, x0, y0, x, y, large, sweep, rx, ry, psi);
        break;
      }
      default: i++;
    }
    prev = op;
  }
  return path;
}

function svgArc(path: PathProxy, x1: number, y1: number, x2: number, y2: number, large: number, sweep: number, rx: number, ry: number, degrees: number) {
  if (!rx || !ry) { path.lineTo(x2, y2); return; }
  const psi = degrees * Math.PI / 180, cos = Math.cos(psi), sin = Math.sin(psi);
  const xp = cos * (x1 - x2) / 2 + sin * (y1 - y2) / 2, yp = -sin * (x1 - x2) / 2 + cos * (y1 - y2) / 2;
  const lambda = xp * xp / (rx * rx) + yp * yp / (ry * ry);
  if (lambda > 1) { rx *= Math.sqrt(lambda); ry *= Math.sqrt(lambda); }
  const f = (large === sweep ? -1 : 1) * Math.sqrt(Math.max(0, (rx * rx * ry * ry - rx * rx * yp * yp - ry * ry * xp * xp) / (rx * rx * yp * yp + ry * ry * xp * xp))) || 0;
  const cxp = f * rx * yp / ry, cyp = f * -ry * xp / rx;
  const cx = (x1 + x2) / 2 + cos * cxp - sin * cyp, cy = (y1 + y2) / 2 + sin * cxp + cos * cyp;
  const start = Math.atan2((yp - cyp) / ry, (xp - cxp) / rx), end = Math.atan2((-yp - cyp) / ry, (-xp - cxp) / rx);
  let delta = end - start;
  if (sweep && delta < 0) delta += PI2;
  if (!sweep && delta > 0) delta -= PI2;
  path.data.push(CMD.A, cx, cy, Math.abs(rx), Math.abs(ry), start, delta, psi, sweep);
}
