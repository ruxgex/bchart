// Where the library runs, as `echarts.env` tells.
export const env = (() => {
  const inBrowser = typeof document !== 'undefined', agent = typeof navigator !== 'undefined' ? navigator.userAgent || '' : '';
  const node = !inBrowser && (typeof self === 'undefined' || agent.includes('Node.js'));
  const edge = agent.match(/Edge?\/([\d.]+)/), firefox = agent.match(/Firefox\/([\d.]+)/);
  return {
    browser: {
      firefox: !!firefox, ie: false, edge: !!edge, newEdge: !!edge && +edge[1].split('.')[0] > 18, weChat: /micromessenger/i.test(agent),
      version: (firefox || edge)?.[1],
    },
    node, wxa: false, worker: !inBrowser && !node,
    svgSupported: true, touchEventsSupported: inBrowser && 'ontouchstart' in window, pointerEventsSupported: inBrowser && 'onpointerdown' in window,
    domSupported: inBrowser, transformSupported: inBrowser, transform3dSupported: inBrowser, defPropSupported: true, hasGlobalWindow: typeof window !== 'undefined',
  };
})();
