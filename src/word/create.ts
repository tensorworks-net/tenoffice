// New documents, as Word makes them today. What goes into them is in content.ts.
import { OFFICE_THEME } from '../core/drawing/office-theme.ts';
import type { Theme } from '../core/drawing/theme.ts';
import type { ParagraphProps } from '../core/text/properties.ts';
import { isEmpty, isParagraph, type RichText } from '../core/text/text.ts';
import { BUILT_IN_STYLES, bulletLevels, numberLevels, TEMPLATE_STYLES } from './built-in.ts';
import { textOf, type Blocks } from './content.ts';
import { sectionOf, type SectionProps, type Settings, type Style, type WordDocument } from './model.ts';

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

export interface NewDocument extends Partial<Omit<WordDocument, 'kind' | 'body' | 'settings'>> {
  readonly settings?: Partial<Settings>;
  readonly header?: Blocks;                // on every page, or on all but the first if the section says `firstPageDiffers`
  readonly footer?: Blocks;
  readonly language?: string;              // of the text: 'de-DE'
}

// A document with this content (see content.ts) that otherwise is like a new one in Word. What `parts` has replaces that,
// except that styles and lists which the content names, and Word brings along, need not be given.
export function createDocument(content: Blocks = '', { header, footer, language, settings, styles = TEMPLATE_STYLES, ...parts }: NewDocument = {}): WordDocument {
  const document: WordDocument = {
    kind: 'word',
    body: textOf(content),
    section: LETTER,
    headers: {},
    styles,
    defaults: language ? { ...WORD_DEFAULTS, character: { ...WORD_DEFAULTS.character, language } } : WORD_DEFAULTS,
    listDefinitions: {},
    lists: {},
    comments: {},
    settings: { ...SETTINGS, ...(language && localSettings(language)), ...settings },
    theme: WORD_THEME,
    media: {},
    properties: {},
    ...parts,
  };
  return withNamed(withMargins(document, { ...(header !== undefined && { headers: textOf(header) }), ...(footer !== undefined && { footers: textOf(footer) }) }));
}

function localSettings(language: string): Partial<Settings> {
  const decimalSymbol = new Intl.NumberFormat(language).formatToParts(0.5).find(({ type }) => type === 'decimal')!.value;
  return { themeLanguages: { latin: language }, decimalSymbol, listSeparator: decimalSymbol === ',' ? ';' : ',' };
}

// Puts headers and footers in. They belong to the first section, from which the others have them.
function withMargins(document: WordDocument, texts: { readonly headers?: RichText; readonly footers?: RichText }): WordDocument {
  const own = Object.fromEntries(Object.keys(texts).map((kind) => [kind, { default: kind }]));
  if (isEmpty(own)) return document;
  const { blocks } = document.body, first = blocks.findIndex((block) => isParagraph(block) && sectionOf(block.props)), last = blocks[first];
  const headers = { ...document.headers, ...texts };
  if (!isParagraph(last)) return { ...document, headers, section: { ...document.section, ...own } };
  return { ...document, headers, body: { blocks: blocks.with(first, { ...last, props: { ...last.props, section: { ...sectionOf(last.props), ...own } } }) } };
}

// Adds what the content names and the document does not have: Word's own styles, and the lists that content.ts makes.
function withNamed(document: WordDocument): WordDocument {
  const styles = { ...document.styles }, lists = { ...document.lists }, listDefinitions = { ...document.listDefinitions };
  const addStyle = (id: string | undefined): void => {
    const style = id === undefined || Object.hasOwn(styles, id) ? undefined : BUILT_IN_STYLES[id];
    if (!style) return;
    styles[id!] = style;
    for (const other of [style.basedOn, style.next, style.linked]) addStyle(other);
  };
  const addList = ({ id }: NonNullable<ParagraphProps['list']>): void => {
    const levels = id === 'bullets' ? bulletLevels : id.startsWith('numbers-') ? numberLevels : undefined;
    if (!levels || Object.hasOwn(lists, id)) return;
    lists[id] = { definition: id };
    listDefinitions[id] = { type: 'hybrid', levels: levels() };
  };
  const look = (value: unknown, key: string): void => {
    if (typeof value !== 'object' || value === null || ArrayBuffer.isView(value)) return;
    if (Array.isArray(value)) for (const item of value) look(item, key);
    else {
      const { style } = value as { readonly style?: unknown };
      if (typeof style === 'string') addStyle(style);
      if (key === 'list') addList(value as NonNullable<ParagraphProps['list']>);
      for (const [name, inner] of Object.entries(value)) look(inner, name);
    }
  };
  look([document.body, document.headers, document.comments], '');
  return { ...document, styles, lists, listDefinitions };
}

// Word's styles with changes and new ones: `styles: wordStyles({ Normal: { character: { size: 11 } }, Total: { character: { bold: true } } })`.
// What is new is a paragraph style based on Normal, unless it says something else.
export function wordStyles(changes: Readonly<Record<string, Partial<Style>>>): Record<string, Style> {
  const styles: Record<string, Style> = { ...TEMPLATE_STYLES };
  for (const [id, change] of Object.entries(changes)) {
    const own = BUILT_IN_STYLES[id] ?? { type: 'paragraph', name: id, basedOn: 'Normal', custom: true, quick: true }, linked = own.linked === undefined ? undefined : BUILT_IN_STYLES[own.linked];
    styles[id] = changed(own, change);
    if (linked && change.character) styles[own.linked!] = changed(linked, { character: change.character });
  }
  return styles;
}
const changed = (style: Style, change: Partial<Style>): Style => ({
  ...style, ...change, ...(change.character && { character: { ...style.character, ...change.character } }), ...(change.paragraph && { paragraph: { ...style.paragraph, ...change.paragraph } }),
});
