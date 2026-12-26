// What Word has where a file says nothing: small things that also those need that only read.
import { OFFICE_THEME_2023 } from '../core/drawing/office-theme.ts';
import type { CharacterProps } from '../core/text/properties.ts';
import type { ControlStart, ControlSymbol, WordDocument } from './model.ts';

export const WORD_THEME = OFFICE_THEME_2023; // of new documents

// What the present Word takes a text to look like unless something says otherwise, also in files that do not say.
export const WORD_DEFAULTS: WordDocument['defaults'] = {
  character: {
    font: { latin: '+mn-lt', other: '+mn-lt', eastAsian: '+mn-lt', complex: '+mn-cs' }, size: 12, sizeComplex: 12, kerning: 1, language: 'en-US', languageEastAsian: 'en-US', languageComplex: 'ar-SA',
    ligatures: 'standardContextual',
  },
  paragraph: { spaceAfter: 8, lineSpacing: { multiple: 278 / 240 } },
};

// The boxes of a checkbox.
export const CHECKED: ControlSymbol = { text: '\u2612', font: 'MS Gothic' }, UNCHECKED: ControlSymbol = { text: '\u2610', font: 'MS Gothic' };

// What a content control shows as long as nothing is in it.
const PROMPTS: Readonly<Partial<Record<ControlStart['kind'], string>>> = {
  dropdown: 'Choose an item.', comboBox: 'Choose an item.', date: 'Click or tap to enter a date.',
};
export const promptOf = (kind: ControlStart['kind']): string => PROMPTS[kind] ?? 'Click or tap here to enter text.';
export const symbolProps = ({ font }: ControlSymbol): CharacterProps => (font ? { font: { latin: font, other: font, eastAsian: font, hint: 'eastAsian' } } : {});
