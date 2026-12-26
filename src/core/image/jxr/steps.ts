// What coefficients are multiplied with: files have a number from 0 to 255 for it, which grows like a logarithm (ITU-T T.832, 9.8.4).
export function stepOf(quality: number, isScaled: boolean, isDoubled: boolean): number {
  if (quality === 0) return 1;
  const shift = isScaled ? (isDoubled ? 1 : 0) : -2;
  if (isScaled) return quality < 16 ? quality << shift : (16 + (quality % 16)) << ((quality >> 4) - 1 + shift);
  if (quality < 32) return (quality + 3) >> 2;
  if (quality < 48) return ((17 + (quality % 16)) >> 1) << ((quality >> 4) + shift);
  return (16 + (quality % 16)) << ((quality >> 4) - 1 + shift);
}
