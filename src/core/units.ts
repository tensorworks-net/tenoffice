// Every length in this library's models and layouts is in points (1/72 inch), a plain number. These convert the
// units files use. Each `from` gives a whole number of its unit, so a length read from a file is written back exactly.
import { entryOf } from './entries.ts';

export const POINTS_PER_INCH = 72;

export const twips = (value: number): number => value / 20;          // Word: twentieths of a point
// Word has no longer ones than 22 inches. Beyond 32,767 it takes them for negative ones: what was to be far to the right is far to the left.
const LONGEST = 31680;
export const fromTwips = (points: number): number => Math.max(-LONGEST, Math.min(LONGEST, Math.round(points * 20)));

export const emu = (value: number): number => value / 12700;         // DrawingML: English metric units
export const fromEmu = (points: number): number => Math.round(points * 12700);

export const himetric = (value: number): number => (value * 72) / 2540; // OLE, metafiles: hundredths of a millimeter
export const pixels = (value: number): number => value * 0.75;       // CSS pixels, 96 to the inch
export const fromPixels = (points: number): number => points / 0.75;

const LENGTH = /^\s*([+-]?(?:\d+(?:\.\d*)?|\.\d+)(?:e[+-]?\d+)?)\s*(pt|in|cm|mm|pc|pi|px|inch|q|(?!\s))\s*$/i;
const UNIT: Readonly<Record<string, number>> = {
  pt: 1, in: 72, inch: 72, cm: 72 / 2.54, mm: 72 / 25.4, pc: 12, pi: 12, px: 0.75, q: 72 / 101.6,
};

// A length with its unit as text ("2.5cm"), as OpenDocument, VML and strict OOXML write them.
export function parseLength(text: string | undefined, defaultUnit = 'pt'): number | undefined {
  const match = text === undefined ? null : LENGTH.exec(text);
  return match ? Number(match[1]) * entryOf(UNIT, (match[2] || defaultUnit).toLowerCase())! : undefined;
}
