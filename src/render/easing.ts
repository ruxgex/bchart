// Easing functions by the names ECharts options use.
import { hasOwn } from '../util/util.ts';
export type Easing = (k: number) => number;

const PI = Math.PI;
const bounceOut: Easing = k => {
  if (k < 1 / 2.75) return 7.5625 * k * k;
  if (k < 2 / 2.75) return 7.5625 * (k -= 1.5 / 2.75) * k + 0.75;
  if (k < 2.5 / 2.75) return 7.5625 * (k -= 2.25 / 2.75) * k + 0.9375;
  return 7.5625 * (k -= 2.625 / 2.75) * k + 0.984375;
};
const power = (name: string, n: number): Record<string, Easing> => ({
  [name + 'In']: k => Math.pow(k, n),
  [name + 'Out']: k => 1 - Math.pow(1 - k, n),
  [name + 'InOut']: k => k < 0.5 ? Math.pow(2 * k, n) / 2 : 1 - Math.pow(2 - 2 * k, n) / 2,
});
const elastic = (k: number) => Math.pow(2, 10 * (k - 1)) * Math.sin((k - 1 - 0.1) * (2 * PI) / 0.4);

export const easing: Record<string, Easing> = {
  linear: k => k,
  ...power('quadratic', 2), ...power('cubic', 3), ...power('quartic', 4), ...power('quintic', 5),
  sinusoidalIn: k => 1 - Math.cos(k * PI / 2),
  sinusoidalOut: k => Math.sin(k * PI / 2),
  sinusoidalInOut: k => 0.5 * (1 - Math.cos(PI * k)),
  exponentialIn: k => k === 0 ? 0 : Math.pow(1024, k - 1),
  exponentialOut: k => k === 1 ? 1 : 1 - Math.pow(2, -10 * k),
  exponentialInOut: k => k === 0 ? 0 : k === 1 ? 1 : (k *= 2) < 1 ? 0.5 * Math.pow(1024, k - 1) : 0.5 * (-Math.pow(2, -10 * (k - 1)) + 2),
  circularIn: k => 1 - Math.sqrt(1 - k * k),
  circularOut: k => Math.sqrt(1 - (--k * k)),
  circularInOut: k => (k *= 2) < 1 ? -0.5 * (Math.sqrt(1 - k * k) - 1) : 0.5 * (Math.sqrt(1 - (k -= 2) * k) + 1),
  elasticIn: k => k === 0 ? 0 : k === 1 ? 1 : -elastic(k),
  elasticOut: k => k === 0 ? 0 : k === 1 ? 1 : Math.pow(2, -10 * k) * Math.sin((k - 0.1) * (2 * PI) / 0.4) + 1,
  elasticInOut: k => k === 0 ? 0 : k === 1 ? 1 : (k *= 2) < 1 ? -0.5 * elastic(k) : Math.pow(2, -10 * (k - 1)) * Math.sin((k - 1 - 0.1) * (2 * PI) / 0.4) * 0.5 + 1,
  backIn: k => k * k * (2.70158 * k - 1.70158),
  backOut: k => --k * k * (2.70158 * k + 1.70158) + 1,
  backInOut: k => { const s = 1.70158 * 1.525; return (k *= 2) < 1 ? 0.5 * (k * k * ((s + 1) * k - s)) : 0.5 * ((k -= 2) * k * ((s + 1) * k + s) + 2); },
  bounceIn: k => 1 - bounceOut(1 - k),
  bounceOut,
  bounceInOut: k => k < 0.5 ? (1 - bounceOut(1 - k * 2)) * 0.5 : bounceOut(k * 2 - 1) * 0.5 + 0.5,
  ease: bezier(0.25, 0.1, 0.25, 1),
  'ease-in': bezier(0.42, 0, 1, 1),
  'ease-out': bezier(0, 0, 0.58, 1),
  'ease-in-out': bezier(0.42, 0, 0.58, 1),
};

function bezier(x1: number, y1: number, x2: number, y2: number): Easing {
  const at = (a: number, b: number, t: number) => { const u = 1 - t; return 3 * u * u * t * a + 3 * u * t * t * b + t * t * t; };
  return k => {
    if (k <= 0 || k >= 1) return k <= 0 ? 0 : 1;
    let lo = 0, hi = 1, t = k;
    for (let i = 0; i < 24; i++) {
      const x = at(x1, x2, t);
      if (Math.abs(x - k) < 1e-5) break;
      if (x < k) lo = t; else hi = t;
      t = (lo + hi) / 2;
    }
    return at(y1, y2, t);
  };
}

export function resolveEasing(value: any): Easing {
  if (typeof value === 'function') return value;
  if (typeof value !== 'string') return null;
  if (hasOwn(easing, value)) return easing[value];
  const m = /cubic-bezier\(([^)]*)\)/.exec(value);
  if (!m) return null;
  const n = m[1].split(',').map(parseFloat);
  return n.length === 4 && n.every(isFinite) ? (easing[value] = bezier(n[0], n[1], n[2], n[3])) : null;
}
