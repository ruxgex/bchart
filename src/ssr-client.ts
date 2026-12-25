// For pages that show the SVG text of a server without loading the library: tells which item the pointer is on.
type Kind = 'mouseover' | 'mouseout' | 'click';
export interface ClientEvent { type: Kind; ssrType: 'legend' | 'chart'; seriesIndex?: number; dataIndex?: number; event: Event }
export interface ClientOptions { on?: Partial<Record<Kind, (params: ClientEvent) => void>> }

export function hydrate(dom: HTMLElement, options: ClientOptions): void {
  const svg = dom.querySelector('svg');
  if (!svg) { console.error('No SVG element found in the DOM.'); return; }
  const on = options?.on || {};
  for (const type of Object.keys(on) as Kind[]) {
    const listener = on[type];
    if (typeof listener !== 'function') continue;
    svg.addEventListener(type, (event: Event) => {
      const target = event.target as Element, read = (name: string) => target.getAttribute('ecmeta_' + name);
      if (typeof target?.getAttribute !== 'function') return;
      const ssrType = read('ssr_type'), index = (name: string) => { const text = read(name); return text ? parseInt(text, 10) : undefined; };
      if (!ssrType || read('silent') === 'true') return;
      listener({ type, ssrType: ssrType as ClientEvent['ssrType'], seriesIndex: index('series_index'), dataIndex: index('data_index'), event });
    });
  }
}
