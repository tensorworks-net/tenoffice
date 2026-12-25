// Bytes as text, for data URIs and the formats that are one XML file.

export function toBase64(data: Uint8Array): string {
  let binary = '';
  const CHUNK = 0x8000;                    // as many arguments as every engine takes
  for (let at = 0; at < data.length; at += CHUNK) binary += String.fromCharCode(...data.subarray(at, at + CHUNK));
  return btoa(binary);
}

// White space is allowed anywhere; what is not base64 at all gives no bytes.
export function fromBase64(text: string): Uint8Array<ArrayBuffer> {
  try {
    return Uint8Array.from(atob(text), (character) => character.charCodeAt(0));
  } catch {
    return new Uint8Array();
  }
}
