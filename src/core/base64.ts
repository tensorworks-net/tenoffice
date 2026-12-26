// Bytes as text, for data URIs and the formats that are one XML file.

// Newer engines do it themselves, many times as fast.
const { toBase64: quick } = Uint8Array.prototype as { readonly toBase64?: (this: Uint8Array) => string };
const { fromBase64: quickly } = Uint8Array as { readonly fromBase64?: (text: string) => Uint8Array<ArrayBuffer> };

export function toBase64(data: Uint8Array): string {
  if (quick) return quick.call(data);
  let binary = '';
  const CHUNK = 0x8000;                    // as many arguments as every engine takes
  for (let at = 0; at < data.length; at += CHUNK) binary += String.fromCharCode(...data.subarray(at, at + CHUNK));
  return btoa(binary);
}

// White space is allowed anywhere; what is not base64 at all gives no bytes.
export function fromBase64(text: string): Uint8Array<ArrayBuffer> {
  let binary: string;
  try {
    if (quickly) return quickly.call(Uint8Array, text);
    binary = atob(text);
  } catch { return new Uint8Array(); }
  const data = new Uint8Array(binary.length);
  for (let i = 0; i < data.length; i++) data[i] = binary.charCodeAt(i);
  return data;
}
