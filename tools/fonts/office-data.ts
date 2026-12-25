// Writes src/core/fonts/office-data.ts: the measures of the fonts that come with Office and Windows, so that a document
// takes the same room where only a replacement is at hand. Only numbers are read from the fonts. Needs a computer that
// has them:
//
//   node tools/fonts/office-data.ts <font directory>...
import { readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { FontError, readFonts, type FontFile } from '../../src/core/fonts/font-file.ts';
import { WIDTH_CHARACTERS } from '../../src/core/fonts/office-fonts.ts';

// Fonts for which there is a free one with the same widths, and rare ones: only the height of their lines.
const HEIGHTS = `Calibri, Cambria, Cambria Math, Arial, Arial Narrow, Times New Roman, Courier New, Georgia, Segoe UI, Segoe UI Light, Segoe UI Semilight, Segoe UI Semibold,
Comic Sans MS, Century Gothic, Book Antiqua, Palatino Linotype, Bookman Old Style, Century Schoolbook, Monotype Corsiva, Agency FB, Baskerville Old Face, Berlin Sans FB, Cooper Black,
Lucida Sans Unicode, Lucida Handwriting, Lucida Calligraphy, MS Gothic, MS PGothic, MS Mincho, MS PMincho, Symbol, Wingdings, Wingdings 2, Wingdings 3, Webdings, Marlett, Segoe UI Symbol, Segoe UI Emoji,
Franklin Gothic Demi, Perpetua, Goudy Old Style, Bodoni MT, Bell MT, Californian FB, Lucida Sans, Lucida Bright, Bahnschrift, Segoe UI Black, Segoe Print, Segoe Script, Sylfaen, Ebrima, Gadugi, Nirmala UI, Leelawadee UI,
Copperplate Gothic Bold, Copperplate Gothic Light, Brush Script MT, Broadway, Ink Free`;

// Fonts for which there are only similar ones: their widths too.
const WIDTHS = `Aptos, Aptos Display, Aptos Narrow, Aptos Light, Aptos SemiBold, Calibri Light, Verdana, Tahoma, Trebuchet MS, Candara, Corbel, Constantia, Consolas, Arial Black, Impact, Microsoft Sans Serif, Franklin Gothic Book,
Franklin Gothic Medium, Garamond, Gill Sans MT, Tw Cen MT, Rockwell, Century, Lucida Console, Yu Gothic, Yu Gothic Light, Yu Mincho, Meiryo, Meiryo UI, MS UI Gothic, SimSun, NSimSun, SimHei, FangSong, KaiTi, DengXian, DengXian Light, Microsoft YaHei, Microsoft YaHei UI, Microsoft JhengHei, MingLiU, PMingLiU,
DFKai-SB, Malgun Gothic, Batang, Gulim, Dotum, Gungsuh, Traditional Arabic, Simplified Arabic, Arabic Typesetting, Sakkal Majalla, David, Miriam, FrankRuehl, Gisha, Aharoni, Angsana New, Browallia New, Cordia New, Mangal, Myanmar Text`;

const list = (names: string): string[] => names.split(',').map((name) => name.trim());
const directories = process.argv.slice(2);
if (!directories.length) throw new Error('Say where the fonts are');

const found = new Map<string, (FontFile | undefined)[]>();   // by family, then regular, bold, italic, both
const add = (family: string, font: FontFile): void => {
  const { bold, italic } = font.measures, styles = found.get(family.toLowerCase()) ?? [];
  found.set(family.toLowerCase(), styles);
  styles[(bold ? 1 : 0) + (italic ? 2 : 0)] ??= font;
};
// Families by their newer names come last: Arial Narrow calls itself a narrow Arial there.
const wider: (() => void)[] = [];
for (const directory of directories) {
  for (const name of readdirSync(directory, { recursive: true, encoding: 'utf8' })) {
    if (!/\.(ttf|ttc|otf)$/i.test(name)) continue;
    try {
      for (const font of readFonts(readFileSync(join(directory, name)))) {
        const { names: { family, typographicFamily }, measures: { weight } } = font;
        add(family, font);
        if (weight === 400 || weight === 700) wider.push(() => add(typographicFamily, font));
      }
    } catch (error) {
      if (!(error instanceof FontError)) throw error;
    }
  }
}
for (const addWider of wider) addWider();

const DIGITS = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-_';
const heights = ({ measures: m }: FontFile): string =>
  [m.ascent, m.descent, m.lineGap, m.underlinePosition, m.underlineThickness, m.strikePosition, m.xHeight, m.capHeight]
  .map((value) => Math.round((value * 10000) / m.unitsPerEm)).join(' ') + (m.eastAsian ? ' E' : '');
function widths(font: FontFile): string {
  const of = (char: string): number => { const glyph = font.glyph(char.codePointAt(0)!);
    return glyph ? Math.min(4095, Math.round((font.advance(glyph) * 2048) / font.measures.unitsPerEm)) : 0; };
  const values = [...WIDTH_CHARACTERS].map(of), same = values.every((value) => value === values[0]);
  return (same ? values.slice(0, 1) : values).map((value) => DIGITS[value >> 6]! + DIGITS[value & 63]!).join('');
}

const lines: string[] = [], missing: string[] = [];
for (const [names, withWidths] of [[list(HEIGHTS), false], [list(WIDTHS), true]] as const) {
  for (const name of names) {
    const styles = found.get(name.toLowerCase()), regular = styles?.[0] ?? styles?.find(Boolean);
    if (!styles || !regular) { missing.push(name); continue; }
    const parts = [regular, styles[1], styles[2],
      styles[3]].map((font) => (font ? `${heights(font)}|${withWidths ? widths(font) : ''}` : ''));
    const [first] = parts, height = first!.split('|')[0]!;
    // the same height is said once
    const short = parts.map((part, i) => (!i ? part : part.startsWith(`${height}|`) ? part.slice(height.length) : part));
    while (short.length > 1 && (short.at(-1) === '' || short.at(-1) === '|')) short.pop();
    lines.push(`  ${JSON.stringify(name.toLowerCase()).replaceAll('"', "'")}: '${short.join('/')}',`);
  }
}
writeFileSync(join(import.meta.dirname, '../../src/core/fonts/office-data.ts'), `// GENERATED by tools/fonts/office-data.ts. Do not edit.
//
// For each font, for regular/bold/italic/both: ascent, descent, line gap, underline position and thickness, strike
// position, x-height and capital height in 1/10000 of the size, an E for those of East Asia, then widths of characters. See office-fonts.ts.
export const OFFICE_DATA: Readonly<Record<string, string>> = {
${lines.join('\n')}
};
`);
console.log(`${lines.length} fonts, ${lines.join('\n').length} bytes; not found: ${missing.join(', ')}`);
