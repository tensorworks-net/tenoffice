// What tells a PNG file, for those who only want to know that it is one.
export const SIGNATURE = Uint8Array.of(0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a);

export const isPng = (data: Uint8Array): boolean => SIGNATURE.every((byte, i) => data[i] === byte);
