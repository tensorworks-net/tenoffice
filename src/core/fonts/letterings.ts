// The scripts beside Latin whose letters are as wide in the fonts of Office as office-letters.ts knows.
export const LETTERINGS = ['hebrew', 'arabic', 'thai'] as const;
export type Lettering = (typeof LETTERINGS)[number];

const SEGMENTS = /([\u0590-\u05ff]+|[\u0600-\u06ff\u200c\u200d]+|[\u0e00-\u0e7f]+|[\u1100-\u11ff\u3131-\u318e\uac00-\ud7a3]+)/;
const SOME = /[\u0590-\u06ff\u0e00-\u0e7f\u1100-\u11ff\u3131-\u318e\uac00-\ud7a3]/;
export const hasLetters = (text: string): boolean => SOME.test(text);

// PowerPoint gives Hangul one square per syllable even in a Western font. Windows often supplies Malgun Gothic,
// where a replacement such as Noto Sans CJK KR would give the syllables only 92% of the size.
export const hangulWidth = (text: string): number | undefined => /^[\u1100-\u11ff\u3131-\u318e\uac00-\ud7a3]+$/.test(text) ? text.normalize('NFC').length : undefined;

// Wine's Tahoma has the same family name as the Windows face and very similar Latin advances,
// but the bold kerning differs. Thai and Hebrew come from another font, also in the web font pack.
export const partialTahoma = (family: string, file: { glyph(code: number): number } | undefined): boolean =>
  family.toLowerCase() === 'tahoma' && !!file && !file.glyph(0x0e01);

interface Widths { width(text: string): number | undefined }

// The width of a text with such letters in it, the rest of it measured otherwise.
export const widthWith = (letters: Widths, text: string, other: (part: string) => number): number =>
  text.split(SEGMENTS).reduce((sum, part) => sum + (part ? letters.width(part) ?? other(part) : 0), 0);
