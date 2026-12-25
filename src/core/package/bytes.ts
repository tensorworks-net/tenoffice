export function concat(parts: readonly Uint8Array[]): Uint8Array<ArrayBuffer> {
  const out = new Uint8Array(parts.reduce((sum, { length }) => sum + length, 0));
  let at = 0;
  for (const part of parts) {
    out.set(part, at);
    at += part.length;
  }
  return out;
}

// Numbers one after another, little-endian: `bytes('u2 i4', 1, -2)`.
export function bytes(layout: string, ...values: readonly number[]): Uint8Array<ArrayBuffer> {
  const fields = layout.split(' ').map((field) => ({ signed: field[0] === 'i', size: Number(field[1]) }));
  const size = (index: number): number => fields[Math.min(index, fields.length - 1)]!.size; // the last goes on for all that follow
  const result = new Uint8Array(values.reduce((sum, _, i) => sum + size(i), 0));
  let at = 0;
  for (const [i, value] of values.entries()) for (let k = 0, rest = Math.round(value); k < size(i); k++, rest = Math.floor(rest / 256)) result[at++] = rest & 255;
  return result;
}

export function utf16(text: string, end = false): Uint8Array<ArrayBuffer> {
  const result = new Uint8Array((text.length + (end ? 1 : 0)) * 2);
  for (let i = 0; i < text.length; i++) {
    const code = text.charCodeAt(i);
    result[i * 2] = code;
    result[i * 2 + 1] = code >> 8;
  }
  return result;
}
