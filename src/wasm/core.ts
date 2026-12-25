// Loads the Blood core and wraps its memory.
//
// Slices cross the boundary as (pointer, element count). The core keeps no state and never
// frees or stores a pointer it is given, so ownership is entirely on this side: a Buf owns
// one allocation, a Scratch owns every temporary made while a kernel sequence runs.
import { WASM_BASE64 } from './module.ts';

export type Kernels = { memory: WebAssembly.Memory; blood_alloc(bytes: number, align: number): number; blood_free(ptr: number, bytes: number): void } & Record<string, (...args: number[]) => number>;

let kernels: Kernels = null;
let pending: Promise<void> = null;

function decode(text: string): Uint8Array {
  if (typeof (globalThis as any).Buffer === 'function') return (globalThis as any).Buffer.from(text, 'base64');
  const raw = atob(text);
  const bytes = new Uint8Array(raw.length);
  for (let i = 0; i < raw.length; i++) bytes[i] = raw.charCodeAt(i);
  return bytes;
}

function adopt(instance: WebAssembly.Instance) {
  const exports = instance.exports as any;
  exports.__wasm_call_ctors?.();
  kernels = exports;
}

/** Compiles the core. Synchronous wherever the browser allows it, which keeps init() synchronous. */
export function loadCore(): boolean {
  if (kernels) return true;
  if (pending) return false;
  const bytes = decode(WASM_BASE64);
  try {
    adopt(new WebAssembly.Instance(new WebAssembly.Module(bytes as any), {}));
    return true;
  } catch (error) {
    // Older Chromium only compiles modules this size asynchronously on the main thread.
    if (!(error instanceof RangeError)) {
      if (/wasm-(unsafe-)?eval/.test(String(error))) error.message += " Bchart needs `script-src 'wasm-unsafe-eval'` in the Content-Security-Policy.";
      throw error;
    }
    pending = WebAssembly.instantiate(bytes as any, {}).then((result: any) => { adopt(result.instance); });
    return false;
  }
}

/** Resolves once the core can be used. Already resolved in every current browser. */
export function coreReady(): Promise<void> {
  return loadCore() ? Promise.resolve() : pending;
}

export function core(): Kernels {
  if (!kernels) loadCore();
  return kernels;
}

const VIEWS = {
  f64: Float64Array, f32: Float32Array, u32: Uint32Array, i16: Int16Array, u8: Uint8Array,
} as const;
export type Kind = keyof typeof VIEWS;
type ViewOf<K extends Kind> = InstanceType<(typeof VIEWS)[K]>;

let liveBytes = 0;
/** Bytes currently owned by Bufs; tests use it to prove nothing leaks. */
export const wasmBytesInUse = () => liveBytes;

/** One allocation; several Bufs can share it, each a longer one than the last. */
interface Held { ptr: number; bytes: number; used: number; users: number }

function release(held: Held) {
  if (--held.users) return;
  kernels.blood_free(held.ptr, held.bytes);
  liveBytes -= held.bytes;
}

const reclaim = typeof FinalizationRegistry === 'function' ? new FinalizationRegistry(release) : null;

/** A typed array living in wasm memory. Always read it through `view`: memory growth detaches old views. */
export class Buf<K extends Kind = Kind> {
  ptr: number;
  private cached: ViewOf<K>;
  private held: Held;

  constructor(readonly kind: K, readonly len: number, tracked = true, room = len, held?: Held) {
    const size = VIEWS[kind].BYTES_PER_ELEMENT;
    if (!held) {
      const bytes = Math.max(room * size, 16), ptr = core().blood_alloc(bytes, 16) >>> 0;
      if (!ptr) throw new RangeError(`Bchart: could not allocate ${bytes} bytes`);
      held = { ptr, bytes, used: 0, users: 0 };
      liveBytes += bytes;
    }
    held.users++;
    held.used = len * size;
    this.held = held;
    this.ptr = held.ptr;
    if (tracked) reclaim?.register(this, held, this);
  }

  /** A longer one that begins with the elements of this one; the others have to be written. It shares the memory of this one while there is room behind it. */
  extended(len: number): Buf<K> {
    const { kind, held } = this, size = VIEWS[kind].BYTES_PER_ELEMENT;
    if (held.used === this.len * size && len * size <= held.bytes) return new Buf(kind, len, true, len, held);
    const out = new Buf(kind, len, true, Math.ceil(len * 1.5));
    (out.view as any).set(this.view);
    return out;
  }

  static from<K extends Kind>(kind: K, source: ArrayLike<number>): Buf<K> {
    const buf = new Buf(kind, source.length);
    (buf.view as any).set(source);
    return buf;
  }

  get view(): ViewOf<K> {
    const memory = kernels.memory.buffer;
    if (!this.cached || this.cached.buffer !== memory) {
      this.cached = new (VIEWS[this.kind] as any)(memory, this.ptr, this.len);
    }
    return this.cached;
  }

  free() {
    if (!this.held) return;
    reclaim?.unregister(this);
    release(this.held);
    this.held = null;
    this.cached = null;
    this.ptr = 0;
  }
}

/** Runs `work` with an allocator whose buffers are all freed when it returns. */
export function scratch<R>(work: (alloc: <K extends Kind>(kind: K, source: number | ArrayLike<number>) => Buf<K>) => R): R {
  const owned: Buf[] = [];
  try {
    return work((kind, source) => {
      const buf = new Buf(kind, typeof source === 'number' ? source : source.length, false);
      owned.push(buf);
      if (typeof source !== 'number') (buf.view as any).set(source);
      return buf;
    });
  } finally {
    for (const buf of owned) buf.free();
  }
}
