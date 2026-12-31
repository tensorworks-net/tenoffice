// An outer sheet includes both printer margins. The next one adds only
// its printable width or height. Two landscape Letter sheets with quarter-
// inch margins therefore span 1548 points, as in PanAndZoom.vsdx.
import { INCH, type PageSize } from '../resolve/pages.ts';
import type { SheetView } from '../resolve/sheets.ts';

export type Tile = readonly [width: number, height: number];
interface Axis { readonly step: number; readonly spare: number }
interface Paper { readonly across: Axis; readonly down: Axis }
const MM = INCH / 25.4, ALMOST = 2;
const LETTER: Tile = [612, 792], A4: Tile = [210 * MM, 297 * MM], TABLOID: Tile = [792, 1224];
const LEGAL: Tile = [612, 1008], A3: Tile = [297 * MM, 420 * MM];
// PaperKind is a Windows DMPAPER number, independent of PrintPageOrientation.
const KINDS = new Map<number, Tile>([
  [1, LETTER], [2, LETTER], [3, TABLOID], [4, TABLOID], [5, LEGAL], [6, [396, 612]], [7, [522, 756]],
  [8, A3], [9, A4], [10, A4], [11, [148 * MM, 210 * MM]], [13, [182 * MM, 257 * MM]], [66, [420 * MM, 594 * MM]],
]);

function axis(length: number, paper: number, margins: number): Axis | undefined {
  const step = paper - margins;
  if (!(step >= 1) || !Number.isFinite(step)) return undefined;
  const spare = Math.max(0, Math.round((length - paper) / step));
  return Math.abs(length - paper - spare * step) < ALMOST ? { step, spare } : undefined;
}

export function paperOf(sheet: SheetView, { width, height }: PageSize, tile?: Tile): Paper {
  const custom = (length: number, step: number): Axis => ({ step, spare: Math.max(0, Math.floor((length + 1e-7) / step) - 1) });
  if (tile) return { across: custom(width, tile[0]), down: custom(height, tile[1]) };
  const orientation = sheet.number('PrintPageOrientation'), kind = KINDS.get(sheet.number('PaperKind'));
  const landscape = orientation === 2 || (orientation !== 1 && width > height);
  const margin = (side: string): number => Math.max(0, sheet.number(`Page${side}Margin`)) * INCH;
  const x = margin('Left') + margin('Right'), y = margin('Top') + margin('Bottom');
  // Saved size wins over a printer setting left behind by a different machine.
  // A file without print settings can still be a whole number of common sheets.
  for (const [short, long] of kind ? [kind] : [LETTER, A4, LEGAL, TABLOID, A3]) {
    for (const lying of [landscape, !landscape]) {
      const wide = lying ? long : short, high = lying ? short : long;
      const across = axis(width, wide, x) ?? axis(width, wide, 0), down = axis(height, high, y) ?? axis(height, high, 0);
      if (across && down) return { across, down };
    }
  }
  return { across: { step: width, spare: 0 }, down: { step: height, spare: 0 } };
}

// Keep at least one of the existing sheets. An edge lying on a tile boundary
// (including a zero-width or zero-height shape) belongs to the occupied side.
export function edges({ step, spare }: Axis, before: number, after: number, shrink: boolean): readonly [number, number] {
  const change = (beyond: number): number => Math.ceil((beyond - ALMOST / 4) / step);
  const available = shrink ? spare : 0;
  const first = Math.max(-available, change(before)), last = Math.max(-available - Math.min(first, 0), change(after));
  return [first * step || 0, last * step || 0];
}
