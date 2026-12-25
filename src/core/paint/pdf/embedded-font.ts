// A font file in the PDF, with only the glyphs that are shown (ISO 32000-1, 9.7). The code of a character is two bytes:
// mostly the number of its glyph. But a glyph that is there for different texts has a code for each, as the curve that many
// Arabic letters have in common, with their dots drawn by another glyph. So `ToUnicode` can say for every code what text it
// stands for, and all programs find and copy the right letters.
import type { FontFace } from '../../fonts/fonts.ts';
import { crc32 } from '../../package/checksum.ts';
import { bytes, name, number, type PdfFile, type PdfValue, raw, type Ref, utf16 } from './file.ts';

const FIXED = 1, SYMBOLIC = 4, ITALIC = 64;  // flags of the descriptor
const COLOR_TABLES = ['COLR', 'CBDT', 'sbix', 'SVG '];
const MOST_AT_ONCE = 100;                    // characters in one block of a map
const MOST_CODES = 0x10000;
const NOTHING = '\u200b';

export class EmbeddedFont {
  readonly ref: Ref;
  readonly face: FontFace;
  readonly inColor: boolean;                 // emoji, which a font in a PDF cannot have
  readonly #scale: number;
  readonly #characters = new Map<number, Character>(); // by their codes
  readonly #codes = new Map<string, number>();
  #last: number;                             // code that was given to a glyph with another number

  constructor(ref: Ref, face: FontFace) {
    this.ref = ref;
    this.face = face;
    this.inColor = COLOR_TABLES.some((tag) => face.table(tag));
    this.#scale = 1000 / face.measures.unitsPerEm;
    this.#last = face.glyphCount - 1;
  }

  // In thousandths of the size, as the file will have it.
  width(glyph: number): number {
    return Math.round(this.face.advance(glyph) * this.#scale * 100) / 100;
  }

  // The code for a glyph where it stands for this text.
  code(glyph: number, text: string): number {
    const key = `${glyph} ${text}`, known = this.#codes.get(key);
    if (known !== undefined) return known;
    let code = glyph;
    if (this.#characters.size <= MOST_CODES / 2) while (this.#characters.has(code)) code = this.#last = (this.#last + 1) % MOST_CODES;
    this.#codes.set(key, code);
    if (!this.#characters.has(code)) this.#characters.set(code, { glyph, text });
    return code;
  }

  // When all pages are made and it is known which characters there are.
  finish(file: PdfFile): void {
    const { kind, names, measures } = this.face, isCff = kind === 'cff';
    const characters = [...this.#characters].sort(([a], [b]) => a - b), twins = characters.filter(([code, { glyph }]) => code !== glyph);
    const data = this.face.subset(characters.map(([, { glyph }]) => glyph), new Map(twins.map(([code, { glyph }]) => [code, glyph])));
    // Six letters tell subsets of the same font apart.
    const mark = crc32(bytes(`${names.postscript} ${characters.map(([code, { glyph }]) => `${code} ${glyph}`)}`)).toString(26).padStart(6, '0').slice(-6).replace(/./g, (digit) => String.fromCharCode(65 + parseInt(digit, 26)));
    const fontName = name(`${mark}+${names.postscript || 'Font'}`);
    const { across } = measures, inThousandths = (value: number) => Math.round(value * this.#scale);
    const descriptor = file.add({
      Type: name('FontDescriptor'), FontName: fontName,
      Flags: SYMBOLIC | (measures.monospace ? FIXED : 0) | (measures.italic ? ITALIC : 0),
      FontBBox: measures.bounds.map(inThousandths), ItalicAngle: measures.italicAngle,
      // Those of 'hhea', as Office writes them, too: selected text and searches are marked so high.
      Ascent: inThousandths(across.ascent), Descent: -inThousandths(across.descent), CapHeight: inThousandths(measures.capHeight),
      StemV: Math.round(50 + (measures.weight / 65) ** 2), // a guess that is in use; fonts do not say
      ...isCff
        ? { FontFile3: file.stream({ Subtype: name('CIDFontType0C') }, data) }
        : { FontFile2: file.stream({ Length1: data.length }, data) },
    });
    file.add({
      Type: name('Font'), Subtype: name('Type0'), BaseFont: fontName, Encoding: name('Identity-H'),
      DescendantFonts: [{
        Type: name('Font'), Subtype: name(isCff ? 'CIDFontType0' : 'CIDFontType2'), BaseFont: fontName,
        CIDSystemInfo: { Registry: 'Adobe', Ordering: 'Identity', Supplement: 0 }, FontDescriptor: descriptor, W: this.#widths(characters),
        CIDToGIDMap: isCff ? undefined : twins.length ? file.stream({}, glyphMap(characters)) : name('Identity'),
      }],
      ToUnicode: file.stream({}, characterMap(characters)),
    }, this.ref);
  }

  // The first of a row of codes, and the widths from there on.
  #widths(characters: readonly Coded[]): PdfValue {
    const widths: (number | number[])[] = [];
    let row: number[] = [];
    for (const [i, [code, { glyph }]] of characters.entries()) {
      if (code !== characters[i - 1]?.[0]! + 1) widths.push(code, row = []);
      row.push(this.width(glyph));
    }
    return raw(`[${widths.map((value) => (typeof value === 'number' ? value : `[${value.map(number).join(' ')}]`)).join(' ')}]`);
  }
}

interface Character {
  readonly glyph: number;
  readonly text: string;                     // empty for what is a part of the letter before it
}
type Coded = readonly [code: number, character: Character];

// The glyph of each code from 0 on, two bytes for one.
function glyphMap(characters: readonly Coded[]): Uint8Array {
  const map = new Uint8Array(2 * (characters.at(-1)![0] + 1));
  for (const [code, { glyph }] of characters) map.set([glyph >> 8, glyph & 255], 2 * code);
  return map;
}

function characterMap(characters: readonly Coded[]): string {
  const lines = characters.map(([code, { text }]) => `<${hex(code)}> <${utf16(text || NOTHING)}>`);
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
