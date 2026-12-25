// Runs inside the browser page: gives an example the globals the ECharts site gives it, with
// randomness, time and timers under control so two runs draw the same thing.
/* global $, echarts */
(() => {
  const NOW = Date.UTC(2024, 4, 15, 10, 30);
  let busy = 0;
  const track = promise => { busy++; const done = () => { busy--; }; promise.then(done, done); return promise; };

  const send = XMLHttpRequest.prototype.send;
  XMLHttpRequest.prototype.send = function (...args) {
    busy++;
    this.addEventListener('loadend', () => { setTimeout(() => { busy--; }); });
    return send.apply(this, args);
  };
  const realFetch = window.fetch;
  window.fetch = (...args) => track(realFetch(...args));
  const src = Object.getOwnPropertyDescriptor(HTMLImageElement.prototype, 'src');
  Object.defineProperty(HTMLImageElement.prototype, 'src', {
    get() { return src.get.call(this); },
    set(value) {
      busy++;
      const done = () => { setTimeout(() => { busy--; }); };
      this.addEventListener('load', done, { once: true });
      this.addEventListener('error', done, { once: true });
      src.set.call(this, value);
    },
  });

  // Films stop the clock of the page; waiting needs the real one.
  const real = window.realTime || { frame: window.requestAnimationFrame.bind(window), now: () => performance.now() };
  const frame = () => new Promise(resolve => real.frame(() => setTimeout(resolve)));
  /** ECharts draws large series over several frames. */
  const drawing = () => !window.realTime && !!window.chart?._scheduler?.unfinished;
  async function settle(limit) {
    const started = real.now();
    let quiet = 0;
    while (quiet < 3 && real.now() - started < limit) {
      await frame();
      quiet = busy || drawing() ? 0 : quiet + 1;
    }
  }

  /** Images inside the code are then there at once, as they are on the ECharts site when an example runs again. */
  const kept = [];
  const preload = code => Promise.all((code.match(/data:image\/[^'"`]+/g) || []).map(uri => new Promise(resolve => {
    const image = new Image();
    kept.push(image);
    image.onload = image.onerror = resolve;
    image.src = uri;
  })));

  function generator(seed) {
    return () => {
      seed = seed + 0x6D2B79F5 | 0;
      let t = Math.imul(seed ^ seed >>> 15, 1 | seed);
      t = t + Math.imul(t ^ t >>> 7, 61 | t) ^ t;
      return ((t ^ t >>> 14) >>> 0) / 4294967296;
    };
  }

  /** Timers that fire in order, on demand. */
  function clock() {
    const timers = [];
    let now = 0, id = 1;
    const add = (fn, delay, every) => { timers.push({ id: id, at: now + Math.max(+delay || 0, 1), fn, every }); return id++; };
    const clear = which => { const at = timers.findIndex(t => t.id === which); if (at >= 0) timers.splice(at, 1); };
    return {
      setTimeout: (fn, delay, ...args) => add(() => fn(...args), delay),
      setInterval: (fn, delay, ...args) => add(() => fn(...args), delay, Math.max(+delay || 0, 1)),
      clearTimeout: clear, clearInterval: clear,
      now: () => now,
      next(limit) {
        timers.sort((a, b) => a.at - b.at || a.id - b.id);
        const timer = timers[0];
        if (!timer || timer.at > limit) return false;
        now = timer.at;
        if (timer.every) timer.at += timer.every; else timers.shift();
        timer.fn();
        return true;
      },
    };
  }

  /** Does something to the chart that is there, and waits until it is drawn. Returns new errors. */
  window.change = async source => {
    const errors = window.__errors, before = errors.length;
    try { await (0, eval)(`(${source})`)(window.chart); } catch (error) { errors.push(String(error?.stack || error)); }
    await settle(3000);
    if (window.chart.getOption()?.brush?.length) await new Promise(done => window.setTimeout(done, 400));
    await settle(2000);
    return errors.slice(before);
  };

  window.runExample = async ({ code, theme, renderer, animation, timers = 6, until = 4000, rest = 0 }) => {
    const errors = window.__errors = [];
    const report = error => errors.push(String(error?.stack || error));
    window.addEventListener('error', e => report(e.error || e.message));
    window.addEventListener('unhandledrejection', e => report(e.reason));

    const own = {};
    for (const key of Object.getOwnPropertyNames(Math)) own[key] = Math[key];
    own.random = generator(1);
    const time = clock();
    /** Runs what the example has scheduled next. */
    window.nextTimer = () => time.next(Infinity);
    class FixedDate extends Date {
      constructor(...args) { if (args.length) super(...args); else super(NOW + time.now()); }
      static now() { return NOW + time.now(); }
    }

    if (!animation) {
      echarts.registerPreprocessor(option => {
        option.animation = false;
        for (const series of [].concat(option.series || [])) if (series) series.animation = false;
      });
    }
    await preload(code);
    const dom = document.getElementById('main');
    const chart = window.chart = echarts.init(dom, theme || null, { renderer });
    const app = {};
    try {
      // eslint-disable-next-line no-new-func
      const run = new Function('myChart', 'app', 'setTimeout', 'setInterval', 'clearTimeout', 'clearInterval', 'ROOT_PATH', 'CDN_PATH', 'Math', 'Date', 'ecStat', 'ecSimpleTransform',
        `var option;\n${code}\n;return option;`);
      const option = run(chart, app, time.setTimeout, time.setInterval, time.clearTimeout, time.clearInterval, '/assets', '/npm/', own, FixedDate, window.ecStat, window.ecSimpleTransform);
      if (option && typeof option === 'object') chart.setOption(option, true);
    } catch (error) { report(error); }
    await settle(8000);
    for (let i = 0; i < timers; i++) {
      try { if (!time.next(until)) break; } catch (error) { report(error); }
      await settle(2000);
    }
    // Brushes report what they selected a little later, by a timer of the library.
    if (/brush/.test(code)) await new Promise(done => window.setTimeout(done, 400));
    await settle(2000);
    // 3D scenes are refined over many frames.
    if (rest) await new Promise(done => window.setTimeout(done, rest));
    return errors;
  };
})();
