// How the numbers of a plane of a JPEG XR picture are arranged. A macroblock is 16 by 16 pixels, and for each component up to 16 blocks of
// 4 by 4 numbers. The first numbers of the blocks make a block once more, of which the first is the average (DC), the others the lows
// (LP); what is left of the blocks are the highs (HP).
export const GRAY = 0, COLOR_420 = 1, COLOR_422 = 2, COLOR_444 = 3, YUVK = 4, SEPARATE = 6;

export interface Format {
  readonly kind: number;                   // one of these
  readonly components: number;
}

export const isColor = ({ kind }: Format): boolean => kind === COLOR_420 || kind === COLOR_422 || kind === COLOR_444;

// Blocks beside each other and on top of each other in a macroblock.
export const across = ({ kind }: Format, component: number): number => (component && (kind === COLOR_420 || kind === COLOR_422) ? 2 : 4);
export const down = ({ kind }: Format, component: number): number => (component && kind === COLOR_420 ? 2 : 4);

// The numbers of one macroblock, 16 lows (of which the first is the average) and 256 highs for each component: number i of block b
// is at 16 b + i, and what would be the first of a block stays 0.
export interface Macroblock {
  readonly lows: Int32Array;
  readonly highs: Int32Array;
}
export const newMacroblock = ({ components }: Format): Macroblock => ({ lows: new Int32Array(16 * components), highs: new Int32Array(256 * components) });
