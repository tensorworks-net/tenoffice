// Writes a document as Rich Text Format, and a piece of one for the clipboard. The text comes first, for only then it is
// known which fonts, colors, styles and lists it needs, which stand before it in the file.
import type { WriteOptions } from '../../core/document/document.ts';
import { equal } from '../../core/equal.ts';
import { OFFICE_THEME } from '../../core/drawing/office-theme.ts';
import { languageId } from '../../core/text/languages.ts';
import type { RichText } from '../../core/text/text.ts';
import type { WordDocument } from '../model.ts';
import { withPlainLevels } from '../resolve/levels.ts';
import { spreadNotes } from '../sections.ts';
import { tellLosses } from '../text/losses.ts';
import { characterChange, completeResolved, completeRun, paragraphDifference, PLAIN } from './absolute.ts';
import { writeCharacter } from './character.ts';
import { Numbers } from './numbers.ts';
import { escapeRtf, Output } from './output.ts';
import { writeParagraph } from './paragraph.ts';
import { writeSettings } from './settings.ts';
import { colorMapData, themeData } from './theme.ts';
import { DrawingWriter } from './write-drawings.ts';
import { writeInfo, writeLists, writeStyles, type Plain } from './write-header.ts';
import { writeMath, writeMathSettings } from './write-math.ts';
import { writeHash } from './protection.ts';
import { PLAIN_PARAGRAPH, TextWriter } from './write-text.ts';

export function write(given: WordDocument, { onWarning }: WriteOptions = {}): Uint8Array<ArrayBuffer> {
  const document = spreadNotes(given);
  tellLosses(document, onWarning, ['resolved', 'effects', 'openType', 'languages', 'tableTexts', 'hiddenRows', 'pageWords', 'controls', 'unknown', 'parts']);
  return writeFile(document, true, (writer) => writer.text(document.body, { section: document.section }));
}

// A selection. If its last paragraph is `open`, the mark was not selected, and whoever reads it goes on in the same line.
export function writeFragment(document: WordDocument, text: RichText): Uint8Array<ArrayBuffer> {
  return writeFile(document, false, (writer) => writer.text(text));
}

function writeFile(given: WordDocument, isWhole: boolean, writeBody: (writer: TextWriter) => void): Uint8Array<ArrayBuffer> {
  const document = withPlainLevels(given), numbers = new Numbers(document, isWhole), body = new Output(), drawings = new DrawingWriter(numbers), { settings, defaults, noteSeparators = {}, theme } = document;
  const normal = completeRun(defaults.character), name = normal.font?.latin ?? 'Times New Roman', { language, languageEastAsian } = normal;
  const plain: Plain = {
    character: { ...PLAIN, font: { latin: name, other: name }, ...(language && { language }), ...(languageEastAsian && { languageEastAsian }) },
    paragraph: PLAIN_PARAGRAPH,
  };
  const font = numbers.font(name);
  if (isWhole) for (const other in document.fonts) numbers.font(other);
  const writer = new TextWriter(body, numbers, plain.character, { drawing: drawings.write, math: (math, { out }) => writeMath(math, out, numbers) });
  writeBody(writer);

  const before = new Output();
  if (isWhole) {
    for (const [type, words] of [['footnote', ['ftnsep', 'ftnsepc', 'ftncn']], ['endnote', ['aftnsep', 'aftnsepc', 'aftncn']]] as const) {
      (['first', 'continued', 'notice'] as const).forEach((part, i) => {
        const text = noteSeparators[type]?.[part];
        if (!text) return;
        const own = new Output();
        own.add(`{\\*\\${words[i]} `);
        new TextWriter(own, numbers, plain.character, { drawing: () => {}, math: () => {} }).text(text);
        own.add('}\n');
        before.append(own);
      });
    }
    drawings.background(document, before);
  }
  const settingsWords = isWhole ? `${settings.math ? writeMathSettings(settings.math, numbers) : ''}${writeSettings(document, numbers)}\n` : '';
  // One word about space between scripts, so that it is known that the others were not forgotten.
  const paragraph = paragraphDifference(completeResolved(defaults.paragraph), plain.paragraph);
  const defaultsWords = `{\\*\\defchp ${writeCharacter(characterChange(normal, plain.character), numbers)}}{\\*\\defpap ${writeParagraph(paragraph, numbers)}${paragraph.autoSpaceLatin ? '' : '\\aspalpha0'}}`;
  const styles = writeStyles(numbers, plain, isWhole), lists = writeLists(numbers, isWhole);
  const pictures = new Output();
  if (lists.pictures.length) drawings.listPictures(lists.pictures, pictures);
  // Lists may bring styles with them.
  const sheet = lists.tables && !isWhole ? writeStyles(numbers, plain, false) : styles;

  const out = new Output(), languageWord = (word: string, tag: string | undefined): string => { const id = tag && languageId(tag); return id ? `\\${word}${id}` : ''; };
  // Without the font for East Asian text that styles begin with, Word widens blanks as it did of old (balanceOf in word/layout/paragraph.ts).
  // Text is compressed whatever font that is if none is named.
  const { compatibility: { balanceSingleByteDoubleByteWidth: balances }, characterSpacing = 'none', compressesAnyFont } = settings;
  const styleFont = balances === true || (characterSpacing !== 'none' && !compressesAnyFont) ? `\\stshfdbch${numbers.font(normal.font?.eastAsian ?? name)}` : '';
  out.add(`{\\rtf1\\ansi\\ansicpg1252\\uc1\\deff${font}${styleFont}${languageWord('deflang', language)}${languageWord('deflangfe', languageEastAsian)}\\widowctrl\n`);
  numbers.fontTable(out);
  out.add(`\n${numbers.colorTable()}\n${defaultsWords}\n${sheet}\n`);
  out.append(pictures);
  out.add(`${lists.tables}\n${numbers.authorTable()}${writer.editors.length ? `{\\*\\protusertbl${writer.editors.map((editor) => `{${escapeRtf(editor)}}`).join('')}}` : ''}`);
  if (isWhole) out.add(`{\\*\\generator Tenoffice;}${writeInfo(document.properties, settings.variables)}`);
  const password = isWhole && settings.protection?.extra ? writeHash(settings.protection.extra) : undefined;
  if (password) {
    out.add('{\\*\\passwordhash ');
    out.hex(password);
    out.add('}');
  }
  out.add(settingsWords);
  out.append(before);
  out.append(body);
  if (isWhole && (numbers.usesTheme || !equal(theme, OFFICE_THEME))) {
    out.add('{\\*\\themedata ');
    out.hex(themeData(theme, document.media));
    out.add('}');
    if (settings.colorMap) {
      out.add('{\\*\\colorschememapping ');
      out.hex(colorMapData(settings.colorMap));
      out.add('}');
    }
  }
  out.add('}\n');
  return out.take();
}
