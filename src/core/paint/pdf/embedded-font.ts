// A font file in the PDF, with only the glyphs that are shown (ISO 32000-1, 9.7). A character is two bytes and mostly the
// number of its glyph. `ToUnicode` says what text it stands for, which makes it possible to search and to copy.
//
// Programs only find the right text if each character has its own, if none has nothing to say, and if they need not look at
// anything else. But fonts draw a letter and its accent as two glyphs, an Arabic letter as a curve that several have in
// common and its dots, and one glyph for different characters. So the font in the file gets new glyphs where it takes them:
// what stands for some letters together is one glyph.
import type { FontFace, MadeGlyph } from '../../fonts/fonts.ts';
import { FontError } from '../../fonts/sfnt.ts';
import { crc32 } from '../../package/checksum.ts';
import { bytes, name, number, type PdfFile, type PdfValue, raw, type Ref, utf16 } from './file.ts';

const FIXED = 1, SYMBOLIC = 4, ITALIC = 64;  // flags of the descriptor
const COLOR_TABLES = ['COLR', 'CBDT', 'sbix', 'SVG '];
const MOST_AT_ONCE = 100;                    // characters in one block of a map
const MOST_CODES = 0x10000;

interface Character extends MadeGlyph {
  readonly text: string;
}
type Coded = readonly [code: number, character: Character];

export class EmbeddedFont {
  readonly ref: Ref;
  readonly face: FontFace;
  readonly inColor: boolean;                 // emoji, which a font in a PDF cannot have
  readonly #scale: number;
  readonly #characters = new Map<number, Character>(); // by their codes
  readonly #codes = new Map<string, number>();
  #last: number;                             // that was given to a new glyph

  constructor(ref: Ref, face: FontFace) {
    this.ref = ref;
    this.face = face;
    this.inColor = COLOR_TABLES.some((tag) => face.table(tag));
    this.#scale = 1000 / face.measures.unitsPerEm;
    this.#last = face.glyphCount - 1;
  }

  // In thousandths of the size, as the file will have it, of so many units of the font.
  width(advance: number): number {
    return Math.round(advance * this.#scale * 100) / 100;
  }

  // Of a character that `code` gave.
  widthOf(code: number): number {
    return this.width(this.#characters.get(code)!.advance);
  }

  // The code for these glyphs where they stand for this text. Of those with other advances the first one's counts.
  code(character: Character): number {
    const { parts, text } = character, [{ glyph }] = parts as [MadeGlyph['parts'][number]], usual = this.#characters.get(glyph);
    if (usual?.text === text && isItself(glyph, parts) && isItself(glyph, usual.parts)) return glyph; // nearly always
    const key = `${text}\0${parts.map(({ glyph, x, y }) => `${glyph} ${x} ${y}`)}`;
    const known = this.#codes.get(key);
    if (known !== undefined) return known;
    let code = parts.length === 1 ? parts[0]!.glyph : this.#next();
    if (this.#characters.size === MOST_CODES - 1) return parts[0]!.glyph; // all are taken: it only has a wrong text
    while (this.#characters.has(code)) code = this.#next();
    this.#codes.set(key, code);
    this.#characters.set(code, character);
    return code;
  }

  // Behind the glyphs of the font, or else in place of one that is not used so far, but for the first, which every font has.
  #next(): number {
    return this.#last = this.#last + 1 < MOST_CODES ? this.#last + 1 : 1;
  }

  // When all pages are made and it is known which characters there are.
  finish(file: PdfFile): void {
    const { kind, names, measures } = this.face, isCff = kind === 'cff';
    const characters = [...this.#characters].sort(([a], [b]) => a - b), own: number[] = [], made = new Map<number, MadeGlyph>();
    for (const [code, character] of characters) {
      if (character.parts.length === 1 && character.parts[0]!.glyph === code) own.push(code);
      else made.set(code, character);
    }
    const data = subsetOf(this.face, own, made);        // without it, the text is still there to be found
    // Six letters tell subsets of the same font apart.
    const mark = crc32(data ?? new Uint8Array()).toString(26).padStart(6, '0').slice(-6).replace(/./g, (digit) => String.fromCharCode(65 + parseInt(digit, 26)));
    const fontName = name(`${mark}+${names.postscript || 'Font'}`);
    const { across } = measures, inThousandths = (value: number) => Math.round(value * this.#scale);
    const descriptor = file.add({
      Type: name('FontDescriptor'), FontName: fontName,
      Flags: SYMBOLIC | (measures.monospace ? FIXED : 0) | (measures.italic ? ITALIC : 0),
      FontBBox: measures.bounds.map(inThousandths), ItalicAngle: measures.italicAngle,
      // Those of 'hhea', as Office writes them, too: selected text and searches are marked so high.
      Ascent: inThousandths(across.ascent), Descent: -inThousandths(across.descent), CapHeight: inThousandths(measures.capHeight),
      StemV: Math.round(50 + (measures.weight / 65) ** 2), // a guess that is in use; fonts do not say
      ...data && (isCff
        ? { FontFile3: file.stream({ Subtype: name('CIDFontType0C') }, data) }
        : { FontFile2: file.stream({ Length1: data.length }, data) }),
    });
    file.add({
      Type: name('Font'), Subtype: name('Type0'), BaseFont: fontName, Encoding: name('Identity-H'),
      DescendantFonts: [{
        Type: name('Font'), Subtype: name(isCff ? 'CIDFontType0' : 'CIDFontType2'), BaseFont: fontName,
        CIDSystemInfo: { Registry: 'Adobe', Ordering: 'Identity', Supplement: 0 },
        FontDescriptor: descriptor, W: this.#widths(characters), CIDToGIDMap: isCff ? undefined : name('Identity'),
      }],
      ToUnicode: file.stream({}, characterMap(characters)),
    }, this.ref);
  }

  // The first of a row of codes, and the widths from there on.
  #widths(characters: readonly Coded[]): PdfValue {
    const widths: (number | number[])[] = [];
    let row: number[] = [], next = -1;
    for (const [code, { advance }] of characters) {
      if (code !== next) widths.push(code, row = []);
      row.push(this.width(advance));
      next = code + 1;
    }
    return raw(`[${widths.map((value) => (typeof value === 'number' ? value : `[${value.map(number).join(' ')}]`)).join(' ')}]`);
  }
}

const isItself = (glyph: number, parts: MadeGlyph['parts']): boolean => parts.length === 1 && parts[0]!.glyph === glyph && !parts[0]!.x && !parts[0]!.y;

// Undefined for a font that is too damaged, as those in documents may be.
export function subsetOf(face: FontFace, glyphs: readonly number[], made?: ReadonlyMap<number, MadeGlyph>): Uint8Array | undefined {
  try {
    return face.subset(glyphs, made);
  } catch (error) {
    if (error instanceof FontError) return undefined;
    throw error;
  }
}

function characterMap(characters: readonly Coded[]): string {
  const lines = characters.map(([code, { text }]) => `<${hex(code)}> <${utf16(text)}>`);
  const blocks = Array.from({ length: Math.ceil(lines.length / MOST_AT_ONCE) }, (_, i) => lines.slice(i * MOST_AT_ONCE, (i + 1) * MOST_AT_ONCE));
  return `/CIDInit /ProcSet findresource begin
12 dict begin
begincmap
/CIDSystemInfo <</Registry (Adobe)/Ordering (UCS)/Supplement 0>> def
/CMapName /Adobe-Identity-UCS def
/CMapType 2 def
1 begincodespacerange
<0000> <FFFF>
endcodespacerange
${blocks.map((block) => `${block.length} beginbfchar\n${block.join('\n')}\nendbfchar\n`).join('')}endcmap
CMapName currentdict /CMap defineresource pop
end
end`;
}

export const hex = (code: number): string => code.toString(16).padStart(4, '0');
