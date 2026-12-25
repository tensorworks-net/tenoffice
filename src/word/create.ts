// New documents, as Word makes them today, and what is left out when only some of a document is given.
import type { Block, RichText } from '../core/text/text.ts';
import { richText } from '../core/text/text.ts';
import { OFFICE_THEME } from '../core/drawing/office-theme.ts';
import type { Theme } from '../core/drawing/theme.ts';
import { TEMPLATE_STYLES } from './built-in.ts';
import type { SectionProps, Settings, WordDocument } from './model.ts';

// Office's theme since 2023.
export const WORD_THEME: Theme = {
  ...OFFICE_THEME,
  colors: {
    dk1: { system: 'windowText', rgb: '000000' }, lt1: { system: 'window', rgb: 'FFFFFF' }, dk2: { rgb: '0E2841' }, lt2: { rgb: 'E8E8E8' },
    accent1: { rgb: '156082' }, accent2: { rgb: 'E97132' }, accent3: { rgb: '196B24' }, accent4: { rgb: '0F9ED5' }, accent5: { rgb: 'A02B93' }, accent6: { rgb: '4EA72E' },
    hlink: { rgb: '467886' }, folHlink: { rgb: '96607D' },
  },
  major: { latin: 'Aptos Display', eastAsian: '', complex: '' },
  minor: { latin: 'Aptos', eastAsian: '', complex: '' },
};

// A letter page with an inch around the text, and A4 for the rest of the world.
export const LETTER: SectionProps = {
  width: 612, height: 792, marginTop: 72, marginBottom: 72, marginLeft: 72, marginRight: 72, headerDistance: 36, footerDistance: 36, columns: { count: 1, gap: 36 },
};
export const A4: SectionProps = { ...LETTER, width: 595.3, height: 841.9 };

const SETTINGS: Settings = {
  zoom: 1, defaultTabSize: 36, characterSpacing: 'none', themeLanguages: { latin: 'en-US' }, decimalSymbol: '.', listSeparator: ',',
  compatibility: {
    compatibilityMode: '15', overrideTableStyleFontSizeAndJustification: '1', enableOpenTypeFeatures: '1', doNotFlipMirrorIndents: '1', differentiateMultirowTableHeaders: '1',
    useWord2013TrackBottomHyphenation: '0',
  },
};

// What the present Word takes a text to look like unless something says otherwise, also in files that do not say.
export const WORD_DEFAULTS: WordDocument['defaults'] = {
  character: {
    font: { latin: '+mn-lt', other: '+mn-lt', eastAsian: '+mn-lt', complex: '+mn-cs' }, size: 12, sizeComplex: 12, kerning: 1, language: 'en-US', languageEastAsian: 'en-US', languageComplex: 'ar-SA',
    ligatures: 'standardContextual',
  },
  paragraph: { spaceAfter: 8, lineSpacing: { multiple: 278 / 240 } },
};

// Text is one paragraph to a line. `parts` replaces whatever else of the document.
export function createDocument(content: string | readonly Block[] | RichText = '', parts: Partial<Omit<WordDocument, 'kind' | 'body'>> = {}): WordDocument {
  return {
    kind: 'word',
    body: typeof content === 'object' && 'blocks' in content ? content : richText(content),
    section: LETTER,
    headers: {},
    styles: TEMPLATE_STYLES,
    defaults: WORD_DEFAULTS,
    listDefinitions: {},
    lists: {},
    comments: {},
    settings: SETTINGS,
    theme: WORD_THEME,
    media: {},
    properties: {},
    ...parts,
  };
}
