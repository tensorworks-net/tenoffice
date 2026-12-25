// What DrawingML says about a font wherever it names one (CT_TextFont, 21.1.2.3.7): its look in ten numbers, its family
// and pitch, and the characters it is for. The document keeps that once for each font, in `fonts`.
import type { FontInfo } from '../../document/document.ts';
import { noteFont, readLook, writeLook } from '../../fonts/look.ts';
import { xml, type XmlElement } from '../../package/xml.ts';
import type { ReadContext, WriteContext } from './context.ts';
import { number } from './values.ts';

// Fonts of signs have to say so, or their characters are taken from another.
const SYMBOL_FONT = /^(symbol|webdings|wingdings( [23])?|marlett|zapf ?dingbats|mt extra)$/i;
const SYMBOLS = { pitchFamily: 2, charset: 2 };

export function noteFace(element: XmlElement | undefined, { fonts }: Pick<ReadContext, 'fonts'>): void {
  if (!fonts || !element) return;
  const { typeface = '', panose = '', pitchFamily, charset } = element.attributes, isKnown = /^[\da-f]{20}$/i.test(panose) && !/^0+$/.test(panose);
  if (SYMBOL_FONT.test(typeface) && !isKnown && number(pitchFamily) === SYMBOLS.pitchFamily && number(charset) === SYMBOLS.charset) return;
  noteFont(fonts, typeface, { ...(isKnown && { panose: panose.toUpperCase() }), ...readLook(number(pitchFamily), number(charset)) });
}

export function writeFace(name: string, typeface: string, { fonts }: Pick<WriteContext, 'fonts'>): XmlElement {
  const info: FontInfo | undefined = fonts && Object.hasOwn(fonts, typeface) ? fonts[typeface] : undefined;
  if (!info) return xml(name, { typeface, ...(SYMBOL_FONT.test(typeface) && SYMBOLS) });
  const { pitchFamily, charset } = writeLook(info);
  return xml(name, {
    typeface, panose: info.panose, pitchFamily: pitchFamily || undefined,
    charset: charset === 1 ? undefined : charset > 127 ? charset - 256 : charset, // a signed byte: -122 is 0x86, Chinese
  });
}
