// A font file in the PDF, with only the glyphs that are shown. They are called by their numbers in the font, two bytes
// each; `ToUnicode` says what text they stand for, which makes it possible to search and to copy (ISO 32000-1, 9.7).
import type { FontFace } from '../../fonts/fonts.ts';
import { crc32 } from '../../package/checksum.ts';
import { bytes, name, number, type PdfFile, type PdfValue, raw, type Ref, utf16 } from './file.ts';

const FIXED = 1, SYMBOLIC = 4, ITALIC = 64;  // flags of the descriptor
const COLOR_TABLES = ['COLR', 'CBDT', 'sbix', 'SVG '];
const MOST_AT_ONCE = 100;                    // characters in one block of a map

export class EmbeddedFont {
  readonly ref: Ref;
  readonly face: FontFace;
  readonly inColor: boolean;                 // emoji, which a font in a PDF cannot have
  readonly #scale: number;
  readonly #texts = new Map<number, string>(); // of each glyph that is used

  constructor(ref: Ref, face: FontFace) {
    this.ref = ref;
    this.face = face;
    this.inColor = COLOR_TABLES.some((tag) => face.table(tag));
    this.#scale = 1000 / face.measures.unitsPerEm;
  }

  // In thousandths of the size, as the file will have it.
  width(glyph: number): number {
    return Math.round(this.face.advance(glyph) * this.#scale * 100) / 100;
  }

  // Makes sure that the font has the glyph. Whether it stands for this text; the first that uses it decides.
  use(glyph: number, text: string): boolean {
    const known = this.#texts.get(glyph);
    if (known === undefined) this.#texts.set(glyph, text);
    return (known ?? text) === text;
  }

  // When all pages are made and it is known which glyphs there are.
  finish(file: PdfFile): void {
    const { kind, names, measures } = this.face, isCff = kind === 'cff';
    const glyphs = [...this.#texts.keys()].sort((a, b) => a - b);
    const data = this.face.subset(glyphs);
    // Six letters tell subsets of the same font apart.
    const mark = crc32(bytes(`${names.postscript} ${glyphs}`)).toString(26).padStart(6, '0').slice(-6).replace(/./g, (digit) => String.fromCharCode(65 + parseInt(digit, 26)));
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
        CIDSystemInfo: { Registry: 'Adobe', Ordering: 'Identity', Supplement: 0 },
        FontDescriptor: descriptor, W: this.#widths(glyphs), CIDToGIDMap: isCff ? undefined : name('Identity'),
      }],
      ToUnicode: file.stream({}, this.#characterMap(glyphs)),
    }, this.ref);
  }

  // The first of a row of glyphs, and the widths from there on.
  #widths(glyphs: readonly number[]): PdfValue {
    const widths: (number | number[])[] = [];
    let row: number[] = [];
    for (const [i, glyph] of glyphs.entries()) {
      if (glyph !== glyphs[i - 1]! + 1) widths.push(glyph, row = []);
      row.push(this.width(glyph));
    }
    return raw(`[${widths.map((value) => (typeof value === 'number' ? value : `[${value.map(number).join(' ')}]`)).join(' ')}]`);
  }

  #characterMap(glyphs: readonly number[]): string {
    const lines = glyphs.map((glyph) => `<${hex(glyph)}> <${utf16(this.#texts.get(glyph)!)}>`);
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
}

export const hex = (glyph: number): string => glyph.toString(16).padStart(4, '0');
