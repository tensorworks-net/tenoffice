// What DrawingML says about a font wherever it names one (CT_TextFont, 21.1.2.3.7): its look in ten numbers, its family
// and pitch, and the characters it is for. The document keeps that once for each font, in `fonts`.
import type { FontInfo } from '../../document/document.ts';
import { xml, type XmlElement } from '../../package/xml.ts';
import type { ReadContext, WriteContext } from './context.ts';

const PITCHES = ['default', 'fixed', 'variable'] as const, FAMILIES = ['auto', 'roman', 'swiss', 'modern', 'script', 'decorative'] as const;
const hexadecimal = (byte: number): string => (byte & 0xff).toString(16).padStart(2, '0').toUpperCase();

// Numbers in `pitchFamily` and `charset` are signed bytes: -122 is 0x86, Chinese.
export function noteFont(element: XmlElement | undefined, { fonts }: Pick<ReadContext, 'fonts'>): void {
  const { typeface: name = '', panose, pitchFamily, charset } = element?.attributes ?? {};
  if (!fonts || !name || name.startsWith('+') || (panose ?? pitchFamily ?? charset) === undefined) return;
  const known = Object.hasOwn(fonts, name) ? fonts[name] : undefined, both = Number(pitchFamily);
  if (known && (known.panose || !panose)) return;
  fonts[name] = {
    ...known,
    ...(/^[\da-f]{20}$/i.test(panose ?? '') && { panose: panose!.toUpperCase() }),
    ...(charset && Number.isInteger(Number(charset)) && { charset: hexadecimal(Number(charset)) }),
    ...(pitchFamily && Number.isInteger(both) && { family: FAMILIES[(both >> 4) & 7] ?? 'auto', pitch: PITCHES[both & 3] ?? 'default' }),
  };
}

// Fonts of signs have to say so, or their characters are taken from another.
const SYMBOL_FONT = /^(symbol|webdings|wingdings( [23])?|marlett|zapf ?dingbats|mt extra)$/i;

export function writeFont(name: string, typeface: string, { fonts }: Pick<WriteContext, 'fonts'>): XmlElement {
  const { panose, family, pitch, charset }: FontInfo = fonts && Object.hasOwn(fonts, typeface) ? fonts[typeface]! : {};
  const isSymbol = SYMBOL_FONT.test(typeface), number = Number.parseInt(charset ?? '', 16);
  return xml(name, {
    typeface, panose,
    pitchFamily: family || pitch ? FAMILIES.indexOf(family ?? 'auto') * 16 + PITCHES.indexOf(pitch ?? 'default') : isSymbol ? 2 : undefined,
    charset: Number.isNaN(number) ? (isSymbol ? 2 : undefined) : number > 127 ? number - 256 : number,
  });
}
