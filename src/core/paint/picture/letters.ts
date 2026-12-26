// Text in a picture that others open, who may not have its fonts: either these come along, as much of them as is needed, or the
// letters are shapes.
import { toBase64 } from '../../base64.ts';
import { boldness, textOutline } from '../../drawing/paint/glyphs.ts';
import { cssName, type FontNames } from '../../fonts/css.ts';
import { provide } from '../../fonts/extras.ts';
import type { FontFace, Fonts, GlyphRun } from '../../fonts/fonts.ts';
import { OUTLINES } from '../../fonts/outlines.ts';
import { subsetFont } from '../../fonts/subset-font.ts';
import { webSubset } from '../../fonts/web-subset.ts';
import { crc32 } from '../../package/checksum.ts';
import type { NewCanvas } from '../canvas/layer.ts';
import type { Font, TextItem } from '../scene.ts';
import { type Pictured, replaced } from './replaced.ts';

export interface Lettered extends Pictured {
  readonly names?: FontNames;              // the fonts, by the names that `style` gives them
  readonly style?: string;
  readonly missing: ReadonlySet<string>;   // families that could not come along
}

export interface Given extends Pictured {
  readonly fonts?: Fonts;
  readonly createCanvas?: NewCanvas;       // for emoji, which are pictures: without one they stay letters
}

const isSeen = ({ fill, stroke, text }: TextItem): boolean => (fill ?? stroke) !== undefined && text.trim() !== '';
const runsOf = (fonts: Fonts, text: string, { font, rtl, language, features }: TextItem): readonly GlyphRun[] => fonts.shape?.(text, font, { rtl, language, features }) ?? [];
// Glyphs that are nothing but a picture in color, as those of emoji. A page being loaded has none of its glyphs yet.
const isPictured = ({ face, glyphs }: GlyphRun): boolean => glyphs.some(({ glyph, code }) => code > 0xa8 && glyph > 0 && /\p{Extended_Pictographic}/u.test(String.fromCodePoint(code)) && !face.outline(glyph).length); // the last takes longest

// ---- letters as shapes ----

export function asShapes(given: Given): Lettered {
  provide({ outlines: OUTLINES });
  const { fonts } = given, missing = new Set<string>();
  const drawn = replaced(given, (item, picture) => {
    if (!isSeen(item)) return [];
    const runs = fonts ? runsOf(fonts, item.text, item) : [], { fill, font: { size, family } } = item;
    if (runs.some(isPictured) && picture) return [picture()];
    const path = runs.length ? textOutline(item, fonts!) : undefined;
    if (!path) { missing.add(family); return [item]; }
    const stroke = item.stroke ?? (fill && runs.some(({ bolder }) => bolder) ? { paint: fill, width: size * boldness(size) } : undefined);
    return path.length ? [{ type: 'path', path, fill, stroke }] : [];
  });
  return { ...drawn, missing };
}

// ---- fonts that come along ----

interface Used {
  readonly characters: Map<number, number>;
  readonly glyphs: Set<number>;
  substitutes: boolean;
  moves: boolean;
  weight: 'normal' | 'bold';               // as which it is there, so that nobody makes it bolder than it is, or leaves it as it is where it has to be
  style: 'normal' | 'italic';
}

export function withFonts(given: Given): Lettered {
  provide({ outlines: OUTLINES, subset: subsetFont });
  const { fonts } = given, used = new Map<FontFace, Used>(), facesOf = new Map<string, readonly FontFace[]>(), missing = new Set<string>();
  const drawn = replaced(given, (item, picture) => {
    if (!isSeen(item)) return [];
    const { text, font, features = [] } = item, written = fonts?.written?.(text, font) ?? text, runs = fonts ? runsOf(fonts, written, item) : [];
    if (runs.some(isPictured) && picture) return [picture()];
    const own = runs.filter((run) => run.face.measures.embeddable && !isPictured(run));
    if (!own.length || own.length < runs.length) missing.add(font.family);
    const starts = runs.map(({ glyphs }) => Math.min(...glyphs.map(({ cluster }) => cluster)));
    for (const run of own) {
      const start = starts[runs.indexOf(run)]!, end = Math.min(written.length, ...starts.filter((other) => other > start));
      // Small capitals are made of large ones where a font has none.
      const letters = written.slice(start, end), more = features.includes('smcp') ? letters.toUpperCase() : '';
      note(run, letters + more, font, used);
    }
    const key = keyOf(text, font);
    facesOf.set(key, [...new Set([...facesOf.get(key) ?? [], ...own.map(({ face }) => face)])]);
    return [item];
  });

  const names = new Map<FontFace, string>(), rules: string[] = [];
  for (const [face, { weight, style, ...needed }] of used) {
    const data = webSubset(face, needed), name = `F${crc32(data).toString(36)}`; // several pictures in one page have their fonts in common
    names.set(face, name);
    rules.push(`@font-face { font-family: ${name}; font-weight: ${weight}; font-style: ${style}; src: url(data:font/woff;base64,${toBase64(data)}) format('woff'); }`);
  }
  const usual = (text: string, font: Font): readonly string[] => fonts?.families?.(text, font) ?? [fonts?.resolve(font.family) ?? font.family];
  return {
    ...drawn, missing, style: rules.join('\n'),
    names: {
      resolve: (family) => fonts?.resolve(family) ?? family,
      written: (text, font) => fonts?.written?.(text, font) ?? text,
      families: (text, font) => [...(facesOf.get(keyOf(text, font)) ?? []).map((face) => names.get(face)!), ...usual(text, font)],
    },
  };
}
const keyOf = (text: string, { family, bold, italic }: Font): string => `${cssName(family)} ${bold ? 'b' : ''}${italic ? 'i' : ''} ${text}`;

function note({ face, glyphs, bolder, slanted }: GlyphRun, letters: string, { bold, italic }: Font, used: Map<FontFace, Used>): void {
  let known = used.get(face);
  if (!known) used.set(face, known = { characters: new Map(), glyphs: new Set(), substitutes: false, moves: false, weight: 'normal', style: 'normal' });
  if (bold && !bolder) known.weight = 'bold';
  if (italic && !slanted) known.style = 'italic';
  let count = 0;
  for (const letter of letters) {
    const code = letter.codePointAt(0)!, glyph = face.glyph(code);
    if (glyph) known.characters.set(code, glyph);
    count++;
  }
  known.substitutes ||= count !== glyphs.length;
  for (const { glyph, code, advance, x, y } of glyphs) {
    known.glyphs.add(glyph);
    known.substitutes ||= glyph !== face.glyph(code);
    known.moves ||= x !== 0 || y !== 0 || Math.abs(advance - face.advance(glyph)) > 0.5;
  }
}
