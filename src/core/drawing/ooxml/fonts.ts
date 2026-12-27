// What DrawingML says about a font wherever it names one (CT_TextFont, 21.1.2.3.7): its look in ten numbers, its family
// and pitch, and the characters it is for. Applications lay text out by it, so it stays with the place that said it, and
// a place that said nothing goes on saying nothing. `fonts` of the document has it once more for each font, to find
// another one by.
import { noteFont, readLook, writeLook } from '../../fonts/look.ts';
import type { FontInfo } from '../../document/document.ts';
import { xml, type XmlElement } from '../../package/xml.ts';
import type { FontLook } from '../../text/properties.ts';
import type { ReadContext } from './context.ts';
import { number } from './values.ts';

// Fonts of signs have to say so, or their characters are taken from another.
const SYMBOL_FONT = /^(symbol|webdings|wingdings( [23])?|marlett|zapf ?dingbats|mt extra)$/i;
const SYMBOLS = { pitchFamily: 2, charset: 2 };

// The look that this place gives the font; undefined if it is what `writeFace` writes without one.
export function readFace(element: XmlElement | undefined, { fonts }: Pick<ReadContext, 'fonts'>): FontLook | undefined {
  if (!element) return undefined;
  const { typeface: name = '', panose, pitchFamily: look, charset: characters } = element.attributes;
  const isSymbol = SYMBOL_FONT.test(name);
  // The family in the high nibble runs from 0 through 5. Only the charset may be negative.
  const code = number(look), charset = number(characters);
  const pitchFamily = code !== undefined && Number.isInteger(code) && code >= 0 && code < 0x60 ? code : undefined;
  if (isSymbol && !panose && pitchFamily === SYMBOLS.pitchFamily && charset === SYMBOLS.charset) return undefined;
  const isKnown = panose !== undefined && /^[\da-f]{20}$/i.test(panose) && !/^0+$/.test(panose);
  if (fonts) noteFont(fonts, name, { ...(isKnown && { panose: panose.toUpperCase() }), ...readLook(pitchFamily, charset) });
  if (!panose && pitchFamily === undefined && charset === undefined) return isSymbol ? { name } : undefined;
  return {
    name, ...(panose && { panose }), ...(pitchFamily !== undefined && { pitchFamily }),
    ...(charset !== undefined && { charset }),
  };
}

export function writeFace(element: string, typeface: string, look?: FontLook): XmlElement {
  if (look?.name !== typeface) return xml(element, { typeface, ...(SYMBOL_FONT.test(typeface) && SYMBOLS) }); // the font was changed since
  return xml(element, { typeface, panose: look.panose, pitchFamily: look.pitchFamily, charset: look.charset });
}

// For a font of which only the document speaks.
export function lookFrom(name: string, info: FontInfo): FontLook {
  const { pitchFamily, charset } = writeLook(info);
  return {
    name, ...(info.panose && { panose: info.panose }), ...(pitchFamily && { pitchFamily }),
    ...(charset !== 1 && { charset: charset > 127 ? charset - 256 : charset }), // a signed byte: -122 is 0x86, Chinese
  };
}
