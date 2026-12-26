// Borders of pages that are made of little pictures, as Word has 164 of (ST_Border, §17.18.2). A file only names them, so
// these are motifs of our own that go by the names: the page looks as it is meant to, not to the line as in Word.
import type { Rgba } from '../../color.ts';
import { entryOf } from '../../entries.ts';
import type { Item, Rect } from '../../paint/scene.ts';
import { BANDS } from './bands.ts';
import { PICTURES } from './pictures.ts';
import { moved, toItem, type Mark } from './shapes.ts';

export interface ArtSide {
  readonly style: string;
  readonly size: number;                   // of a tile, in points
  readonly color: Rgba;                    // for those that have no colors of their own
}
export type ArtSides = { readonly [Side in 'top' | 'right' | 'bottom' | 'left']?: ArtSide | undefined };

const TILE = 20, motifs = new Map<string, readonly Mark[]>();
const motifOf = (style: string): readonly Mark[] => {
  let motif = motifs.get(style);
  if (!motif) motifs.set(style, (motif = (entryOf(PICTURES, style) ?? entryOf(BANDS, style))?.() ?? []));
  return motif;
};
// Those with a ground of their own leave no gaps between them.
const joins = (style: string): boolean => isBand(style) || motifOf(style)[0]?.path.slice(0, 3).flat().join() === 'M,0,0,L,20,0,L,20,20';
const isBand = (style: string): boolean => Object.hasOwn(BANDS, style);

export const isBorderArt = (style: string): boolean => Object.hasOwn(PICTURES, style) || isBand(style);
export const borderArtNames = (): string[] => [...Object.keys(PICTURES), ...Object.keys(BANDS)].sort();
// Whether it is drawn in the color of the border: the others have their own.
export const takesColor = (style: string): boolean => motifOf(style).some(({ tint }) => !tint);

// `rect` is where the border reaches to on the outside. A side without a neighbor goes on to the corner.
export function paintBorderArt(sides: ArtSides, rect: Rect): Item[] {
  const items: Item[] = [], { x, y, width, height } = rect, right = x + width, bottom = y + height;
  const shown = (side: ArtSide | undefined): ArtSide | undefined => (side && side.size > 0 && isBorderArt(side.style) ? side : undefined);
  const top = shown(sides.top), below = shown(sides.bottom), left = shown(sides.left), beside = shown(sides.right);
  const along = (side: ArtSide | undefined, across: boolean, before: ArtSide | undefined, after: ArtSide | undefined, place: (along: number, inward: number) => readonly [number, number]): void => {
    const length = (across ? width : height) - (before?.size ?? 0) - (after?.size ?? 0);
    if (side && length > 0) items.push(...row(side, length, before?.size ?? 0, place, across));
  };
  along(top, true, left, beside, (at, inward) => [x + at, y + inward]);
  along(beside, false, top, below, (at, inward) => [right - inward, y + at]);
  along(below, true, beside, left, (at, inward) => [right - at, bottom - inward]);
  along(left, false, below, top, (at, inward) => [x + inward, bottom - at]);
  items.push(...corner(top, left, [x, y], [1, 1]), ...corner(top, beside, [right, y], [-1, 1]), ...corner(below, beside, [right, bottom], [-1, -1]), ...corner(below, left, [x, bottom], [1, -1]));
  return items;
}

// As many tiles as fit: pictures with what is left over between them, the others stretched so that they join.
function row({ style, size, color }: ArtSide, length: number, start: number, place: (along: number, inward: number) => readonly [number, number], across: boolean): Item[] {
  const band = isBand(style), joined = joins(style), count = Math.min(MOST, Math.max(1, joined ? Math.round(length / size) : Math.floor(length / size + 1e-6)));
  const step = length / count, scale = size / TILE, wide = joined ? step / TILE : scale, [sx, sy] = across ? [wide, scale] : [scale, wide];
  // One outline for all copies of a mark: they never lie on one another.
  return motifOf(style).map((mark) => toItem({
    tint: mark.tint, ...(mark.width !== undefined && { width: mark.width * scale }),
    path: Array.from({ length: count }, (_, i) => {
      if (band) return moved(mark, (px, py) => place(start + i * step + px * wide, py * scale)).path;
      const [cx, cy] = place(start + (i + 0.5) * step, size / 2);
      return moved(mark, (px, py) => [cx + (px - TILE / 2) * sx, cy + (py - TILE / 2) * sy]).path;
    }).flat(),
  }, color));
}
const MOST = 1000;                         // tiles along a side: a point wide on the longest paper

// Pictures stand in a corner as anywhere. Of what goes along the sides both come as far as the diagonal.
function corner(level: ArtSide | undefined, upright: ArtSide | undefined, [x, y]: readonly [number, number], [dx, dy]: readonly [1 | -1, 1 | -1]): Item[] {
  if (!level || !upright) return [];
  const { size: high } = level, { size: wide } = upright, middle: readonly [number, number] = [x + (dx * wide) / 2, y + (dy * high) / 2];
  const at = (px: number, py: number): readonly [number, number] => [x + (dx * px * wide) / TILE, y + (dy * py * high) / TILE];
  if (!isBand(level.style) || !isBand(upright.style)) {
    const { style, color } = isBand(level.style) ? upright : level, scale = Math.min(wide, high) / TILE;
    return tile(style, color, scale, (px, py) => [middle[0] + (px - TILE / 2) * scale, middle[1] + (py - TILE / 2) * scale]);
  }
  const half = ({ style, color }: ArtSide, place: (px: number, py: number) => readonly [number, number], corners: readonly (readonly [number, number])[]): Item =>
    ({ type: 'group', items: tile(style, color, Math.min(wide, high) / TILE, place), clip: [...corners.map((one, i) => [i ? 'L' : 'M', ...at(...one)] as const), ['Z']] });
  // The first goes a little farther, so that nothing shines through where they meet.
  return [half(level, at, [[0, 0], [TILE, 0], [TILE, TILE], [TILE - 1, TILE], [0, 1]]), half(upright, (px, py) => at(py, px), [[0, 0], [0, TILE], [TILE, TILE]])];
}

const tile = (style: string, color: Rgba, scale: number, place: (px: number, py: number) => readonly [number, number]): Item[] =>
  motifOf(style).map((mark) => toItem({ ...moved(mark, place), ...(mark.width !== undefined && { width: mark.width * scale }) }, color));
