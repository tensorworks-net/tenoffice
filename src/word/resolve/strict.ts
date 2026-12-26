// The setting by which Normal's size and alignment count in tables whatever the style of the table says.
import type { Settings, WordDocument } from '../model.ts';

export const STRICT = 'overrideTableStyleFontSizeAndJustification';

// For the reader of a format that has no such setting: asks for it where nothing depends on it, as no style of a table says
// a size or an alignment. Without it LibreOffice draws text in tables of docx files with 10 points where Normal has 11 or
// 12, in Word's own files too (table_4_4.docx, which is table_4_4.doc saved by Word).
export function strictIfSame(settings: Settings, styles: WordDocument['styles']): Settings {
  const looks = Object.values(styles).filter(({ type }) => type === 'table').flatMap((style) => [style, ...Object.values(style.conditions ?? {})]);
  if (looks.some(({ character, paragraph }) => character?.size !== undefined || paragraph?.align !== undefined)) return settings;
  return { ...settings, compatibility: { [STRICT]: '1', ...settings.compatibility } };
}
