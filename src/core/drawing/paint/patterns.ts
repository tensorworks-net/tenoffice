// The 54 preset patterns: eight rows of eight pixels, the leftmost in the highest bit, as Windows has always drawn them.
import type { Rgba } from '../../color.ts';
import { entryOf } from '../../entries.ts';
import { rectPath, solid, type PathCommand, type PatternPaint } from '../../paint/scene.ts';

export const PATTERNS: Readonly<Record<string, string>> = {
  pct5: '8000000008000000', pct10: '8000080080000800', pct20: '8800220088002200', pct25: '8822882288228822', pct30: 'aa44aa11aa44aa11',
  pct40: 'aa55aa51aa55aa15', pct50: 'aa55aa55aa55aa55', pct60: 'ee55bb55ee55bb55', pct70: '77dd77dd77dd77dd', pct75: '77ffddff77ffddff',
  pct80: 'effffeffeffffeff', pct90: 'fffffff7ffffff7f',
  ltHorz: 'ff000000ff000000', ltVert: '8888888888888888', dkHorz: 'ffff0000ffff0000', dkVert: 'cccccccccccccccc',
  narHorz: 'ff00ff00ff00ff00', narVert: '5555555555555555', dashHorz: 'f00000000f000000', dashVert: '8080808008080808',
  dnDiag: '8040201008040201', upDiag: '0102040810204080', diagCross: '8142241818244281',
  ltDnDiag: '8844221188442211', ltUpDiag: '1122448811224488', dkDnDiag: 'cc663399cc663399', dkUpDiag: '3366cc993366cc99',
  wdDnDiag: 'c1e070381c0e0783', wdUpDiag: '83070e1c3870e0c1', dashDnDiag: '0000884422110000', dashUpDiag: '0000112244880000',
  smCheck: '9966669999666699', lgCheck: 'f0f0f0f00f0f0f0f', smGrid: 'ff888888ff888888', lgGrid: 'ff80808080808080', dotGrid: 'aa00800080008000',
  smConfetti: '8008400210012004', lgConfetti: 'b130031bd8c00c8d', horzBrick: 'ff808080ff080808', diagBrick: '0102040818244281',
  solidDmnd: '10387cfe7c381000', openDmnd: '8244281028448201', dotDmnd: '8000220008002200',
  plaid: 'aa55aa55f0f0f0f0', sphere: '77898f8f7798f8f8', weave: '8854224588142251', divot: '0010081000800180', shingle: '038448300c020101',
  wave: '001825c0001825c0', trellis: 'ff66ff99ff66ff99', zigZag: '8142241881422418',
  // Not in Office's menus. The cross comes after the one of the same look, which is what a bitmap is taken for
  horz: 'ff00000000000000', vert: '8080808080808080', cross: 'ff80808080808080',
};

const PIXEL = 0.75;
export const PATTERN_SIZE = 8 * PIXEL;

export function patternPaint(preset: string, foreground: Rgba, background: Rgba): PatternPaint {
  return patternOf(entryOf(PATTERNS, preset) ?? PATTERNS['pct50']!, foreground, background);
}

// Eight rows of eight bits, a byte of hex per row. Printed cells use printer dots.
export function patternOf(bits: string, foreground: Rgba, background: Rgba, dot?: number): PatternPaint {
  const rows = bits.match(/../g)!.map((row) => parseInt(row, 16));
  const pixel = dot ?? PIXEL, size = 8 * pixel;
  const path: PathCommand[] = [];
  for (const [y, row] of rows.entries()) {
    for (let x = 0; x < 8; x++) {
      const start = x;
      while (x < 8 && row & (128 >> x)) x++;
      if (x > start) path.push(...rectPath({ x: start * pixel, y: y * pixel, width: (x - start) * pixel, height: pixel }));
    }
  }
  return {
    type: 'pattern', width: size, height: size,
    ...(dot && { bitmap: bitmapOf(rows, foreground, background) }),
    tile: [
      { type: 'path', path: rectPath({ x: 0, y: 0, width: size, height: size }), fill: solid(background) },
      { type: 'path', path, fill: solid(foreground) },
    ],
  };
}

// A fine checkerboard of vector fills can turn solid in a PDF viewer.
function bitmapOf(rows: readonly number[], foreground: Rgba, background: Rgba) {
  const data = new Uint8Array(8 * 8 * 4);
  for (const [y, row] of rows.entries()) for (let x = 0; x < 8; x++) {
    const [r, g, b, a] = row & (128 >> x) ? foreground : background;
    data.set([r, g, b, Math.round(a * 255)], (y * 8 + x) * 4);
  }
  return { width: 8, height: 8, data };
}
