// `Fonts` that measures with font files. It needs no canvas, says which glyphs show a text, and gives the same answer
// everywhere: for tests, for PDF, and for programs without a browser.
import type { Font } from '../paint/scene.ts';
import { graphemes } from '../text/layout/characters.ts';
import { fallbackFamilies } from './fallbacks.ts';
import type { DocumentFonts, EmbeddedFace } from './document-fonts.ts';
import { FontError, FontFile, type Glyph, readFonts } from './font-file.ts';
import type { FontFace, FontMetrics, Fonts, GlyphRun, TextOptions } from './fonts.ts';
import { KnownWidths, type WordWidths } from './known-widths.ts';
import type { LineMeasure } from './tables.ts';
import { averageOfOffice, officeFont } from './office-fonts.ts';
import { KERN_STEPS, roundKern } from './office-characters.ts';
import { extra } from './extras.ts';
import { hasLetters, partialTahoma, widthWith } from './letterings.ts';
import type { Letters } from './office-letters.ts';
import { isIgnorable } from './shape.ts';
import { canonicalName, Substitutes, type SubstituteOptions } from './substitutes.ts';

// A font file, or what is known of one that is not here yet (web.ts).
export interface FaceFile extends FontFace {
  glyph(code: number): number;
  shape(text: string, options?: TextOptions): Glyph[];
  needed?(text: string): void;             // it will be drawn with this, though nobody may ask how wide it is
}

// A font that is read only when something is to be set in it.
export interface FaceSource {
  readonly families: readonly string[];    // all the names it goes by; the first is the one for CSS
  readonly weight: number;                 // 100 to 900
  readonly italic: boolean;
  readonly stretch?: number;               // in percent of the normal width
  load(): FaceFile;
  // Where a font is divided into several files: the one with these characters, if there is one. `load` gives the first.
  part?(characters: string): FaceFile | undefined;
}

export interface FileFontsOptions extends SubstituteOptions {
  // Whether to give a font that stands in for one of Office's the measures of that one, which is the default. Without,
  // a text takes the room it takes in the fonts that there are.
  readonly likeOffice?: boolean;
  // Which of the measures in the files say how high lines are. 'windows' (default) is what Office goes by there; 'hhea' is
  // what programs on other systems do, LibreOffice among them. There the letters that a font has to borrow make no line
  // higher; in Word they take the room of the font it borrows them from, MS Mincho or Tahoma.
  readonly lineMeasures?: 'windows' | 'hhea';
  // Families to look for characters in that a font does not have, before those we would look in.
  readonly fallbacks?: readonly string[] | ((codePoint: number) => readonly string[]);
}

export interface FileFonts extends Required<Omit<Fonts, 'ink'>> { // outlines tell more
  with(own: DocumentFonts): FileFonts;
}

const sourceOf = (file: FontFile): FaceSource => {
  const { weight, italic, stretch } = file.measures;
  return { families: [...new Set([file.names.typographicFamily, ...file.families])], weight, italic,
    stretch: [50, 62.5, 75, 87.5, 100, 112.5, 125, 150, 200][stretch - 1] ?? 100, load: () => file };
};

export function fileFonts(faces: Iterable<FontFile | FaceSource>, options: FileFontsOptions = {}): FileFonts {
  const families = new Map<string, FaceSource[]>();
  for (const face of faces) {
    const source = 'load' in face ? face : sourceOf(face);
    for (const name of source.families) {
      const key = name.toLowerCase(), list = families.get(key);
      if (list) list.push(source);
      else families.set(key, [source]);
    }
  }
  return new FontFiles(families, options);
}

// One face of a family as a document asks for it.
interface Chosen {
  readonly source: FaceSource;
  readonly file: FaceFile;
  readonly bolder: boolean;
  readonly slanted: boolean;
  readonly office: ReturnType<typeof officeFont>; // whose measures it is to have
  readonly slideOffice: ReturnType<typeof officeFont>; // for slides, including Windows Tahoma over Wine's partial face
  readonly letters: (() => Letters | undefined) | undefined; // and its letters of Hebrew, Arabic and Thai
  readonly ratio: number;                          // to the widths of that one, where a character's is not known
  readonly words: WordWidths;
  readonly shown: Map<string, Shown>;              // what shows letters, of those that were looked for
  ascii?: boolean;                                // covers all printable ASCII in the first part
}
const MOST_LETTERS = 20_000;

const SIMPLE = /^[\x20-\x7e]+$/;
function coversAscii(file: FaceFile): boolean {
  for (let code = 32; code <= 126; code++) if (!file.glyph(code)) return false;
  return true;
}
const simple = (chosen: Chosen, text: string): boolean =>
  chosen.ascii !== false && SIMPLE.test(text) && (chosen.ascii ??= coversAscii(chosen.file));

type Shown = Pick<Part, 'source' | 'face'>;

// Latin letters that a font may join with the next one, and all that the next one may be.
const JOINING = 'fFtTcsgjQ', LETTERS = 'abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ';
const JOINED = new WeakMap<FaceFile, RegExp | false>(); // what a font joins, however many others there are beside it
export const MAY_JOIN = /[fFtTcsgjQ][a-zA-Z]/;
const WITH_ACCENT = /[\u00c0-\u024f\u1e00-\u1fff]/, WITH_ACCENTS = new RegExp(WITH_ACCENT, 'g');

// A part of a text in the font that has its characters.
interface Part {
  readonly source: FaceSource;
  readonly face: FaceFile;
  readonly from: number;
  to: number;
}

class FontFiles implements FileFonts {
  private readonly byFamily: Pick<ReadonlyMap<string, readonly FaceSource[]>, 'get' | 'values'>;
  private readonly options: FileFontsOptions;
  private readonly names: Substitutes;
  private readonly shared: FontFiles | undefined;
  private readonly ofDocuments = new WeakMap<DocumentFonts, FontFiles>();
  private readonly chosen = new Map<string, Chosen | undefined>();
  private readonly files = new WeakMap<FaceSource, FaceFile>();

  // `shared`: the fonts for every document, where these are for one. `byFamily` are then those that it brings, as far as
  // they have been asked for.
  constructor(byFamily: FontFiles['byFamily'], options: FileFontsOptions, shared?: FontFiles,
    own?: DocumentFonts) {
    this.byFamily = byFamily;
    this.options = options;
    this.shared = shared;
    this.names = new Substitutes((name) => this.facesOf(name).length > 0, options, shared?.names, own);
  }

  with(own: DocumentFonts): FontFiles {
    if (this.shared) return this.shared.with(own);
    let fonts = this.ofDocuments.get(own);
    if (!fonts) this.ofDocuments.set(own, (fonts = new FontFiles(new Embedded(own), this.options, this, own)));
    return fonts;
  }

  resolve(family: string): string {
    const found = this.names.resolve(family);
    return this.facesOf(found).length ? found : this.anyFamily() ?? found;
  }

  knows(font: Font): boolean { return this.names.isItself(font.family) || this.choose(font)?.office !== undefined; }

  private facesOf(family: string): readonly FaceSource[] {
    return this.byFamily.get(family.toLowerCase()) ?? this.shared?.facesOf(family) ?? [];
  }

  // Better some font than none.
  private anyFamily(): string | undefined {
    if (this.shared) return this.shared.anyFamily();
    for (const [face] of this.byFamily.values()) return face!.families[0];
    return undefined;
  }

  width(text: string, font: Font, options?: TextOptions): number { return this.known.width(text, font, options); }
  private readonly known = new KnownWidths((font) => this.choose(font)?.words, (text, font, options) => {
    const chosen = this.choose(font)!, { letters, ratio } = chosen, office = options.advanceSteps ? chosen.slideOffice : chosen.office;
    const widthOf = (part: string): number | undefined => options.features?.includes('smcp') ? undefined : office?.width(part, options.features, options.advanceSteps);
    const direct = widthOf(text), known = direct === undefined && letters && hasLetters(text) ? letters() : undefined;
    const width = direct ?? (known ? widthWith(known, text, (part) => widthOf(part) ?? this.measure(part, font, options) * ratio) : undefined);
    if (width === undefined) return this.measure(text, font, options) * ratio;
    if (simple(chosen, text)) chosen.file.needed?.(text);
    else for (const { face, from, to } of this.split(text, font, chosen)) face.needed?.(text.slice(from, to));
    return width;
  });

  private measure(text: string, font: Font, options: TextOptions): number {
    const steps = options.advanceSteps;
    let width = 0;
    for (const { face, glyphs } of this.shape(text, font, options)) {
      let units = 0;
      if (steps) {
        // In a presentation even the kerning adjustment is rounded separately from the advance it changes.
        const scale = steps / face.measures.unitsPerEm;
        for (const { advance, glyph } of glyphs) {
          const nominal = face.advance(glyph);
          units += Math.round(nominal * scale) * KERN_STEPS + roundKern((advance - nominal) * scale * KERN_STEPS);
        }
        units /= KERN_STEPS;
      } else for (const { advance } of glyphs) units += advance;
      width += units / (steps || face.measures.unitsPerEm);
    }
    return width;
  }

  metrics(font: Font, text?: string): FontMetrics {
    const chosen = this.choose(font), { size } = font;
    if (!chosen) return scaled([0.8, 0.2, 0, 0.1, 0.05, 0.25, 0.5, 0.7], size);
    const { file, office } = chosen, own = office ? office.heights : this.heightsOf(file),
      gap = !(office ?? file.measures).eastAsian ? 0 : this.options.lineMeasures === 'hhea' ? 0.27 : EAST_ASIAN_GAP;
    const across = gap && this.options.lineMeasures !== 'hhea' ? (office ? office.across : acrossOf(file)) : undefined;
    if (!text || this.options.lineMeasures === 'hhea') return scaled(own, size, gap, across);
    const borrowed = office?.borrowedLine?.(text);
    if (borrowed && gap) return scaled(own, size, gap, borrowed.heights);
    let ascent = 0, descent = 0, some = false;
    for (const { source, face, from, to } of this.split(text, font, chosen)) {
      const part = text.slice(from, to), letters = hasLetters(part) ? chosen.letters?.() : undefined, other = letters?.borrowedFrom(part);
      if (!part.trim()) continue;
      const isOwn = other === undefined && (source === chosen.source || letters?.has(part) || office?.width(part) !== undefined); // what it stands in for has them
      const square = gap ? 0 : EAST_ASIAN_GAP / 2, [up = 0, down = 0] = (other !== undefined && officeFont({ ...font, family: other })?.heights)
        || (isOwn ? own : face.measures.eastAsian ? [SQUARE + square, 1 - SQUARE + square] : this.heightsOf(face));
      ascent = Math.max(ascent, up);
      descent = Math.max(descent, down);
      some = true;
    }
    // Preserve the substitute's ordinary metrics for spreadsheets, slides and Writer.
    return scaled(some ? [ascent, descent, ...own.slice(2)] : own, size, borrowed?.eastAsian ? EAST_ASIAN_GAP : gap,
      borrowed?.heights ?? (!some || (ascent === own[0] && descent === own[1]) ? across : undefined));
  }

  averageWidth(font: Font): number | undefined {
    const file = this.choose(font)?.file, own = file && file.measures.averageWidth / file.measures.unitsPerEm, width = averageOfOffice({ ...font, family: this.names.measuredAs(font.family) }) ?? own;
    return width && width * font.size;
  }

  private heightsOf(file: FaceFile): number[] {
    return heightsOf(file, this.options.lineMeasures === 'hhea' ? file.measures.across : file.measures);
  }

  file(font: Font): FontFile | undefined {
    const file = this.choose(font)?.file;
    return file instanceof FontFile ? file : undefined;
  }

  families(text: string, font: Font): string[] {
    const chosen = this.choose(font), main = this.resolve(font.family);
    if (!chosen) return [main];
    return [...new Set([main, ...this.split(text, font, chosen).filter(({ source }) => source !== chosen.source).map(({ source }) => source.families[0]!)])];
  }

  written(text: string, font: Font, { features = [] }: TextOptions = {}): string {
    const chosen = this.choose(font), apart = features.includes('-liga') && MAY_JOIN.test(text);
    if (!chosen || (!apart && !WITH_ACCENT.test(text))) return text;
    return this.split(text, font, chosen).map(({ face, from, to }) => {
      const part = text.slice(from, to).replace(WITH_ACCENTS, (letter) => {
        const parts = letter.normalize('NFD');
        return !face.glyph(letter.codePointAt(0)!) && Array.from(parts).every((each) => face.glyph(each.codePointAt(0)!)) ? parts : letter;
      }), joined = apart ? this.joinedBy(face) : undefined;
      return joined ? part.replace(joined, '$&\u200c') : part;
    }).join('');
  }

  // Finds the letters that a font joins with the next one. Asked of pairs: what joins three joins two of them as well.
  private joinedBy(face: FaceFile): RegExp | undefined {
    let joined = JOINED.get(face);
    if (joined === undefined) {
      const found = Array.from(JOINING, (first) => {
        const starts = new Set(face.shape(Array.from(LETTERS, (next) => `${first}${next} `).join('')).map(({ cluster }) => cluster));
        return [first, Array.from(LETTERS).filter((_, i) => !starts.has(3 * i + 1)).join('')];
      }).filter(([, nexts]) => nexts).map(([first, nexts]) => `${first}(?=[${nexts}])`);
      JOINED.set(face, (joined = found.length ? new RegExp(found.join('|'), 'g') : false));
    }
    return joined || undefined;
  }

  shape(text: string, font: Font, options: TextOptions = {}): GlyphRun[] {
    const chosen = this.choose(font);
    if (!chosen) return [];
    const runs = this.split(text, font, chosen).map(({ face, from, to }): GlyphRun => {
      const glyphs = face.shape(text.slice(from, to), options);
      return {
        face, glyphs: from ? glyphs.map((glyph) => ({ ...glyph, cluster: glyph.cluster + from })) : glyphs,
        ...(chosen.bolder && !face.measures.bold && { bolder: true }),
        ...(chosen.slanted && !face.measures.italic && { slanted: true }),
      };
    });
    return options.rtl ? runs.reverse() : runs;
  }

  // ---- choosing ----

  private choose(font: Font): Chosen | undefined {
    if (this.shared && !this.names.isOwn(font.family)) return this.shared.choose(font);
    const { family, bold = false, italic = false } = font, key = `${bold ? 1 : 0}${italic ? 1 : 0}${family}`;
    if (this.chosen.has(key)) return this.chosen.get(key);
    const resolved = this.resolve(family), source = this.faceOf(resolved, bold, italic);
    let chosen: Chosen | undefined;
    if (source) {
      const file = this.load(source), isOther = !this.names.isItself(family);
      const measured = isOther && this.options.likeOffice !== false ? { family: this.names.measuredAs(family), bold, italic } : undefined;
      const office = measured && officeFont(measured), isSerif = this.names.kindOf(family) === 'serif';
      const script = office ? measured : this.options.likeOffice !== false && partialTahoma(family, file) ? font : undefined;
      const slideOffice = office ?? (script && !this.names.isOwn(family) ? officeFont(script) : undefined);
      const letters = script && ((): Letters | undefined => extra('letters')?.(script, isSerif));
      chosen = { source, file, office, slideOffice, letters, ratio: office?.average ? office.average / averageOf(file) : 1, bolder: bold && source.weight < 600,
        slanted: italic && !source.italic, words: new Map(), shown: new Map() };
    }
    this.chosen.set(key, chosen);
    return chosen;
  }

  private faceOf(family: string, bold: boolean, italic: boolean): FaceSource | undefined {
    const distance = ({ weight, italic: isItalic, stretch = 100 }: FaceSource): number => Math.abs(weight - (bold ? 700 : 400))
      + 1000 * Math.abs(stretch - 100) + (isItalic === italic ? 0 : 500);
    let best: FaceSource | undefined;
    for (const face of this.facesOf(family)) if (!best || distance(face) < distance(best)) best = face;
    return best;
  }

  private load(source: FaceSource): FaceFile {
    if (this.shared) return this.shared.load(source);
    let file = this.files.get(source);
    if (!file) this.files.set(source, (file = source.load()));
    return file;
  }

  // The parts of a text that one font can show: the chosen one wherever it has the characters.
  private split(text: string, font: Font, chosen: Chosen): Part[] {
    const { source, file } = chosen;
    if (simple(chosen, text)) return [{ source, face: file, from: 0, to: text.length }];
    let whole = true;
    for (let i = 0; whole && i < text.length; i++) {
      const code = text.charCodeAt(i);
      whole = (file.glyph(code) !== 0 || code < 0x20 || isIgnorable(code)) && code !== PICTURE;
    }
    if (whole) return [{ source, face: file, from: 0, to: text.length }];
    const parts: Part[] = [];
    let from = 0;
    for (const char of graphemes(text)) {
      const last = parts.at(-1), to = from + char.length;
      const own = !char.trim() && last ? last : this.shownBy(char, font, chosen);
      if (last?.face === own.face) last.to = to;
      else parts.push({ source: own.source, face: own.face, from, to });
      from = to;
    }
    return parts;
  }

  // What shows a letter. Text of East Asia in a font without it would ask for each of its letters every time.
  private shownBy(char: string, font: Font, { source, file, shown: known }: Chosen): Shown {
    let shown = known.get(char);
    if (!shown) {
      shown = (!wantsPicture(char) && this.partOf(source, char)) || this.standIn(char, font) || { source, face: file };
      if (known.size > MOST_LETTERS) known.clear();
      known.set(char, shown);
    }
    return shown;
  }

  // The file of a font that has these characters: whole ones in any of its files go before those put together in this one.
  private partOf(source: FaceSource, char: string): Shown | undefined {
    const file = this.load(source), face = hasWhole(file, char) ? file : source.part?.(char) ?? (hasAll(file, char) ? file : undefined);
    return face && { source, face };
  }

  // The font for characters that the chosen one lacks.
  private standIn(char: string, font: Font): Shown | undefined {
    const { family, bold = false, italic = false } = font;
    if (this.shared && !this.names.isOwn(font.family)) return this.shared.standIn(char, font);
    const { fallbacks = [] } = this.options, code = char.codePointAt(0)!;
    for (const name of [...(typeof fallbacks === 'function' ? fallbacks(code) : fallbacks), ...fallbackFamilies(code, this.names.kindOf(family), family)]) {
      const source = this.faceOf(name, bold, italic), found = source && this.partOf(source, char);
      if (found) return found;
    }
    return undefined;
  }
}

function readBorrowed(data: Uint8Array): FontFile | undefined {
  try {
    const [font] = readFonts(data, true);
    return font && [...font.characters()].length ? font : undefined; // a damaged one may be left without any
  } catch (error) {
    if (error instanceof FontError) return undefined;
    throw error;
  }
}

// Those in a document's file, as far as they can be read, by the names we give them. Each is read when it is needed.
class Embedded {
  private readonly faces: ReadonlyMap<string, readonly EmbeddedFace[]>;
  private readonly known = new Map<string, readonly FaceSource[]>();

  constructor({ embedded }: DocumentFonts) {
    this.faces = new Map([...embedded.values()].map((faces) => [faces[0]!.family.toLowerCase(), faces]));
  }

  get(family: string): readonly FaceSource[] | undefined {
    let found = this.known.get(family);
    if (!found) {
      found = (this.faces.get(family) ?? []).flatMap(({ weight, style, data }): FaceSource[] => {
        const file = readBorrowed(data);
        return file ? [{ families: [family], weight: weight === 'bold' ? 700 : 400, italic: style === 'italic', load: () => file }] : [];
      });
      this.known.set(family, found);
    }
    return found.length ? found : undefined;
  }

  values(): MapIterator<readonly FaceSource[]> { return this.known.values(); }
}

const PICTURE = 0xfe0f;                    // makes a sign a picture
const wantsPicture = (char: string): boolean => char.includes('\ufe0f') && char.length > 1 && !/^[\d#*]/.test(char);

const ACCENTED = /^\P{M}\p{M}+$/u;
// Whether a font can show characters that belong together, as they are or put together.
export function hasWhole(file: Pick<FaceFile, 'glyph'>, letter: string): boolean {
  const whole = letter.normalize('NFC');
  return has(file, letter) || (whole !== letter && has(file, whole));
}

// The same, or else taken apart: š from s and its accent, as browsers do.
export function hasAll(file: Pick<FaceFile, 'glyph'>, letter: string): boolean {
  const apart = letter.normalize('NFD');
  return hasWhole(file, letter) || (apart !== letter && ACCENTED.test(apart) && has(file, apart));
}

function has(file: Pick<FaceFile, 'glyph'>, text: string): boolean {
  for (const char of text) { const code = char.codePointAt(0)!; if (!file.glyph(code) && !isIgnorable(code)) return false; }
  return true;
}

const averages = new WeakMap<FaceFile, number>();
function averageOf(file: FaceFile): number {
  let average = averages.get(file);
  if (average === undefined) {
    let sum = 0;
    for (let code = 0x61; code <= 0x7a; code++) sum += file.advance(file.glyph(code));
    averages.set(file, (average = sum / 26 / file.measures.unitsPerEm || 0.5));
  }
  return average;
}

export const heightsOf = ({ measures: m }: Pick<FontFile, 'measures'>, { ascent, descent, lineGap }: LineMeasure = m): number[] =>
  [ascent, descent, lineGap, m.underlinePosition, m.underlineThickness, m.strikePosition, m.xHeight,
    m.capHeight].map((value) => value / m.unitsPerEm);

// East Asian fonts have their own line height in Word (word-unicode2.docx G1 to G21). A line of MS Mincho at
// 12 points takes 15.6. Sometimes the horizontal metrics and the Windows metrics differ, as they do for Yu Gothic.
export const EAST_ASIAN_GAP = 0.3;
export function acrossOf({ measures: m }: Pick<FontFile, 'measures'>): readonly [number, number] | undefined {
  const { ascent, descent } = m.across;
  return m.eastAsian && (ascent !== m.ascent || descent !== m.descent) ? [ascent / m.unitsPerEm, descent / m.unitsPerEm] : undefined;
}
// Letters of East Asia that a font has not are asked of one that is made for them, and it is the usual ones there that say how
// high they are, MS Mincho and SimSun, not the one that we have (the ruby in word-stops-text2.docx, by Word's PDF).
const SQUARE = 0.86;                       // of the size, above the baseline

// From parts of the size to points.
export function scaled(heights: readonly number[], size: number, eastAsianGap = 0, across?: readonly [number, number]): FontMetrics {
  const [ascent, descent, lineGap, underlinePosition, underlineThickness, strikePosition, xHeight,
    capHeight] = heights.map((value) => value * size);
  return { ascent: ascent!, descent: descent!, lineGap: lineGap!, underlinePosition: underlinePosition!,
    underlineThickness: underlineThickness!, strikePosition: strikePosition!, xHeight: xHeight!, capHeight: capHeight!, size,
    ...(across && { wordLine: { ascent: across[0] * size, descent: across[1] * size } }),
    ...((eastAsianGap || across) && { wordGap: eastAsianGap * (across ? (across[0] + across[1]) * size : ascent! + descent!) }) };
}
