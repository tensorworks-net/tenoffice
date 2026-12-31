// "Precision as displayed": a workbook can ask to compute with numbers as they are shown, not as they are.

// How many decimals a number format shows; undefined for General, dates, fractions and exponents.
function decimalsOf(format: string | undefined): number | undefined {
  const section = format?.split(';')[0]!.replace(/"[^"]*"|\\.|\[[^\]]{0,255}\]|_.|\*./g, '');
  if (!section || !/[0#?]/.test(section) || /[ymdhse/]|general/i.test(section)) return undefined;
  const digits = section.match(/\.([0#?]*)/)?.[1]?.length ?? 0;
  const thousands = section.match(/[0#?](,+)(?![0#?,.])|[0#?](,+)\./)?.[0].match(/,/g)?.length ?? 0;
  return digits + 2 * (section.match(/%/g)?.length ?? 0) - 3 * thousands;
}

export function roundAsShown(value: number, format: string | undefined): number {
  const decimals = decimalsOf(format);
  return decimals === undefined ? value : roundTo(value, decimals);
}

// Half away from zero, as the decimal digits of the number say: 1.005 is 1.01 though its binary value is a little less.
export function roundTo(value: number, digits: number): number {
  return scaled(value, digits, (x) => Math.floor(x + 0.5));
}

// Applies a rounding of whole numbers to a decimal place, without what binary fractions add to the 15th digit.
export function scaled(value: number, digits: number, round: (magnitude: number) => number): number {
  if (value === 0 || !Number.isFinite(value)) return value;
  if (digits > 300) return value;
  const magnitude = shiftDecimal(Number(Math.abs(value).toPrecision(15)), digits);
  if (!Number.isFinite(magnitude)) return value;
  const rounded = shiftDecimal(round(Number(magnitude.toPrecision(15))), -digits);
  return value < 0 ? 0 - rounded : rounded;
}

// Moves the decimal point.
export function shiftDecimal(value: number, places: number): number {
  const [digits, exponent = '0'] = String(value).split('e') as [string, string?];
  return Number(`${digits}e${Number(exponent) + places}`);
}
