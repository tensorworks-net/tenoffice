// Text in PDF: which fonts go into the file, and the operators that show it (ISO 32000-1, chapter 9). With fonts from
// files the glyphs are placed as shaping has placed them; without, one of the fonts that all readers have stands in.
import type { FontFace, Fonts, GlyphRun } from '../../fonts/fonts.ts';
import { transformPath } from '../../drawing/geometry/path.ts';
import type { TextItem } from '../scene.ts';
import type { Content } from './content.ts';
import { EmbeddedFont, hex } from './embedded-font.ts';
import { name, number, numbers, type PdfFile, type Ref, textString } from './file.ts';
import { pathOperators } from './paint.ts';
import { standardFont } from './standard-fonts.ts';

export type TextMode = 0 | 1 | 2 | 3;      // fill, stroke, both, or there but not seen

const SLANT = 0.25;                        // of a made-up italic: how far it leans over its height

const graphemes = new Intl.Segmenter(undefined, { granularity: 'grapheme' });

export class PdfFonts {
  readonly source: Fonts | undefined;
  readonly #file: PdfFile;
  readonly #isArchive: boolean;
  readonly #standard = new Map<string, Ref>();
  readonly #embedded = new Map<FontFace, EmbeddedFont>();

  // In an archive no font may be used that is not in the file, but for text that is not seen.
  constructor(file: PdfFile, source: Fonts | undefined, isArchive = false) {
    if (isArchive && !source?.shape) throw new Error('PDF/A has its fonts in it: `fonts` has to be of font files');
    this.#file = file;
    this.source = source;
    this.#isArchive = isArchive;
  }

  // Prepares a text to be shown, perhaps more than once.
  text(item: TextItem): ShownText {
    const { text, font, rtl, features = [], language, spacing } = item;
    // Letters with space between them are not joined to one.
    const runs = this.source?.shape?.(text, font, { rtl, language, features: spacing ? [...features, '-liga', '-clig'] : features }) ?? [];
    if (!runs.length) return { show: (content, mode) => this.#showStandard(content, item, mode) };
    // Nor may an archive show the box that stands for a character the font has not got.
    const isForbidden = runs.some(({ face, glyphs }) => !face.measures.embeddable || (this.#isArchive && glyphs.some(({ glyph }) => !glyph)));
    if (isForbidden) return { show: (content, mode) => { showOutlines(content, item, mode, runs); this.#showStandard(content, item, 3); } };
    const placed = runs.map((run) => ({ run, font: this.#embed(run.face) }));
    return {
      isPicture: placed.some(({ run, font }) => font.inColor && run.glyphs.some(({ glyph, code }) => code > 32 && !run.face.outline(glyph).length)),
      bolder: runs.some(({ bolder }) => bolder),
      show: (content, mode) => showRuns(content, item, mode, placed),
    };
  }

  finish(): void {
    for (const font of this.#embedded.values()) font.finish(this.#file);
  }

  #embed(face: FontFace): EmbeddedFont {
    let font = this.#embedded.get(face);
    if (!font) this.#embedded.set(face, font = new EmbeddedFont(this.#file.reserve(), face));
    return font;
  }

  #showStandard(content: Content, { x, y, text, font, width, scale = 1, spacing = 0, wordSpacing = 0 }: TextItem, mode: TextMode): void {
    const { name: fontName, encode } = standardFont(font);
    const { codes, width: natural } = encode(text);
    if (!codes.length) return;
    let ref = this.#standard.get(fontName);
    if (!ref) {
      ref = this.#file.add({ Type: name('Font'), Subtype: name('Type1'), BaseFont: name(fontName), Encoding: name('WinAnsiEncoding') });
      this.#standard.set(fontName, ref);
    }
    const spaces = codes.filter((code) => code === 32).length;
    const spaced = natural * font.size + (spacing * codes.length + wordSpacing * spaces) / scale;
    setText(content, ref, font.size, mode, spacing / scale, wordSpacing / scale);
    content.add(`BT ${numbers(stretchTo(width, spaced), 0, 0, -1, x, y)} Tm <${codes.map((code) => code.toString(16).padStart(2, '0')).join('')}> Tj ET`);
  }
}

export interface ShownText {
  readonly isPicture?: boolean;            // it has emoji in color
  readonly bolder?: boolean;               // the font has no bold: its outline is to be drawn as well
  show(content: Content, mode: TextMode): void;
}

// The letters of a font that may not be put into files, as paths.
function showOutlines(content: Content, { x, y, font: { size }, width }: TextItem, mode: TextMode, runs: readonly GlyphRun[]): void {
  if (mode === 3) return;
  const natural = runs.reduce((sum, { face, glyphs }) => sum + glyphs.reduce((sum, { advance }) => sum + advance, 0) / face.measures.unitsPerEm, 0) * size;
  const stretch = stretchTo(width, natural), operator = ['f', 'S', 'B'][mode]!;
  let pen = x;
  for (const { face, glyphs, slanted } of runs) {
    const scale = size / face.measures.unitsPerEm;
    for (const glyph of glyphs) {
      const across = scale * stretch, path = transformPath(face.outline(glyph.glyph), [across, 0, slanted ? SLANT * scale : 0, -scale, pen + glyph.x * across, y - glyph.y * scale]);
      if (path.length) content.add(`${pathOperators(path)} ${operator}`);
      pen += glyph.advance * across;
    }
  }
}

interface PlacedRun { readonly run: GlyphRun; readonly font: EmbeddedFont }

const stretchTo = (width: number, natural: number): number => (natural > 0 && width > 0 ? width / natural : 1);

function setText(content: Content, font: Ref, size: number, mode: TextMode, spacing = 0, wordSpacing = 0): void {
  content.set('font', `${content.resource('F', font)} ${number(size)} Tf`);
  content.set('mode', `${mode} Tr`);
  content.set('spacing', `${number(spacing)} Tc`);
  content.set('word spacing', `${number(wordSpacing)} Tw`);
}

function showRuns(content: Content, { x, y, text, means, font: { size }, width, rtl = false, scale = 1, spacing = 0, wordSpacing = 0 }: TextItem, mode: TextMode, placed: readonly PlacedRun[]): void {
  // Accents stay with their letters when these are spaced.
  const letterStarts = spacing ? new Set(Array.from(graphemes.segment(text), ({ index }) => index)) : undefined;
  const runs = placed.map((place) => ({ ...place, groups: groupsOf(place.run, rtl, letterStarts) }));
  const starts = runs.flatMap(({ groups }) => groups.map(({ start }) => start)).sort((a, b) => a - b);
  const ends = new Map(starts.map((start, i) => [start, starts[i + 1] ?? text.length]));
  // Everything here is in thousandths of the size.
  const extra = (letters: string) => ((spacing + (letters === ' ' || letters === '\u00a0' ? wordSpacing : 0)) / scale / size) * 1000;
  const lines = runs.map(({ run, font, groups }) => new Line(run, font, size, rtl, groups.map(({ start, glyphs }) => {
    const letters = text.slice(start, ends.get(start));
    return { letters: means ?? letters, glyphs, extra: extra(letters) };
  })));
  const stretch = stretchTo(width, (lines.reduce((sum, { width }) => sum + width, 0) * size) / 1000);
  let pen = x;
  for (const { font, slanted, operators, width } of lines) {
    if (operators) {
      setText(content, font.ref, size, mode);
      content.add(`BT ${numbers(stretch, 0, slanted ? SLANT : 0, -1, pen, y)} Tm ${operators} ET`);
    }
    pen += (width * size * stretch) / 1000;
  }
}

// Glyphs that together stand for some characters: mostly one for one, but a letter may be drawn with its accent, and a
// syllable of an Indian script may have its parts in another order than its letters.
interface Group { readonly start: number; readonly glyphs: GlyphRun['glyphs'] }

function groupsOf({ glyphs }: GlyphRun, rtl: boolean, starts?: ReadonlySet<number>): Group[] {
  const ordered = rtl ? glyphs.toReversed() : glyphs, groups: Group[] = [];
  // The first character of all glyphs from here on.
  const first = ordered.map(({ cluster }) => cluster);
  for (let i = first.length - 2; i >= 0; i--) first[i] = Math.min(first[i]!, first[i + 1]!);
  let from = 0, last = -1;
  for (const [i, { cluster }] of ordered.entries()) {
    last = Math.max(last, cluster);
    const next = first[i + 1];
    if (next !== undefined && (next <= last || starts?.has(next) === false)) continue;
    const group = ordered.slice(from, i + 1);
    groups.push({ start: first[from]!, glyphs: rtl ? group.reverse() : group });
    from = i + 1;
  }
  return rtl ? groups.reverse() : groups;
}

// What to call each glyph of a group so that together they say its letters, for that is all that can be copied: it does not
// matter that a vowel sign that comes first is called by the consonant. Accents and dots, which take no room, say nothing.
function sayings(glyphs: GlyphRun['glyphs'], letters: string, rtl: boolean): string[] {
  const said = glyphs.map(() => ''), left = [...letters];
  const speaking = [...glyphs.keys()].filter((i) => glyphs[i]!.advance > 0), order = speaking.length ? speaking : [0];
  if (rtl) order.reverse();
  for (const i of order) said[i] = i === order.at(-1) ? left.join('') : left.shift() ?? '';
  return said;
}

interface LineGroup { readonly letters: string; readonly glyphs: GlyphRun['glyphs']; readonly extra: number } // `extra`: space after it

// One run as operators. What the font itself would do is left to it: only where a glyph is not where the one before
// leaves the pen is it moved.
class Line {
  readonly font: EmbeddedFont;
  readonly slanted: boolean;
  readonly operators: string;
  readonly width: number;
  readonly #parts: string[] = [];
  #shown = '';                             // glyphs and moves between them, for one TJ
  #move = 0;                               // still to be made, to the right
  #rise = 0;
  readonly #size: number;

  constructor({ face, slanted = false }: GlyphRun, font: EmbeddedFont, size: number, rtl: boolean, groups: readonly LineGroup[]) {
    this.font = font;
    this.slanted = slanted;
    this.#size = size;
    const scale = 1000 / face.measures.unitsPerEm;
    let width = 0;
    for (const { letters, glyphs, extra } of groups) {
      const said = sayings(glyphs, letters, rtl);
      const spelled = said.some((text, i) => !text && glyphs[i]!.advance > 0); // it would be taken for a space
      if (spelled) {
        this.#flush();
        this.#parts.push(`/Span <</ActualText ${textString(letters)}>> BDC`);
      }
      for (const [i, { glyph, advance, x, y }] of glyphs.entries()) {
        this.#moveUp(y * scale);
        this.#move += x * scale;
        this.#show(font.code(glyph, said[i]!));
        this.#move += (advance - x) * scale - font.width(glyph);
        width += advance * scale;
      }
      if (spelled) {
        this.#flush();
        this.#parts.push('EMC');
      }
      this.#move += extra;
      width += extra;
    }
    this.#moveUp(0);
    this.#flush();
    this.width = width;
    this.operators = this.#parts.join(' ');
  }

  #show(code: number): void {
    if (Math.abs(this.#move) >= 0.5) {
      const move = Math.round(-this.#move);
      this.#shown += `>${move}<`;
      this.#move += move;
    }
    this.#shown += hex(code);
  }

  #moveUp(y: number): void {
    if (Math.abs(y - this.#rise) < 0.5) return;
    this.#flush();
    this.#rise = y;
    this.#parts.push(`${number((y * this.#size) / 1000)} Ts`);
  }

  #flush(): void {
    if (!this.#shown) return;
    const shown = `<${this.#shown}>`.replace('<>', ''); // empty if it starts with a move
    this.#parts.push(/^<\w*>$/.test(shown) ? `${shown} Tj` : `[${shown}] TJ`);
    this.#shown = '';
  }
}
