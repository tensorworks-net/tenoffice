// The checksums of zip and PNG (CRC-32) and of zlib (Adler-32). Each takes what it gave for the data before, if any.

let tables: Int32Array[] | undefined; // the CRC of each byte with 0–3 zeros behind it, to take four bytes at a time

function makeTables(): Int32Array[] {
  const first = Int32Array.from({ length: 256 }, (_, byte) => {
    let crc = byte;
    for (let bit = 0; bit < 8; bit++) crc = crc & 1 ? (crc >>> 1) ^ 0xedb88320 : crc >>> 1;
    return crc;
  });
  const longer = (table: Int32Array): Int32Array => table.map((crc) => (crc >>> 8) ^ first[crc & 255]!);
  const second = longer(first), third = longer(second);
  return [first, second, third, longer(third)];
}

export function crc32(data: Uint8Array, previous = 0): number {
  const [t0, t1, t2, t3] = (tables ??= makeTables()) as [Int32Array, Int32Array, Int32Array, Int32Array];
  let crc = ~previous, at = 0;
  for (const end = data.length - 3; at < end; at += 4) {
    crc ^= data[at]! | (data[at + 1]! << 8) | (data[at + 2]! << 16) | (data[at + 3]! << 24);
    crc = t3[crc & 255]! ^ t2[(crc >>> 8) & 255]! ^ t1[(crc >>> 16) & 255]! ^ t0[crc >>> 24]!;
  }
  for (; at < data.length; at++) crc = (crc >>> 8) ^ t0[(crc ^ data[at]!) & 255]!;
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
