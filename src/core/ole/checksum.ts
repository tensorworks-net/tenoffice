// The checksum of MS-OSHARED 2.4.3. What Excel 2007 and later add to the records of xls is good only as long as the one over
// those records is right: a program that changes them and does not know of the additions leaves the old ones behind.
const POLYNOMIAL = 0xaf;
const TABLE = Int32Array.from({ length: 256 }, (_, index) => {
  let value = index << 24;
  for (let bit = 0; bit < 8; bit++) value = value < 0 ? (value << 1) ^ POLYNOMIAL : value << 1;
  return value & 0xffff;
});

export function checksum(data: Uint8Array, start = 0): number {
  let value = start;
  for (const byte of data) value = (value << 8) ^ TABLE[((value >>> 24) ^ byte) & 255]!;
  return value >>> 0;
}
