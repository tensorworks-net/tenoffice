// What PDF/A asks for besides (ISO 19005-2): to say what the colors of the device are, here those of sRGB.
import { name, type PdfDictionary, type PdfFile } from './file.ts';

export type ArchiveLevel = 'a' | 'b' | 'u';

export function outputIntent(file: PdfFile): PdfDictionary {
  return {
    Type: name('OutputIntent'), S: name('GTS_PDFA1'), OutputConditionIdentifier: 'sRGB', Info: 'sRGB IEC61966-2.1',
    DestOutputProfile: file.stream({ N: 3, Alternate: name('DeviceRGB') }, rgbProfile('sRGB', SRGB, SRGB_CURVE)),
  };
}

type Triple = readonly [number, number, number];

// How red, green and blue look, as XYZ by the light of D50; and how bright a value is (IEC 61966-2-1).
export const SRGB: readonly [red: Triple, green: Triple, blue: Triple] = [[0.43607, 0.22249, 0.01392], [0.38515, 0.71687, 0.09708], [0.14307, 0.06061, 0.7141]];
const SRGB_CURVE = [2.4, 1 / 1.055, 0.055 / 1.055, 1 / 12.92, 0.04045];
const D50: Triple = [0.9642, 1, 0.8249];
const FROM_D65 = [1.04788, 0.02292, -0.05022, 0.02959, 0.99048, -0.01707, -0.00925, 0.01508, 0.75168]; // how eyes adapt

// The smallest profile of a screen that there is (ICC.1:2004-10): three colors and one curve, as a gamma or with a straight
// piece for what is dark.
export function rgbProfile(title: string, colors: readonly Triple[], curve: readonly number[]): Uint8Array<ArrayBuffer> {
  const gamma = [...signature('para'), ...uint16(curve.length === 1 ? 0 : 3), ...uint16(0), ...curve.flatMap(fixed)];
  const tags: [string, number[]][] = [
    ['desc', localized(title)], ['cprt', localized('No copyright')], ['wtpt', xyz(D50)], ['chad', [...signature('sf32'), ...FROM_D65.flatMap(fixed)]],
    ...colors.map((color, i): [string, number[]] => [`${'rgb'[i]}XYZ`, xyz(color)]), ...['r', 'g', 'b'].map((color): [string, number[]] => [`${color}TRC`, gamma]),
  ];
  const table: number[] = [...uint32(tags.length)], data: number[] = [], start = 128 + 4 + 12 * tags.length;
  for (const [tag, content] of tags) {
    table.push(...latin(tag), ...uint32(start + data.length), ...uint32(content.length));
    data.push(...content, ...Array.from({ length: -content.length & 3 }, () => 0));
  }
  const header = [
    ...uint32(start + data.length), ...uint32(0), 4, 0x20, 0, 0, ...latin('mntrRGB XYZ '), ...[2026, 1, 1, 0, 0, 0].flatMap(uint16), ...latin('acsp'),
    ...Array.from({ length: 28 }, () => 0), ...D50.flatMap(fixed),
  ];
  return Uint8Array.from([...header, ...Array.from({ length: 128 - header.length }, () => 0), ...table, ...data]);
}

const uint16 = (value: number): number[] => [value >> 8 & 255, value & 255];
const uint32 = (value: number): number[] => [...uint16(value >>> 16), ...uint16(value & 0xffff)];
const fixed = (value: number): number[] => uint32(Math.round(value * 65536) >>> 0);
const latin = (text: string): number[] => Array.from(text, (character) => character.charCodeAt(0));
const signature = (type: string): number[] => [...latin(type), 0, 0, 0, 0];
const xyz = (color: Triple): number[] => [...signature('XYZ '), ...color.flatMap(fixed)];
const localized = (text: string): number[] =>
  [...signature('mluc'), ...uint32(1), ...uint32(12), ...latin('enUS'), ...uint32(2 * text.length), ...uint32(28), ...latin(text).flatMap(uint16)];
