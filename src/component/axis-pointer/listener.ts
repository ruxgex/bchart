// Pointer events for axis pointers and tooltips. Both may want to show or hide the tooltip for one
// event; only the last request to show it, or else to hide it, is carried out.
type Trigger = 'click' | 'mousemove' | 'mousewheel' | 'leave';
type Listener = (trigger: Trigger, event: any, dispatch: (payload: any) => void) => void;
const listeners = new WeakMap<any, Map<string, Listener>>();

export function listenToPointer(key: string, api: any, listener: Listener) {
  const zr = api.getZr();
  let own = listeners.get(zr);
  if (!own) {
    listeners.set(zr, own = new Map());
    const on = (event: string, trigger: Trigger) => zr.on(event, (e: any) => {
      const wanted: Record<string, any> = {};
      const dispatch = (payload: any) => {
        if (payload.type === 'showTip' || payload.type === 'hideTip') wanted[payload.type] = payload;
        else api.dispatchAction({ ...payload, dispatchAction: dispatch });
      };
      // A handler may dispose of the chart meanwhile.
      for (const [key, each] of Array.from(own)) if (own.get(key) === each) each(trigger, trigger === 'leave' ? null : e, dispatch);
      const last = wanted.showTip || wanted.hideTip;
      if (last && own.size) api.dispatchAction({ ...last, dispatchAction: null });
    });
    on('click', 'click');
    on('mousemove', 'mousemove');
    on('mousewheel', 'mousewheel');
    on('globalout', 'leave');
  }
  own.set(key, listener);
}
export const stopListening = (key: string, api: any) => { listeners.get(api.getZr())?.delete(key); };
