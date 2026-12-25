// The zooms made with the toolbox, so that its back button can undo them.
type Snapshot = Map<string, any>;
const stores = new WeakMap<any, Snapshot[]>();
const store = (ecModel: any) => {
  let list = stores.get(ecModel);
  if (!list) stores.set(ecModel, list = [new Map()]);
  return list;
};

/** Remembers new ranges; ranges zoomed for the first time also remember where they started. */
export function push(ecModel: any, next: Snapshot) {
  const list = store(ecModel);
  next.forEach((_, id) => {
    if (list.some(snapshot => snapshot.has(id))) return;
    const zoom = ecModel.queryComponents({ mainType: 'dataZoom', subType: 'select', id })[0];
    if (!zoom) return;
    const [start, end] = zoom.getPercentRange();
    list[0].set(id, { dataZoomId: id, start, end });
  });
  list.push(next);
}
/** The ranges to go back to. */
export function pop(ecModel: any): Snapshot {
  const list = store(ecModel), head = list[list.length - 1], out: Snapshot = new Map();
  if (list.length > 1) list.pop();
  head.forEach((_, id) => {
    for (let i = list.length - 1; i >= 0; i--) {
      if (!list[i].has(id)) continue;
      out.set(id, list[i].get(id));
      break;
    }
  });
  return out;
}
export const clear = (ecModel: any) => { stores.delete(ecModel); };
export const count = (ecModel: any) => store(ecModel).length;
