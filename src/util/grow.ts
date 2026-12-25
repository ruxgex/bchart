// Typed arrays that get longer at their end, for data that keeps coming.

type List = Float64Array | Float32Array | Uint32Array | Int32Array | Uint8Array;

/** Up to which byte the memory of the lists made here is taken. */
const ends = new WeakMap<ArrayBufferLike, number>();

/**
 * A list of `length` elements that begins with those of `list`; the others are up to the caller. `list` stays as it is.
 * On average this takes time in proportion to what is added: the two share their memory while there is room behind it.
 */
export function grow<T extends List>(list: T, length: number): T {
  const { buffer, byteOffset: start, BYTES_PER_ELEMENT: size } = list, Type = list.constructor as any, end = start + length * size;
  if (ends.get(buffer) === start + list.length * size && end <= buffer.byteLength) {
    ends.set(buffer, end);
    return new Type(buffer, start, length);
  }
  const out = new Type(Math.ceil(length * 1.5));
  out.set(list);
  ends.set(out.buffer, length * size);
  return out.subarray(0, length);
}
