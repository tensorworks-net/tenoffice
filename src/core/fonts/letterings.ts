// The scripts beside Latin whose letters are as wide in the fonts of Office as office-letters.ts knows.
export const LETTERINGS = ['hebrew', 'arabic', 'thai'] as const;
export type Lettering = (typeof LETTERINGS)[number];

const SEGMENTS = /([\u0590-\u05ff]+|[\u0600-\u06ff\u200c\u200d]+|[\u0e00-\u0e7f]+)/;
const SOME = /[\u0590-\u06ff\u0e00-\u0e7f]/;
export const hasLetters = (text: string): boolean => SOME.test(text);

interface Widths { width(text: string): number | undefined }

// The width of a text with such letters in it, the rest of it measured otherwise.
export const widthWith = (letters: Widths, text: string, other: (part: string) => number): number =>
  text.split(SEGMENTS).reduce((sum, part) => sum + (part ? letters.width(part) ?? other(part) : 0), 0);
