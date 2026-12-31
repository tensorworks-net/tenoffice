// A ruler is drawn in screen pixels. Pan the zero and subdivide its units
// only as far as there is room, even when the page is miles across.
export interface Tick { readonly at: number; readonly label?: string }

export function ticks(length: number, zero: number, pixels: number): Tick[] {
  if (!(pixels > 0) || !Number.isFinite(length + zero + pixels)) return [];
  const least = 48 / pixels, ten = 10 ** Math.floor(Math.log10(least));
  const major = ten * (least <= ten ? 1 : least <= 2 * ten ? 2 : least <= 5 * ten ? 5 : 10);
  const parts = pixels * major >= 80 ? 10 : 5, spacing = major * pixels / parts;
  if (!Number.isFinite(spacing) || spacing < 1) return [];
  const first = Math.ceil(-zero / spacing), count = Math.ceil(length / spacing), result: Tick[] = [];
  // Iterate by the visible count rather than incrementing a possibly
  // oversized index at an imported origin far beyond the paper.
  for (let offset = 0; offset <= count; offset++) {
    const i = first + offset, at = Math.round(zero + i * spacing) + 0.5;
    if (at > length) break;
    const label = i % parts === 0 ? String(Number((i / parts * major).toPrecision(8))) : undefined;
    result.push({ at, ...(label !== undefined && { label }) });
  }
  return result;
}
