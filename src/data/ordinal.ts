// The categories of an axis, and their positions.
import { isObject, isString } from '../util/util.ts';

let uid = 0;
export class OrdinalMeta {
  readonly uid = ++uid;
  private map: Map<any, number>;
  constructor(public categories: any[] = [], private collect = false, private dedupe = true) {}
  static fromAxis(axisModel: any): OrdinalMeta {
    const { data, dedplication } = axisModel.option;
    const categories = data && Array.from(data, (item: any) => isObject(item) && item.value != null ? item.value : item + '');
    return new OrdinalMeta(categories || [], !categories, dedplication !== false);
  }
  private index() {
    if (!this.map) { this.map = new Map(); this.categories.forEach((c, i) => this.map.set(c, i)); }
    return this.map;
  }
  get collecting() { return this.collect; }
  /** Whether no category comes twice. */
  isUnique(): boolean { return this.collect ? this.dedupe : this.index().size === this.categories.length; }
  getOrdinal(category: any): number { return this.index().get(category); }
  parseAndCollect(category: any): number {
    if (!isString(category) && !this.collect) return category;
    if (this.collect && !this.dedupe) return this.categories.push(category) - 1;
    const map = this.index();
    let at = map.get(category);
    if (at == null) {
      if (!this.collect) return NaN;
      at = this.categories.push(category) - 1;
      map.set(category, at);
    }
    return at;
  }
}
