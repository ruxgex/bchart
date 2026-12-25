// `autoCurveness`: several edges between the same two nodes bend away from one another.
import { isArray, isNumber } from '../../util/util.ts';
import type { GraphEdge } from '../../data/graph.ts';

interface Bundle { edges: number[]; forward: boolean }

export class Curveness {
  private bundles = new Map<string, Bundle>();
  /** `setting` is true, how many different bends to prepare, or the bends themselves. */
  constructor(private setting: any, edges: GraphEdge[]) {
    for (const edge of edges) {
      const [key, opposite] = this.keys(edge), own = this.bundles.get(key), other = this.bundles.get(opposite);
      if (own) {
        own.forward = !other;
        if (other) other.forward = true;
        own.edges.push(edge.index);
      } else this.bundles.set(key, { edges: [edge.index], forward: false });
    }
  }
  private keys({ node1, node2 }: GraphEdge) { return [`${node1.index}>${node2.index}`, `${node2.index}>${node1.index}`]; }
  /** 0, -0.2, 0.2, -0.4, 0.4, … */
  private bend(at: number, total: number): number {
    if (isArray(this.setting)) return this.setting[at];
    const length = Math.max(isNumber(this.setting) ? this.setting : 20, total);
    return at < (length % 2 ? length + 2 : length + 3) ? (at % 2 ? -(at + 1) : at) / 10 : undefined;
  }
  /** `mirrored` is for layouts in which a positive bend goes the other way for edges in the opposite direction. */
  of(edge: GraphEdge, mirrored?: boolean): number {
    const [key, opposite] = this.keys(edge), own = this.bundles.get(key), ahead = this.bundles.get(opposite)?.edges.length || 0;
    const total = own.edges.length + ahead, fixed = isArray(this.setting), parity = fixed || total % 2 ? 0 : 1, at = own.edges.indexOf(edge.index);
    if (own.forward) return this.bend(at + parity, total);
    const bend = this.bend(at + ahead + parity, total), start = fixed && this.setting[0] !== 0 ? (ahead % 2 ? 0 : 1) : ahead;
    return mirrored && (start + parity) % 2 === 0 ? -bend : bend;
  }
}
