// Matches the items of two lists by key, so that views can tell what is new, what stayed and what is gone.
import type { Dict } from '../util/util.ts';

type KeyOf = (item: any, index: number) => any;

export class DataDiffer {
  private added: (index: number) => void;
  private updated: (index: number, oldIndex: number) => void;
  private removed: (oldIndex: number) => void;
  constructor(private before: ArrayLike<any>, private after: ArrayLike<any>, private oldKey: KeyOf = item => item, private newKey: KeyOf = item => item, readonly context?: any) {}

  add(callback: (index: number) => void) { this.added = callback; return this; }
  update(callback: (index: number, oldIndex: number) => void) { this.updated = callback; return this; }
  remove(callback: (oldIndex: number) => void) { this.removed = callback; return this; }

  execute() {
    const { before, after } = this, places = new Map<string, number[]>(), pending: Dict<boolean> = {};
    for (let i = 0; i < after.length; i++) {
      const key = `${this.newKey(after[i], i)}`, list = places.get(key);
      if (list) list.push(i); else places.set(key, [i]);
    }
    for (let i = 0; i < before.length; i++) {
      const at = places.get(`${this.oldKey(before[i], i)}`)?.shift();
      if (at == null) this.removed?.(i);
      else { pending[at] = true; this.updated?.(at, i); }
    }
    for (let i = 0; i < after.length; i++) if (!pending[i]) this.added?.(i);
  }
}
