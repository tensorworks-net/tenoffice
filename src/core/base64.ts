// Bytes as text, for data URIs and the formats that are one XML file.

// Newer engines do it themselves, many times as fast.
const { toBase64: quick } = Uint8Array.prototype as { readonly toBase64?: (this: Uint8Array) => string };
const { fromBase64: quickly } = Uint8Array as { readonly fromBase64?: (text: string) => Uint8Array<ArrayBuffer> };

const ALPHABET = Uint8Array.from('ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/', (c) => c.charCodeAt(0));
const ASCII = new TextDecoder(), CHUNK = 3 * 16384, PAD = 61; // '='

export function toBase64(data: Uint8Array): string {
  if (quick) return quick.call(data);
  // Encode whole triples into an ASCII buffer. Turning each byte into a function argument and
  // joining a binary string for btoa costs more than the rest of a large drawing's XML export.
  const out = new Uint8Array(Math.ceil(Math.min(CHUNK, data.length) / 3) * 4);
  let result = '';
  for (let at = 0; at < data.length;) {
    const end = Math.min(at + CHUNK, data.length);
    let i = 0;
    for (; at < end; at += 3) {
      const bits = data[at]! << 16 | (data[at + 1] ?? 0) << 8 | (data[at + 2] ?? 0);
      out[i++] = ALPHABET[bits >>> 18]!;
      out[i++] = ALPHABET[bits >>> 12 & 63]!;
      out[i++] = ALPHABET[bits >>> 6 & 63]!;
      out[i++] = ALPHABET[bits & 63]!;
    }
    if (at > end) out[i - 1] = PAD;
    if (at > end + 1) out[i - 2] = PAD;
    result += ASCII.decode(out.subarray(0, i));
  }
  return result;
}

// White space is allowed anywhere; what is not base64 at all gives no bytes.
export function fromBase64(text: string): Uint8Array<ArrayBuffer> {
  let binary: string;
  try {
    if (quickly) return quickly.call(Uint8Array, text);
    binary = atob(text);
  } catch { return new Uint8Array(); }
  const length = binary.length, data = new Uint8Array(length);
  for (let i = 0; i < length; i++) data[i] = binary.charCodeAt(i);
  return data;
}
