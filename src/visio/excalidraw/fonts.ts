// The fonts of Excalidraw, which it has numbers for. Here they go by their names, and where there is no such font, another one
// stands in for it as for any (core/fonts/substitutes.ts).

interface Font {
  readonly name: string;
  readonly line: number;                   // how high a line is, by the size of the letters
  readonly wide: number;                   // how wide its letters are by their size, on the whole
}
const FONTS: Readonly<Record<number, Font>> = {
  1: { name: 'Virgil', line: 1.25, wide: 1.02 }, 2: { name: 'Helvetica', line: 1.15, wide: 1 }, 3: { name: 'Cascadia', line: 1.2, wide: 0 }, 5: { name: 'Excalifont', line: 1.25, wide: 1.04 },
  6: { name: 'Nunito', line: 1.35, wide: 1.02 }, 7: { name: 'Lilita One', line: 1.15, wide: 0.98 }, 8: { name: 'Comic Shanns', line: 1.25, wide: 0 }, 9: { name: 'Liberation Sans', line: 1.15, wide: 1 }, 10: { name: 'Assistant', line: 1.25, wide: 0.92 },
};
export const USUAL_FONT = 5;

// What says a font in a drawing is its number, or the name of one that comes from elsewhere, 'google:Roboto'.
export type FontId = number | string;

export const fontName = (font: FontId): string => (typeof font === 'number' ? FONTS[font]?.name : font.slice(font.indexOf(':') + 1).trim().slice(0, 200)) || FONTS[USUAL_FONT]!.name;
export const isKnownFont = (font: unknown): font is number => typeof font === 'number' && Object.hasOwn(FONTS, font);
export const lineOf = (font: FontId): number => (typeof font === 'number' ? FONTS[font]?.line : undefined) ?? 1.25;

// Other fonts by what they look like: it is better to have one that is something like it than one of these for all.
const LIKE: readonly (readonly [RegExp, number])[] = [
  [/mono|cascadia|consol|courier|code|menlo|typewriter/i, 3], [/comic shanns/i, 8], [/comic|hand|script|virgil|excalifont|segoe print|ink free|chalk|marker|caveat|patrick/i, 5], [/impact|black|lilita|heavy|display|poster/i, 7], [/nunito|rounded/i, 6],
];
export function fontId(name: string): number {
  const known = Object.entries(FONTS).find(([, font]) => font.name.toLowerCase() === name.trim().toLowerCase());
  return known ? Number(known[0]) : LIKE.find(([like]) => like.test(name))?.[1] ?? 2;
}

const MONO = 0.6;
// About how wide a line is, by letters as most fonts have them. Nobody has the fonts when a drawing is written, and all that goes by
// this is where long texts in shapes are broken, which Excalidraw does again as soon as somebody writes there.
export function aboutWide(text: string, size: number, font: FontId): number {
  const { wide } = FONTS[typeof font === 'number' ? font : 2] ?? FONTS[2]!;
  let sum = 0;
  for (const letter of text) sum += wide === 0 ? (letter > '\u2e7f' ? 1 : MONO) : widthOf(letter) * wide;
  return sum * size;
}
function widthOf(letter: string): number {
  if (letter > '\u2e7f') return 1;         // of East Asia, and pictures
  if (/[ilj.,:;'|!Itfr()[\]{}` ]/.test(letter)) return /[ilj'|]/.test(letter) ? 0.23 : 0.31;
  if (/[mwMW@%]/.test(letter)) return 0.86;
  return /[A-Z&]/.test(letter) ? 0.68 : /\p{M}/u.test(letter) ? 0 : 0.54;
}

// A text in lines no wider than this: broken after spaces, and in words only where one is too long by itself.
export function brokenAt(text: string, room: number, size: number, font: FontId): string {
  const lines: string[] = [], isTooWide = (line: string): boolean => aboutWide(line.trimEnd(), size, font) > room;
  for (const line of text.split('\n')) {
    if (!isTooWide(line)) { lines.push(line); continue; }
    let now = '';
    for (const word of line.match(/\s+|[^\s-]+-?|-/g) ?? []) {
      if (!isTooWide(now + word)) { now += word; continue; }
      if (now.trim()) lines.push(now.trimEnd());
      now = '';
      if (!word.trim()) continue;
      if (!isTooWide(word)) { now = word; continue; }
      for (const letter of word) { if (now && isTooWide(now + letter)) { lines.push(now); now = ''; } now += letter; }
    }
    lines.push(now.trimEnd());
  }
  return lines.join('\n');
}
