// How a font looks in one byte, and which characters it is for in another, as Windows has it (LOGFONT) and with it all
// formats of Office: the lowest two bits are the pitch, the upper four the family.
import type { FontInfo } from '../document/document.ts';
import { entryOf, setEntry } from '../entries.ts';

const PITCHES = ['default', 'fixed', 'variable'] as const;
const FAMILIES = ['auto', 'roman', 'swiss', 'modern', 'script', 'decorative'] as const;

// What says nothing is left out: "any pitch", "any family" and the charset "any" (1).
export function readLook(pitchFamily = 0, charset = 1): FontInfo {
  const pitch = PITCHES[pitchFamily & 3], family = FAMILIES[(pitchFamily >> 4) & 15], number = charset & 0xff;
  return {
    ...(number !== 1 && { charset: number.toString(16).padStart(2, '0').toUpperCase() }),
    ...(family && family !== 'auto' && { family }),
    ...(pitch && pitch !== 'default' && { pitch }),
  };
}

export function writeLook({ family = 'auto', pitch = 'default', charset = '' }: FontInfo): { readonly pitchFamily: number; readonly charset: number } {
  const number = Number.parseInt(charset, 16);
  return { pitchFamily: FAMILIES.indexOf(family) * 16 + PITCHES.indexOf(pitch), charset: number >= 0 && number < 256 ? number : 1 };
}

// Adds what is said about a font to a document's fonts. What was said first holds, for the same font is described many
// times over, and with less care the later it comes.
export function noteFont(fonts: Record<string, FontInfo>, name: string, info: FontInfo): void {
  if (!name || name.startsWith('+') || name === '__proto__' || !Object.keys(info).length) return;
  setEntry(fonts, name, Object.hasOwn(fonts, name) ? { ...info, ...entryOf(fonts, name) } : info);
}
