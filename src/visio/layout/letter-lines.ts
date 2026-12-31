// Visio paints the rules on a character row as filled rectangles. It
// positions strikethroughs per run, but shares an underline across fonts.
import { rectPath, type Font, type Item, type Paint, type Scene } from '../../core/paint/scene.ts';
import type { Fragment } from '../../core/text/layout.ts';

export interface LineMeasures {
  readonly ascent: number;
  readonly above: number;
  readonly under: number;
  readonly thickness: number;
  readonly strike: number;
  readonly strikeThickness: number;
}

interface Run {
  readonly part: Fragment;
  readonly face: LineMeasures;
  readonly base: number;
  readonly size: number;
  readonly raise: number;
}

function marked({ style, kind, hangs }: Fragment): boolean {
  return !hangs && kind === 'text' && (!!style.overline || !!style.strike || (!!style.underline && style.underline.style !== 'none'));
}

export function letterLines(parts: readonly Fragment[], x: number, y: number, faceOf: (font: Font) => LineMeasures): Scene {
  if (!parts.some(marked)) return [];
  const items: Item[] = [];
  function rule({ part }: Run, middle: number, height: number, fill: Paint): void {
    if (height > 0) items.push({ type: 'path', fill, path: rectPath({ x: x + part.x, y: y + middle - height / 2, width: part.width, height }) });
  }
  const runs = parts.map((part): Run | undefined => {
    if (!marked(part) || !part.font) return undefined;
    const { style, font, verticalType } = part, face = faceOf(font);
    const size = style.caps === 'small' ? style.size : font.size;
    // Vertical text uses the typographic baseline even where the glyphs
    // themselves are upright, or offset to centre their Windows box.
    const base = !verticalType ? part.baseline : part.baseline - (part.upright ? 0 : verticalType.baseline * font.size)
      + (face.ascent - 0.5) * size;
    return { part, face, size, base, raise: style.shift?.raise ?? 0 };
  });

  // The outside baseline wins. Ties average the measurements in proportion
  // to the length each font occupies. A shift towards a rule splits it.
  function across(over: boolean): void {
    for (let i = 0; i < runs.length;) {
      const start = i, first = runs[i++];
      if (!first) continue;
      const { style } = first.part;
      if (!(over ? style.overline : style.underline)) continue;
      let base = first.base, width = 0, offset = 0, weight = 0;
      for (let j = start; j < runs.length; j++) {
        const run = runs[j];
        if (!run) break;
        if (j !== start) {
          const next = run.part.style;
          // On a row with both rules, only the underline is shared.
          if (over ? !next.overline || style.underline || next.underline : style.underline?.style !== next.underline?.style) break;
          if (run.raise !== first.raise && (over ? Math.max(first.raise, run.raise) > 0 : Math.min(first.raise, run.raise) < 0)) break;
        }
        i = j + 1;
        if (Math.abs(run.base - base) > 1e-6) {
          if (over ? run.base > base : run.base < base) continue;
          base = run.base;
          width = offset = weight = 0;
        }
        const { face, size, part } = run;
        width += part.width;
        offset += (over ? face.thickness - face.above : face.under) * size * part.width;
        weight += face.thickness * size * part.width;
      }
      const middle = base + offset / width, thickness = weight / width;
      for (let j = start; j < i; j++) {
        const run = runs[j]!, { fill, underline } = run.part.style, paint = over ? fill : underline?.paint ?? fill;
        if (!over && underline?.style === 'double') {
          rule(run, middle - 0.75 * thickness, thickness / 2, paint);
          rule(run, middle + 1.25 * thickness, thickness / 2, paint);
        } else rule(run, middle, thickness, paint);
      }
    }
  }
  across(false);
  across(true);
  for (const run of runs) {
    if (!run?.part.style.strike) continue;
    const { base, size, face, part } = run, thickness = face.strikeThickness * size;
    const middle = (part.verticalType && part.upright ? part.baseline : base - face.strike * size) + thickness / 2;
    if (part.style.strike === 'double') {
      rule(run, middle - thickness, thickness, part.style.fill);
      rule(run, middle + thickness, thickness, part.style.fill);
    } else rule(run, middle, thickness, part.style.fill);
  }
  return items;
}
