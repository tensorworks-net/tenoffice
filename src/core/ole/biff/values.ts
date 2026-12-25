// Values as BIFF writes them: errors by number, and numbers packed into four bytes.

const ERRORS = {
  0x00: '#NULL!', 0x07: '#DIV/0!', 0x0f: '#VALUE!', 0x17: '#REF!', 0x1d: '#NAME?', 0x24: '#NUM!', 0x2a: '#N/A',
  0x2b: '#GETTING_DATA',
} as const;
export type BiffError = (typeof ERRORS)[keyof typeof ERRORS];
const BY_CODE: ReadonlyMap<number, { readonly error: BiffError }> = new Map(Object.entries(ERRORS).map(([code, error]) =>
  [Number(code), Object.freeze({ error })]));
const UNKNOWN = BY_CODE.get(0x2a)!;
const CODES: ReadonlyMap<string, number> = new Map(Object.entries(ERRORS).map(([code, error]) => [error, Number(code)]));

export const cellError = (code: number): { readonly error: BiffError } => BY_CODE.get(code) ?? UNKNOWN;
export const errorName = (code: number): BiffError => cellError(code).error;
export const isErrorName = (text: string): boolean => CODES.has(text);
// Errors that came later are #VALUE! to these formats.
export const errorCode = (error: string): number => CODES.get(error) ?? 0x0f;

// 30 bits of a whole number or of the upper part of a double, perhaps of a hundred times the value.
const double = new DataView(new ArrayBuffer(8));
export function fromRk(rk: number): number {
  let value: number;
  if (rk & 2) value = rk >> 2;
  else {
    double.setInt32(0, rk & ~3);
    double.setInt32(4, 0);
    value = double.getFloat64(0);
  }
  return rk & 1 ? value / 100 : value;
}

// The packed number, or undefined if it does not fit.
export function toRk(value: number): number | undefined {
  if (Object.is(value, -0)) return undefined;
  for (const [flag, number] of [[0, value], [1, value * 100]] as const) {
    if (Number.isInteger(number) && number >= -(2 ** 29) && number < 2 ** 29 && (!flag || number / 100 === value)) {
      return (number << 2) | 2 | flag;
    }
    double.setFloat64(0, number);
    if (double.getUint32(4) === 0 && !(double.getUint32(0) & 3) && (!flag || number / 100 === value)) {
      return double.getInt32(0) | flag;
    }
  }
  return undefined;
}
