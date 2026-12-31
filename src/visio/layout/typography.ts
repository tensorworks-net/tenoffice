// The two measurements of a font Visio uses for lines are its typographic
// ascent and descent, normalized to its size. Its script offsets are also
// different from PowerPoint's. The numbers are from the fonts' OS/2, post
// and vertical metrics tables.
import { entryOf } from '../../core/entries.ts';
import type { Font } from '../../core/paint/scene.ts';
import type { LineCompatibility, TextStyle, VerticalType } from '../../core/text/layout.ts';
import type { CharacterProps } from '../../core/text/properties.ts';
import { isParagraph, type Block, type Inline, type RichText } from '../../core/text/text.ts';
import { bidiClassOf } from '../../core/text/unicode/bidi.ts';
import { BIDI_CLASS } from '../../core/text/unicode/data.ts';
import { TYPOGRAPHY } from './font-data.ts';
import { letterLines, type LineMeasures } from './letter-lines.ts';

interface Face extends VerticalType, LineMeasures {
  readonly superscript: number;
  readonly up: number;
  readonly subscript: number;
  readonly down: number;
  readonly family: number;
}
const faces = new Map<string, readonly (Face | undefined)[]>();
function faceOf(family: string, { bold, italic }: Pick<Font, 'bold' | 'italic'>): Face | undefined {
  const key = family.toLowerCase();
  let all = faces.get(key);
  if (!all) {
    const data = entryOf(TYPOGRAPHY, key);
    if (!data) return undefined;
    all = data.split('|').map((record) => {
      if (!record) return undefined;
      const [above, below, units, superscript, up, subscript, down, kind, winAbove, winBelow, step,
        underline, thickness, strike, strikeThickness] = record.split(',').map(Number);
      const ascent = above! / (above! + below!), sum = (winAbove! + winBelow!) / units!;
      // The line lies about the middle of the font's Windows box. Approximate
      // the correction for extra leading in a face without vertical metrics.
      const baseline = step ? (winAbove! - winBelow!) / (2 * units!) : (ascent - 0.5) * (2 - sum);
      return {
        ascent, baseline, advance: step ? step / units! : 1, forms: !!step,
        superscript: superscript! / units!, up: up! / units!,
        subscript: subscript! / units!, down: down! / units!, family: kind!,
        above: winAbove! / units!, under: -underline! / units!, thickness: thickness! / units!,
        strike: strike! / units!, strikeThickness: strikeThickness! / units!,
      };
    });
    faces.set(key, all);
  }
  return all[(bold ? 1 : 0) + (italic ? 2 : 0)] ?? all[0];
}

const unknown: VerticalType = { ascent: 0.75, baseline: 0.25, advance: 1, forms: false };

// In Visio the paragraph orders the runs, but each Hebrew or Arabic
// word is a run of its own. Spaces, numbers and brackets go with Latin
// letters. Tabs and line breaks start a new stretch in paragraph order.
function bidiLevels(text: string, rtl: boolean): Uint8Array {
  const levels = new Uint8Array(text.length), latin = rtl ? 2 : 0;
  for (let i = 0; i < text.length; i++) {
    const code = text.codePointAt(i)!, kind = BIDI_CLASS.values[bidiClassOf(code)];
    const level = kind === 'R' || kind === 'AL' ? 1 : kind === 'B' || kind === 'S' ? Number(rtl)
      : i && (kind === 'NSM' || kind === 'BN') ? levels[i - 1]! : latin;
    levels[i] = level;
    if (code > 0xffff) levels[++i] = level;
  }
  return levels;
}

export const compatibility: LineCompatibility = {
  lineHeight: 'visio', bidiLevels, stretchesEastAsian: false, typographicAscent: (font) => faceOf(font.family, font)?.ascent ?? 0.75,
  verticalType: (font) => faceOf(font.family, font) ?? unknown,
  letterLines: (parts, x, y) => letterLines(parts, x, y, (font) => faceOf(font.family, font) ?? faceOf('Calibri', font)!),
};

// The usual Office fonts and those of East Asia use common offsets, even
// where the font has measurements for superscripts and subscripts of its own.
export function character(style: TextStyle, { script, overline }: CharacterProps): TextStyle {
  if (overline) style = { ...style, overline };
  if (!style.shift || (script !== 'super' && script !== 'sub')) return style;
  const { latin } = style.font, face = faceOf(latin, style);
  const usual = !face || face.family === 2 || /^(?:Calibri|Cambria)$/i.test(latin);
  // The standard scale is stored to three decimal places. Six 30 pt
  // ideographs in superscript measure 120.06 pt before the final mark.
  const scale = usual ? 0.667 : script === 'super' ? face.superscript : face.subscript;
  const raise = script === 'super' ? (usual ? 0.3 : face.up) : -(usual ? 0.14 : face.down);
  return scale > 0 ? { ...style, shift: { scale, raise: style.size * raise } } : style;
}

// Visio selects a face for each script before measuring the text. Keep the
// character rows and the paragraph mark intact in the drawing. Only the
// runs going into layout are split, so editing still uses the same offsets.
const EAST = /[\u1100-\u11ff\u2e80-\u9fff\ua960-\ua97f\uac00-\ud7ff\uf900-\ufaff\ufe30-\ufe6f\uff01-\uffef\u{20000}-\u{323af}]/u;
const SCRIPTS = /\p{Script=Hangul}+|[\u{20000}-\u{323af}]+|\p{Script=Han}+|[\u3000-\u33ff\ufe30-\ufe6f\uff01-\uffef]+/gu;
const JAPANESE = /^(?:@?MS (?:UI |P)?Gothic|@?Yu Gothic|@?Meiryo)/i;

function byScript(inline: Inline): Inline | Inline[] {
  const { text, props } = inline;
  if (inline.embed || !text || !EAST.test(text)) return inline;
  const { latin = 'Calibri', eastAsian } = props.font ?? {}, own = faceOf(latin, props);
  const asian = eastAsian && faceOf(eastAsian, props)?.family === 2 ? eastAsian : undefined;
  const fallback = !own || own.family === 1 ? 'MS Gothic' : 'Yu Gothic';
  const forLetters = (letters: string) => own?.family === 2 ? latin
      : /^\p{Script=Hangul}/u.test(letters) ? 'Malgun Gothic'
      : letters.codePointAt(0)! >= 0x20000 ? 'MingLiU-ExtB'
      : asian && (JAPANESE.test(asian) || /^\p{Script=Han}/u.test(letters)) ? asian : fallback;
  // Usually a single East Asian face suffices for the entire run. The
  // line breaker already knows where to use it among Latin letters.
  if (!props.script) {
    let choice: string | undefined, several = false;
    for (const [letters] of text.matchAll(SCRIPTS)) {
      const font = forLetters(letters);
      if (choice && choice !== font) { several = true; break; }
      choice = font;
    }
    if (!several) return !choice || choice === (eastAsian ?? latin) ? inline
      : { ...inline, props: { ...props, font: { ...props.font, eastAsian: choice } } };
  }
  const parts: Inline[] = [];
  let start = 0;
  for (const { index, 0: letters } of text.matchAll(SCRIPTS)) {
    const font = forLetters(letters);
    if (font === (eastAsian ?? latin) && !props.script) continue;
    if (start < index) parts.push({ text: text.slice(start, index), props });
    parts.push({ text: letters, props: { ...props, font: { ...props.font, latin: font, eastAsian: font } } });
    start = index + letters.length;
  }
  if (!parts.length) return inline;
  if (start < text.length) parts.push({ text: text.slice(start), props });
  return parts;
}
export function asianFonts(text: RichText): RichText {
  const hasAsian = (block: Block): boolean => isParagraph(block) && block.content.some(({ text }) => !!text && EAST.test(text));
  if (!text.blocks.some(hasAsian)) return text;
  return { blocks: text.blocks.map((block) => isParagraph(block) && hasAsian(block) ? { ...block, content: block.content.flatMap(byScript) } : block) };
}
