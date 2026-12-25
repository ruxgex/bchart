// The Blood core as compiled to WebAssembly, against plain JavaScript that does the same the slow way.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { Buf, core, loadCore, scratch, wasmBytesInUse } from './.built/internals.mjs';

loadCore();
let seed = 7;
const random = () => { seed = seed + 0x6D2B79F5 | 0; let t = Math.imul(seed ^ seed >>> 15, 1 | seed); t = t + Math.imul(t ^ t >>> 7, 61 | t) ^ t; return ((t ^ t >>> 14) >>> 0) / 4294967296; };
const list = (n, make) => Array.from({ length: n }, (_, i) => make(i));
/** Lengths around the width of a SIMD register, and one that is long. */
const LENGTHS = [0, 1, 2, 3, 4, 5, 7, 8, 9, 15, 16, 17, 31, 33, 1000];

test('imports nothing and reports its version', () => {
  assert.equal(core().bc_version(), 1);
  assert.ok(core().memory instanceof WebAssembly.Memory);
});

test('extent skips gaps and values a log axis cannot show', () => {
  for (const n of LENGTHS) {
    const values = list(n, () => random() < 0.2 ? NaN : random() * 200 - 100);
    for (const above of [-Infinity, 0]) {
      const seen = values.filter(v => v > above);
      scratch(alloc => {
        const xs = alloc('f64', values), out = alloc('f64', 2);
        core().bc_extent(xs.ptr, xs.len, above, out.ptr, out.len);
        assert.deepEqual(Array.from(out.view), seen.length ? [Math.min(...seen), Math.max(...seen)] : [Infinity, -Infinity], `${n} values above ${above}`);
        const rows = list(n >> 1, i => i * 2), some = rows.map(i => values[i]).filter(v => v > above), at = alloc('u32', rows);
        core().bc_extent_at(xs.ptr, xs.len, at.ptr, at.len, above, out.ptr, out.len);
        assert.deepEqual(Array.from(out.view), some.length ? [Math.min(...some), Math.max(...some)] : [Infinity, -Infinity]);
      });
    }
  }
});

test('points scales two columns into pixels', () => {
  for (const n of LENGTHS) {
    const x = list(n, () => random() * 1000), y = list(n, i => i % 5 === 3 ? NaN : random());
    scratch(alloc => {
      const xs = alloc('f64', x), ys = alloc('f64', y), out = alloc('f32', n * 2), rows = list(n >> 1, i => n - 1 - i), at = alloc('u32', rows), some = alloc('f32', rows.length * 2);
      core().bc_points(xs.ptr, n, ys.ptr, n, 0.5, 10, -300, 400, out.ptr, out.len);
      core().bc_points_at(xs.ptr, n, ys.ptr, n, at.ptr, at.len, 0.5, 10, -300, 400, some.ptr, some.len);
      const place = i => [Math.fround(x[i] * 0.5 + 10), Math.fround(y[i] * -300 + 400)];
      assert.deepEqual(Array.from(out.view), x.flatMap((_, i) => place(i)));
      assert.deepEqual(Array.from(some.view), rows.flatMap(place));
    });
  }
});

test('select_range finds the rows of a window', () => {
  for (const n of LENGTHS) {
    const values = list(n, () => random() < 0.1 ? NaN : Math.floor(random() * 50));
    for (const keepNaN of [0, 1]) scratch(alloc => {
      const xs = alloc('f64', values), out = alloc('u32', n + 1), rows = list(n, i => i).filter(i => i % 3), at = alloc('u32', rows);
      const inside = i => values[i] >= 10 && values[i] <= 30 || (!!keepNaN && Number.isNaN(values[i]));
      let found = core().bc_select_range(xs.ptr, n, 10, 30, keepNaN, out.ptr, out.len);
      assert.deepEqual(Array.from(out.view.subarray(0, found)), list(n, i => i).filter(inside));
      found = core().bc_select_range_at(xs.ptr, n, at.ptr, at.len, 10, 30, keepNaN, out.ptr, out.len);
      assert.deepEqual(Array.from(out.view.subarray(0, found)), rows.filter(inside));
    });
  }
});

test('is_sorted', () => {
  const sorted = values => scratch(alloc => { const xs = alloc('f64', values); return core().bc_is_sorted(xs.ptr, xs.len); });
  for (const n of LENGTHS) {
    const values = list(n, i => i);
    assert.equal(sorted(values), 1);
    for (const at of [1, n >> 1, n - 1]) if (at > 0 && at < n) assert.equal(sorted(values.map((v, i) => i === at ? -5 : v)), 0, `${n} values, wrong at ${at}`);
  }
});

test('fold averages, adds and picks per frame', () => {
  const values = list(103, i => i % 11 === 4 ? NaN : Math.round(random() * 100)), frame = 10;
  const ways = [f => f.reduce((a, b) => a + b, 0) / f.length, f => f.reduce((a, b) => a + b, 0), f => Math.min(...f), f => Math.max(...f)];
  ways.forEach((way, how) => scratch(alloc => {
    const ys = alloc('f64', values), out = alloc('f64', 11), at = alloc('u32', 11), n = core().bc_fold(ys.ptr, ys.len, frame, how, out.ptr, out.len, at.ptr, at.len);
    assert.equal(n, 11);
    const frames = list(11, i => values.slice(i * frame, (i + 1) * frame).filter(v => !Number.isNaN(v)));
    frames.forEach((f, i) => assert.ok(Math.abs(out.view[i] - way(f)) < 1e-9, `frame ${i} by ${how}: ${out.view[i]} against ${way(f)}`));
  }));
});

test('m4 keeps the first, last, lowest and highest point of every pixel column', () => {
  const n = 5000, points = new Float32Array(n * 2);
  for (let i = 0; i < n; i++) { points[i * 2] = i / n * 100; points[i * 2 + 1] = random() * 300; }
  scratch(alloc => {
    const xy = alloc('f32', points), out = alloc('u32', n), kept = new Set(out.view.subarray(0, core().bc_m4(xy.ptr, xy.len, 1, 0, out.ptr, out.len)));
    assert.ok(kept.size <= 101 * 4, `${kept.size} points`);
    for (let column = 0; column < 100; column++) {
      const rows = list(n, i => i).filter(i => Math.floor(points[i * 2]) === column), y = i => points[i * 2 + 1];
      const lowest = rows.reduce((a, b) => y(b) < y(a) ? b : a), highest = rows.reduce((a, b) => y(b) > y(a) ? b : a);
      for (const wanted of [rows[0], rows.at(-1), lowest, highest]) assert.ok(kept.has(wanted), `column ${column} misses ${wanted}`);
    }
  });
});

test('rects paints like a plain loop does', () => {
  const w = 37, h = 23, boxes = list(40, () => [random() * 40 - 3, random() * 25 - 3, random() * 12, random() * 9]).flat(), wanted = new Float64Array(w * h);
  // Coverage of each pixel by opaque boxes, one after the other.
  for (let i = 0; i < boxes.length; i += 4) for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
    const across = Math.min(x + 1, boxes[i] + boxes[i + 2]) - Math.max(x, boxes[i]), down = Math.min(y + 1, boxes[i + 1] + boxes[i + 3]) - Math.max(y, boxes[i + 1]);
    if (across > 0 && down > 0) wanted[y * w + x] += (1 - wanted[y * w + x]) * across * down;
  }
  scratch(alloc => {
    const pixels = alloc('u32', new Uint32Array(w * h)), geometry = alloc('f32', boxes), color = alloc('u32', [0xff3080c0]);
    core().bc_rects(pixels.ptr, pixels.len, w, h, geometry.ptr, geometry.len, color.ptr, 1);
    wanted.forEach((share, i) => assert.ok(Math.abs((pixels.view[i] >>> 24) - share * 255) <= 6, `pixel ${i}: ${pixels.view[i] >>> 24} against ${share * 255}`));
  });
});

/** Whether a point is covered by a line through `points`: by one of its pieces, or by one of its corners. */
function coveredBy(points, width, limit) {
  const h = width / 2, shapes = [];
  let last = null;
  for (let k = 0; k + 1 < points.length; k++) {
    const [ax, ay] = points[k], length = Math.hypot(points[k + 1][0] - ax, points[k + 1][1] - ay), u = (points[k + 1][0] - ax) / length, v = (points[k + 1][1] - ay) / length;
    shapes.push((x, y) => { const along = (x - ax) * u + (y - ay) * v; return along >= 0 && along <= length && Math.abs((y - ay) * u - (x - ax) * v) <= h; });
    if (last) {
      // Behind both ends, on the outer side, and not beyond the tip.
      const [p, q] = last, side = p * v - q * u > 0 ? -1 : 1, half = Math.sqrt((1 + p * u + q * v) / 2), wide = Math.hypot(p - u, q - v);
      shapes.push((x, y) => {
        const dx = x - ax, dy = y - ay;
        return dx * p + dy * q >= 0 && dx * u + dy * v <= 0 && (dy * p - dx * q) * side <= h && (dy * u - dx * v) * side <= h && (half * limit >= 1 || dx * (p - u) + dy * (q - v) <= h * half * wide);
      });
    }
    last = [u, v];
  }
  return (x, y) => shapes.some(inside => inside(x, y));
}

test('strands cover what polylines of that width cover, ends and corners included', () => {
  const w = 40, h = 30, STEPS = 8, kinds = {
    'two points': () => [[random() * 40, random() * 30], [random() * 40, random() * 30]],
    'a corner': () => { const from = random() * 7, to = from + (random() - 0.5) * 3; return [[20 - 12 * Math.cos(from), 15 - 12 * Math.sin(from)], [20, 15], [20 + 12 * Math.cos(to), 15 + 12 * Math.sin(to)]]; },
    'any points': () => list(5, () => [5 + random() * 30, 5 + random() * 20]),
    'a curve': () => { const from = random() * 7, r = 5 + random() * 6; return list(20, i => [20 + r * Math.cos(from + i * 0.2), 15 + r * Math.sin(from + i * 0.2)]); },
  };
  for (const [kind, make] of Object.entries(kinds)) for (let round = 0; round < 12; round++) {
    const points = make(), width = 0.5 + random() * 3.7, limit = round % 3 ? 10 : 0, inside = coveredBy(points, width, limit), wanted = new Float64Array(w * h);
    // Many small dots in each pixel, those on the line counted.
    for (let y = 0; y < h * STEPS; y++) for (let x = 0; x < w * STEPS; x++) if (inside((x + 0.5) / STEPS, (y + 0.5) / STEPS)) wanted[Math.floor(y / STEPS) * w + Math.floor(x / STEPS)] += 1 / STEPS ** 2;
    scratch(alloc => {
      const xy = alloc('f32', points.flat()), start = alloc('u32', [0, points.length]), row = alloc('u32', [0]), color = alloc('u32', [0xff000000]);
      const painted = alloc('u32', new Uint32Array(w * h)), field = alloc('i16', new Int16Array(w * h)), resolved = alloc('u32', w * h);
      core().bc_strands(painted.ptr, painted.len, w, h, xy.ptr, xy.len, start.ptr, start.len, row.ptr, 1, color.ptr, 1, width, limit);
      core().bc_splat_strands(field.ptr, field.len, w, h, xy.ptr, xy.len, start.ptr, start.len, row.ptr, 1, width, limit, 1, 0);
      core().bc_splat_resolve(field.ptr, field.len, w, 0, 0, 0, w, h, resolved.ptr, resolved.len);
      for (const [way, { view }] of Object.entries({ painted, resolved })) {
        const flaws = Array.from(view, (pixel, i) => Math.abs((pixel >>> 24) / 255 - wanted[i])), sum = values => values.reduce((a, b) => a + b, 0), what = `${way}, ${kind}, width ${width}, limit ${limit}: ${JSON.stringify(points)}`;
        assert.ok(sum(flaws) <= sum(Array.from(wanted)) * 0.1 + 0.6, `${sum(flaws)} of ${sum(Array.from(wanted))} pixels wrong; ${what}`);
        // Several edges in one pixel are not told apart exactly.
        if (kind !== 'any points') assert.ok(Math.max(...flaws) <= 0.4, `a pixel is wrong by ${Math.max(...flaws)}; ${what}`);
      }
    });
  }
});

test('lines that can hardly be seen add up to the right colour', () => {
  const n = 3000, w = 24, h = 9, points = list(n, () => [2, 4.5, 20, 4.5]).flat();
  for (const [r, g, b, alpha] of [[200, 100, 50, 1], [90, 240, 10, 3], [255, 128, 1, 12]]) scratch(alloc => {
    const pixels = alloc('u32', new Uint32Array(w * h)), xy = alloc('f32', points), start = alloc('u32', list(n + 1, i => i * 2)), rows = alloc('u32', list(n, i => i)), color = alloc('u32', new Uint32Array(n).fill(((alpha << 24) | (b << 16) | (g << 8) | r) >>> 0));
    core().bc_strands(pixels.ptr, pixels.len, w, h, xy.ptr, xy.len, start.ptr, start.len, rows.ptr, n, color.ptr, n, 0.5, 10);
    const share = 1 - (1 - alpha / 255 / 2) ** n, seen = pixels.view[4 * w + 10];
    [r, g, b, 255].forEach((channel, i) => assert.ok(Math.abs((seen >>> (i * 8) & 255) - channel * share) <= 9, `alpha ${alpha}, channel ${i}: ${seen >>> (i * 8) & 255} against ${channel * share}`));
  });
});

test('flatten leaves straight lines alone and follows curves', () => {
  const flatten = (points, smooth, within) => scratch(alloc => {
    const xy = alloc('f32', points.flat()), start = alloc('u32', [0, points.length]), ends = alloc('u32', 2), none = alloc('f32', 0);
    const n = core().bc_flatten(xy.ptr, xy.len, start.ptr, start.len, smooth, within, none.ptr, 0, ends.ptr, ends.len), out = alloc('f32', n * 2);
    assert.deepEqual(Array.from(ends.view), [0, n]);
    assert.equal(core().bc_flatten(xy.ptr, xy.len, start.ptr, start.len, smooth, within, out.ptr, out.len, ends.ptr, ends.len), n);
    return list(n, i => [out.view[i * 2], out.view[i * 2 + 1]]);
  });
  const zigzag = [[0, 0], [100, 80], [200, 0], [300, 80]];
  assert.deepEqual(flatten(zigzag, 0, 0.25), zigzag);
  assert.deepEqual(flatten([[0, 0], [50, 50], [100, 100]], 0.5, 0.25), [[0, 0], [50, 50], [100, 100]]);
  const rough = flatten(zigzag, 0.5, 1), fine = flatten(zigzag, 0.5, 0.01);
  assert.ok(rough.length > 8 && fine.length > rough.length * 3, `${rough.length} and ${fine.length} points`);
  for (const point of zigzag) assert.ok(fine.some(([x, y]) => Math.hypot(x - point[0], y - point[1]) < 1e-3));
  // No point of the fine curve is further from the rough one than was asked for.
  const apart = ([x, y], [ax, ay], [bx, by]) => {
    const t = Math.max(0, Math.min(1, ((x - ax) * (bx - ax) + (y - ay) * (by - ay)) / ((bx - ax) ** 2 + (by - ay) ** 2)));
    return Math.hypot(x - ax - t * (bx - ax), y - ay - t * (by - ay));
  };
  for (const point of fine) assert.ok(Math.min(...rough.slice(1).map((end, i) => apart(point, rough[i], end))) <= 1.01);
});

test('bend cuts curves with a control point into straight pieces', () => {
  // Each line has two points; the control point of the second one is missing, so it is straight.
  const lines = [[[0, 0], [100, 0], [50, 80]], [[5, 5], [60, 90], null], [[0, 10], [0, 10], [40, 40]], [[10, 0], [90, 0], [50, 0.2]]];
  for (const within of [1, 0.05]) scratch(alloc => {
    const xy = alloc('f32', lines.flatMap(([a, b]) => [...a, ...b])), by = alloc('f32', lines.flatMap(([, , c]) => c || [NaN, NaN])), ends = alloc('u32', lines.length + 1), none = alloc('f32', 0);
    const n = core().bc_bend(xy.ptr, xy.len, by.ptr, by.len, within, none.ptr, 0, ends.ptr, ends.len), out = alloc('f32', n * 2);
    assert.equal(core().bc_bend(xy.ptr, xy.len, by.ptr, by.len, within, out.ptr, out.len, ends.ptr, ends.len), n);
    assert.equal(ends.view[lines.length], n);
    lines.forEach(([a, b, c], i) => {
      const points = list(ends.view[i + 1] - ends.view[i], k => Array.from(out.view.subarray((ends.view[i] + k) * 2, (ends.view[i] + k) * 2 + 2)));
      assert.deepEqual([points[0], points.at(-1)], [a, b]);
      if (!c) { assert.equal(points.length, 2); return; }
      // Wherever the curve is, one of the pieces is near.
      for (let t = 0; t <= 1; t += 0.01) {
        const [x, y] = [0, 1].map(k => a[k] * (1 - t) ** 2 + c[k] * 2 * t * (1 - t) + b[k] * t * t);
        const far = Math.min(...points.slice(1).map(([bx, by], k) => {
          const [ax, ay] = points[k], length = (bx - ax) ** 2 + (by - ay) ** 2, at = length ? Math.max(0, Math.min(1, ((x - ax) * (bx - ax) + (y - ay) * (by - ay)) / length)) : 0;
          return Math.hypot(x - ax - at * (bx - ax), y - ay - at * (by - ay));
        }));
        assert.ok(far <= within * 1.01, `line ${i} is off by ${far} at ${t}`);
      }
    });
    assert.ok(ends.view[1] < 40 && ends.view[4] - ends.view[3] <= (within < 0.1 ? 4 : 2), `${Array.from(ends.view)}`);
  });
});

test('the grid index finds the same points as a search through all', () => {
  const n = 3000, xy = new Float32Array(n * 2).map(() => random() * 500), cell = 20, nx = 26, ny = 26;
  scratch(alloc => {
    const points = alloc('f32', xy), start = alloc('u32', nx * ny + 1), items = alloc('u32', n), found = alloc('u32', n);
    assert.equal(core().bc_index_build(0, 0, cell, nx, ny, points.ptr, points.len, start.ptr, start.len, items.ptr, items.len), n);
    for (let i = 0; i < 50; i++) {
      const x0 = random() * 450, y0 = random() * 450, x1 = x0 + random() * 60, y1 = y0 + random() * 60;
      const count = core().bc_index_rect(0, 0, cell, nx, ny, points.ptr, points.len, start.ptr, start.len, items.ptr, items.len, x0, y0, x1, y1, found.ptr, found.len);
      const wanted = list(n, k => k).filter(k => xy[k * 2] >= Math.fround(x0) && xy[k * 2] <= Math.fround(x1) && xy[k * 2 + 1] >= Math.fround(y0) && xy[k * 2 + 1] <= Math.fround(y1));
      assert.deepEqual(Array.from(found.view.subarray(0, count)).sort((a, b) => a - b), wanted);
    }
  });
});

test('a treemap covers its area in proportion to the values', () => {
  const values = [100, 40, 30, 20, 10], n = values.length;
  scratch(alloc => {
    const first = alloc('u32', [1, 0, 0, 0, 0]), count = alloc('u32', [4, 0, 0, 0, 0]), value = alloc('f64', values), zero = () => alloc('f64', new Float64Array(n)), never = alloc('f64', new Float64Array(n).fill(NaN));
    const out = alloc('f64', new Float64Array(n * 4)), state = alloc('u32', new Uint32Array(n)), border = zero(), gap = zero(), upper = zero(), least = zero();
    out.view.set([0, 0, 200, 100]);
    core().bc_treemap(first.ptr, n, count.ptr, n, value.ptr, n, border.ptr, n, gap.ptr, n, upper.ptr, n, least.ptr, n, never.ptr, n, (1 + Math.sqrt(5)) / 2, 1, 0xffffffff, out.ptr, out.len, state.ptr, n);
    const box = i => Array.from(out.view.subarray(i * 4, i * 4 + 4));
    for (let i = 1; i < n; i++) assert.ok(Math.abs(box(i)[2] * box(i)[3] - values[i] / 100 * 20000) < 1e-6, `area ${i}`);
    for (let i = 1; i < n; i++) for (let j = i + 1; j < n; j++) {
      const a = box(i), b = box(j), across = Math.min(a[0] + a[2], b[0] + b[2]) - Math.max(a[0], b[0]), down = Math.min(a[1] + a[3], b[1] + b[3]) - Math.max(a[1], b[1]);
      assert.ok(across < 1e-6 || down < 1e-6, `${i} and ${j} overlap`);
    }
  });
});

test('the force layout pulls linked nodes together and pushes others apart', () => {
  scratch(alloc => {
    const n = 4, p = alloc('f64', [0, 0, 100, 5, 200, -3, 300, 8]), prev = alloc('f64', p.view.slice()), push = alloc('f64', new Float64Array(n).fill(50)), fixed = alloc('u32', new Uint32Array(n)), edges = alloc('u32', [0, 1]), length = alloc('f64', [30]);
    core().bc_force(p.ptr, p.len, prev.ptr, prev.len, push.ptr, n, fixed.ptr, n, edges.ptr, 2, length.ptr, 1, 150, 0, 0.1, 0.6, 200);
    const far = (a, b) => Math.hypot(p.view[a * 2] - p.view[b * 2], p.view[a * 2 + 1] - p.view[b * 2 + 1]);
    assert.ok(p.view.every(Number.isFinite));
    for (const [a, b] of [[0, 2], [0, 3], [1, 2], [1, 3], [2, 3]]) assert.ok(far(0, 1) < far(a, b) + 40, `${a}-${b}`);
  });
});

test('views follow the memory when it grows', () => {
  const small = Buf.from('f64', [1, 2, 3]), before = small.view, memory = core().memory.buffer;
  const big = [];
  while (core().memory.buffer === memory) big.push(new Buf('f64', 1 << 20));
  assert.equal(before.length, 0, 'the old view is detached');
  assert.deepEqual(Array.from(small.view), [1, 2, 3]);
  for (const buf of [small, ...big]) buf.free();
});

test('scratch memory is given back, also when the work fails', () => {
  const used = wasmBytesInUse();
  scratch(alloc => { alloc('f64', 1000); alloc('u8', [1, 2, 3]); assert.ok(wasmBytesInUse() > used); });
  assert.throws(() => scratch(alloc => { alloc('f64', 1000); throw new Error('stop'); }), /stop/);
  assert.equal(wasmBytesInUse(), used);
  const buf = new Buf('u32', 10);
  buf.free();
  buf.free();
  assert.equal(wasmBytesInUse(), used);
});
