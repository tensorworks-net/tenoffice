// The checksums of zip and PNG (CRC-32) and of zlib (Adler-32). Each takes what it gave for the data before, if any.

let table: Int32Array | undefined; // the CRC of each byte with 0–7 zeros behind it, one after the other, to take eight bytes at a time

function makeTable(): Int32Array {
  const all = new Int32Array(8 * 256);
  for (let byte = 0; byte < 256; byte++) {
    let crc = byte;
    for (let bit = 0; bit < 8; bit++) crc = crc & 1 ? (crc >>> 1) ^ 0xedb88320 : crc >>> 1;
    all[byte] = crc;
  }
  for (let i = 256; i < all.length; i++) all[i] = (all[i - 256]! >>> 8) ^ all[all[i - 256]! & 255]!;
  return all;
}

export function crc32(data: Uint8Array, previous = 0): number {
  const t = (table ??= makeTable());
  let crc = ~previous, at = 0;
  for (const end = data.length - 7; at < end; at += 8) {
    crc ^= data[at]! | (data[at + 1]! << 8) | (data[at + 2]! << 16) | (data[at + 3]! << 24);
    crc = t[1792 + (crc & 255)]! ^ t[1536 + ((crc >>> 8) & 255)]! ^ t[1280 + ((crc >>> 16) & 255)]! ^ t[1024 + (crc >>> 24)]!
      ^ t[768 + data[at + 4]!]! ^ t[512 + data[at + 5]!]! ^ t[256 + data[at + 6]!]! ^ t[data[at + 7]!]!;
  }
  for (; at < data.length; at++) crc = (crc >>> 8) ^ t[(crc ^ data[at]!) & 255]!;
  return ~crc >>> 0;
}

export function adler32(data: Uint8Array, previous = 1): number {
  let a = previous & 0xffff, b = previous >>> 16;
  for (let at = 0; at < data.length; ) {
    for (const end = Math.min(at + 3800, data.length); at < end; at++) b += a += data[at]!; // no overflow before that
    a %= 65521;
    b %= 65521;
  }
  return ((b << 16) | a) >>> 0;
}
