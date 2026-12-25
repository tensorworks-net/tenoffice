// Letters and signs as boxes. A sign that grows is one of the larger glyphs a font has for it, or is put together of
// pieces. Such glyphs have no character of their own, so they are drawn as shapes, with the character under them for
// those who search and copy.
import type { GlyphPart, Stretching } from '../../fonts/math.ts';
import { rectPath, type Item, type Paint, type PathCommand, type PathData } from '../../paint/scene.ts';
import type { TextStyle } from '../../text/layout.ts';
import type { Box } from './box.ts';
import { scaledPath, type Face } from './face.ts';

// ---- letters ----

export interface Letters {
  readonly box: Box;
  readonly edges: readonly number[];       // where each character begins, and where the last one ends
}

// Characters next to each other in one font. In scripts a font may have other shapes for them.
export function letterBox(face: Face, characters: readonly string[], size: number, level: number, look: TextStyle): Letters {
  const text = characters.join(''), glyphs = characters.map((character) => face.glyph(character));
  const forms = level > 0 && face.math && glyphs.every((glyph) => glyph !== undefined) ? glyphs.map((glyph) => face.scriptGlyph(glyph!, level)) : undefined;
  const drawn = forms?.some((form, i) => form !== glyphs[i]) ? forms : undefined;
  const widths = characters.map((character, i) => (drawn ? face.advance(drawn[i]!) * size : face.width(character, size)));
  const total = widths.reduce((sum, width) => sum + width, 0), width = drawn ? total : face.width(text, size);

  const edges = [0], outlines: PathData[] = [];
  let ascent = -Infinity, descent = -Infinity, reach = 0;
  characters.forEach((character, i) => {
    const start = edges[i]!, ink = drawn ? face.ink(drawn[i]!) : face.inkOf(character);
    if (ink.ascent || ink.descent) {
      ascent = Math.max(ascent, ink.ascent * size);
      descent = Math.max(descent, ink.descent * size);
      reach = start + ink.right * size;
    }
    if (drawn) outlines.push(scaledPath(face.outline(drawn[i]!), size, size, start, 0));
    edges.push(total > 0 ? start + widths[i]! * (width / total) : 0);
  });
  if (ascent === -Infinity) ascent = descent = 0;

  const { fill, background, strike, underline } = look, items: Item[] = [];
  if (background) items.push({ type: 'path', path: rectPath({ x: 0, y: -face.line.ascent * size, width, height: (face.line.ascent + face.line.descent) * size }), fill: background });
  if (drawn) items.push({ type: 'path', path: outlines.flat(), fill });
  if (text.trim()) items.push({ type: 'text', x: 0, y: 0, text, font: face.font(size), width, ...(!drawn && { fill }) });
  const line = (y: number): void => void items.push({ type: 'path', path: rectPath({ x: 0, y, width, height: size * 0.05 }), fill });
  if (strike) line(-0.28 * size);
  if (strike === 'double') line(-0.18 * size);
  if (underline) line(0.12 * size);

  const last = drawn?.at(-1) ?? glyphs.at(-1), correction = last !== undefined && face.math ? face.math.italicCorrection(last) * size
    : Math.max(0, reach - width);
  return { box: { width, ascent, descent, items, letters: true, ...(correction && { correction }) }, edges };
}

// ---- signs that grow ----

// One glyph by its number. Its ink begins at 0 if `flush`.
function glyphBox(face: Face, glyph: number, size: number, fill: Paint, character: string, flush = false): Box {
  const ink = face.ink(glyph), left = flush ? -ink.left * size : 0, width = flush ? (ink.right - ink.left) * size : face.advance(glyph) * size;
  const correction = flush ? 0 : (face.math?.italicCorrection(glyph) ?? 0) * size;
  return {
    ...(correction && { correction }), width, ascent: ink.ascent * size, descent: ink.descent * size,
    items: [{ type: 'path', path: scaledPath(face.outline(glyph), size, size, left, 0), fill }, ...hidden(character, face, size, width)],
  };
}
// The character to be found where a shape is.
const hidden = (text: string, face: Face, size: number, width: number): Item[] => (width > 0 ? [{ type: 'text', x: 0, y: 0, text, font: face.font(size), width }] : []);

const stretchingOf = (face: Face, character: string, vertical: boolean): Stretching | undefined => {
  const glyph = face.glyph(character);
  return glyph === undefined ? undefined : face.math?.stretching(glyph, vertical);
};

const heightOf = (box: Box): number => box.ascent + box.descent;

// A bracket, a root, a sum at least so high, or as high as the font can make it.
export function growUp(face: Face, character: string, size: number, height: number, look: TextStyle): Box {
  const plain = letterBox(face, [character], size, 0, look).box;
  if (heightOf(plain) >= height || heightOf(plain) <= 0) return plain;
  const stretching = stretchingOf(face, character, true), { fill } = look;
  if (stretching) {
    const { variants, parts } = stretching, fits = variants.find((variant) => variant.size * size >= height), largest = variants.at(-1);
    if (fits) return glyphBox(face, fits.glyph, size, fill, character);
    if (parts?.length) return assembled(face, parts, size, height, fill, character, true);
    if (largest) return glyphBox(face, largest.glyph, size, fill, character);
  }
  return pulled(plain, 1, height / heightOf(plain));
}

// The sign of a sum or an integral in a line of its own.
export function largeOperator(face: Face, character: string, size: number, look: TextStyle): Box {
  const plain = letterBox(face, [character], size, 0, look).box, variants = stretchingOf(face, character, true)?.variants ?? [], least = face.constants.displayOperatorMinHeight;
  const large = variants.find((variant) => variant.size >= least) ?? variants.at(-1);
  if (large) return glyphBox(face, large.glyph, size, look.fill, character);
  const by = (LARGER * size) / heightOf(plain);
  return heightOf(plain) > 0 && by > 1 && !face.math ? pulled(plain, by, by) : plain;
}
const LARGER = 1.4;                        // how high one is in a font that has none, in ems

// A brace or an arrow just so wide.
export function growAcross(face: Face, character: string, size: number, width: number, look: TextStyle): Box {
  const plain = flushLetter(face, character, size, look), stretching = stretchingOf(face, character, false), { fill } = look;
  if (plain.width >= width || plain.width <= 0) return plain;
  const fits = stretching?.variants.find((variant) => variant.size * size >= width);
  if (stretching?.parts?.length && !fits) return assembled(face, stretching.parts, size, width, fill, character, false);
  if (fits) return glyphBox(face, fits.glyph, size, fill, character, true);
  return pulled(plain, width / plain.width, 1);
}

// An accent: the widest that is not wider than what is under it. `flat`: a lower one, for capitals.
export interface AccentBox {
  readonly box: Box;
  readonly middle: number;                 // what goes over the middle of the letter
}
export function accentBox(face: Face, character: string, size: number, width: number, flatForm: (glyph: number) => number, look: TextStyle): AccentBox {
  const glyph = face.glyph(character), { fill } = look;
  if (glyph === undefined || !face.math) {
    const box = flushLetter(face, character, size, look);
    return { box, middle: box.width / 2 };
  }
  const stretching = face.math.stretching(glyph, false), variants = stretching?.variants.filter((variant) => variant.size * size <= width && variant.glyph !== glyph) ?? [];
  // Arrows and lines go over all of it.
  if (stretching?.parts?.length && width > (stretching.variants.at(-1)?.size ?? 0) * size) {
    const box = assembled(face, stretching.parts, size, width, fill, character, false);
    return { box, middle: box.width / 2 };
  }
  const chosen = flatForm(variants.at(-1)?.glyph ?? glyph), { left, right } = face.ink(chosen), attachment = face.math.accentAttachment(chosen);
  return { box: glyphBox(face, chosen, size, fill, character, true), middle: (attachment === undefined ? (right - left) / 2 : attachment - left) * size };
}

// A sign whose ink begins at 0: those that combine with letters are drawn to the left of where they are.
function flushLetter(face: Face, character: string, size: number, look: TextStyle): Box {
  const glyph = face.glyph(character);
  if (glyph !== undefined) return glyphBox(face, glyph, size, look.fill, character, true);
  const { box } = letterBox(face, [character], size, 0, look);
  // An accent by itself has no width, but a letter with it does.
  return box.width > 0 ? box : { ...box, ...letterBox(face, ['\u00a0', character], size, 0, look).box };
}

const pulled = (box: Box, sx: number, sy: number): Box => ({
  ...box, width: box.width * sx, ascent: box.ascent * sy, descent: box.descent * sy,
  items: (box.items ?? []).map((item) => (item.type === 'path' ? { ...item, path: scaledPath(item.path, sx, sy, 0, 0) } : { type: 'group', transform: [sx, 0, 0, sy, 0, 0], items: [item] })),
});

// Pieces one after the other, some of them repeated, and laid over each other just so much that the whole has the length.
function assembled(face: Face, parts: readonly GlyphPart[], size: number, length: number, fill: Paint, character: string, vertical: boolean): Box {
  const least = face.math!.minConnectorOverlap, needed = length / size;
  const fixed = parts.filter(({ extender }) => !extender), repeated = parts.filter(({ extender }) => extender);
  const sum = (list: readonly GlyphPart[]): number => list.reduce((total, part) => total + part.size - least, 0);
  const each = sum(repeated), times = each > 0 ? Math.min(MOST_PIECES, Math.max(fixed.length ? 0 : 1, Math.ceil((needed - sum(fixed) - least) / each))) : 0;
  const pieces = parts.flatMap((part) => (part.extender ? Array.from({ length: times }, () => part) : [part]));

  const longest = pieces.reduce((total, part) => total + part.size, 0) - least * (pieces.length - 1);
  const more = pieces.length > 1 ? Math.max(0, longest - needed) / (pieces.length - 1) : 0; // to lie over each other beyond the least
  const path: PathCommand[] = [];
  let from = 0, across = 0, low = 0, high = 0;
  pieces.forEach((part, i) => {
    const ink = face.ink(part.glyph), next = pieces[i + 1];
    path.push(...scaledPath(face.outline(part.glyph), size, size, vertical ? 0 : (from - ink.left) * size, vertical ? -(from + ink.descent) * size : 0));
    across = Math.max(across, vertical ? face.advance(part.glyph) : 0);
    low = Math.max(low, ink.descent);
    high = Math.max(high, ink.ascent);
    const most = next ? Math.max(least, Math.min(part.end, next.start)) : 0;
    from += part.size - (next ? Math.min(most, least + more) : 0);
  });
  const width = (vertical ? across : from) * size;
  return {
    width, ascent: (vertical ? from : high) * size, descent: vertical ? 0 : low * size,
    items: [{ type: 'path', path, fill }, ...hidden(character, face, size, width)],
  };
}
const MOST_PIECES = 500;

// The sign of a root, with the bar over what is under it left out: for fonts without larger ones. As others, from its top down.
export function rootSign(face: Face, size: number, height: number, thickness: number, look: TextStyle): Box {
  if (stretchingOf(face, '√', true)) return growUp(face, '√', size, height, look);
  const width = Math.min(size * 0.75, size * 0.5 + height * 0.1), line = thickness * 0.9, bottom = -line;
  const points: readonly (readonly [number, number])[] = [[0, -height * 0.42], [width * 0.24, -height * 0.52], [width * 0.52, bottom - line * 1.6], [width - line * 1.2, -height],
    [width, -height], [width, -height + thickness], [width * 0.56, 0], [width * 0.46, 0], [width * 0.18, -height * 0.44], [width * 0.03, -height * 0.4]];
  return {
    width, ascent: height, descent: 0,
    items: [{ type: 'path', path: [...points.map(([x, y], i): PathCommand => [i ? 'L' : 'M', x, y]), ['Z']], fill: look.fill }, ...hidden('√', face, size, width)],
  };
}

