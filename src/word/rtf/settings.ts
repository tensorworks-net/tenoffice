// What the control words at the start of a file say about the document as a whole.
import { entryOf } from '../../core/entries.ts';
import { scriptOfName } from '../../core/fonts/east-asian.ts';
import { languageId, languageTag } from '../../core/text/languages.ts';
import { isParagraph } from '../../core/text/text.ts';
import type { SectionProps, Settings, WordDocument } from '../model.ts';
import { flag, measure, reading, twipsOf, wordsOf, writeProps, type Codec, type Mutable, type ReadWord } from './codec.ts';
import { compatibility, compatibilityOf, type RawCompatibility } from './compatibility.ts';
import type { Font, WriteContext } from './context.ts';
import { escapeRtf } from './output.ts';
import { noteWords, PAGE_BORDERS, RTF_PAGE, type RawSection } from './section.ts';

// The page and what goes with it, which every \sectd goes back to, and the settings.
export interface RawDocument extends Partial<Settings>, RawCompatibility {
  readonly compatibility?: Settings['compatibility'];
  readonly page: RawSection;
  readonly ansiCodepage?: number;
  readonly defaultFont?: number;           // \deff
  readonly defaultLanguage?: number;
  readonly defaultEastAsian?: number;
  readonly widowControl?: boolean;         // of paragraphs that say nothing
  readonly notesAtEnd?: boolean;           // \fet2: \footnote is for endnotes
  readonly tableStyle?: number;
  readonly password?: string;              // how it is checked, for the protection
}
type Raw = Mutable<RawDocument>;

const page = (key: 'width' | 'height' | 'marginLeft' | 'marginRight' | 'marginTop' | 'marginBottom' | 'gutter', word: string): Codec<RawDocument> =>
  reading<RawDocument>({ [word]: (props, value = 0) => { props.page = { ...props.page, [key]: value / 20 }; } });
const hyphenation = (key: 'auto' | 'caps' | 'zone' | 'consecutive', word: string, read: (value: number | undefined) => number | boolean, write: (value: number | boolean) => string): Codec<RawDocument> => ({
  words: { [word]: (props, value) => { props.hyphenation = { ...props.hyphenation, [key]: read(value) }; } },
  write: ({ hyphenation: now }) => (now?.[key] === undefined ? '' : `\\${word}${write(now[key])}`),
});
const isOn = (value: number | undefined): boolean => value !== 0;

type Protection = NonNullable<Settings['protection']>;
const PROTECTIONS: Readonly<Record<string, Protection['type']>> = { readprot: 'readOnly', annotprot: 'comments', revprot: 'trackedChanges', formprot: 'forms' };

const themeLanguage = (key: keyof NonNullable<Settings['themeLanguages']>, word: string): Codec<RawDocument> => ({
  words: { [word]: (props, value = 0) => { const tag = value ? languageTag(value) : undefined; if (tag) props.themeLanguages = { ...props.themeLanguages, [key]: tag }; } },
  write: ({ themeLanguages }) => { const id = themeLanguages?.[key] === undefined ? undefined : languageId(themeLanguages[key]); return id === undefined ? '' : `\\${word}${id}`; },
});

const CODECS: readonly Codec<RawDocument>[] = [
  reading<RawDocument>({
    ansicpg: (props, value) => { if (value) props.ansiCodepage = value; },
    mac: (props) => { props.ansiCodepage ??= 10000; }, pc: (props) => { props.ansiCodepage ??= 437; }, pca: (props) => { props.ansiCodepage ??= 850; }, ansi: () => {},
    deff: (props, value) => { props.defaultFont = value; }, deflang: (props, value) => { props.defaultLanguage = value; }, deflangfe: (props, value) => { props.defaultEastAsian = value; },
    fet: (props, value) => { props.notesAtEnd = value === 1; }, tsd: (props, value) => { props.tableStyle = value; },
    landscape: (props) => { props.page = { ...props.page, landscape: true }; }, rtlgutter: (props) => { props.page = { ...props.page, gutterSide: 'right' }; },
    psz: (props, value) => { if (value) props.page = { ...props.page, paper: value }; },
    pgnstart: (props, value) => { props.page = { ...props.page, firstPage: value ?? 1, ...(value !== 1 && { restart: true }) }; },
    rtldoc: (props) => { props.page = { ...props.page, rtl: true }; }, vertdoc: (props) => { props.page = { ...props.page, direction: 'down' }; },
    linestart: () => {},
  }),
  page('width', 'paperw'), page('height', 'paperh'), page('marginLeft', 'margl'), page('marginRight', 'margr'), page('marginTop', 'margt'), page('marginBottom', 'margb'),
  page('gutter', 'gutter'),
  reading<RawDocument>({ widowctrl: (props) => { props.widowControl = true; } }),
  measure('defaultTabSize', 'deftab'),
  hyphenation('auto', 'hyphauto', isOn, (on) => (on ? '1' : '0')), hyphenation('caps', 'hyphcaps', isOn, (on) => (on ? '1' : '0')),
  hyphenation('zone', 'hyphhotz', (value = 0) => value / 20, (zone) => String(twipsOf(Number(zone)))), hyphenation('consecutive', 'hyphconsec', (value = 0) => value, String),
  flag('evenAndOddHeaders', 'facingp'), flag('mirrorMargins', 'margmirror'), flag('gutterAtTop', 'gutterprl'), flag('trackChanges', 'revisions'), flag('bookFold', 'bookfold'),
  { words: { viewscale: (props, value) => { if (value) props.zoom = value / 100; } }, write: ({ zoom }) => (zoom ? `\\viewscale${Math.round(zoom * 100)}` : '') },
  { words: { viewbksp: (props, value) => { if (value) props.showBackground = true; } }, write: ({ showBackground }) => (showBackground ? '\\viewbksp1' : '') },
  {
    words: {
      ...Object.fromEntries(Object.entries(PROTECTIONS).map(([word, type]): [string, ReadWord<RawDocument>] => [word, (props) => { props.protection = { type, enforced: true }; }])),
      allprot: (props) => { props.protection ??= { type: 'forms', enforced: true }; },
      enforceprot: (props, value) => { if (props.protection) props.protection = { type: props.protection.type, ...(value !== 0 && { enforced: true }) }; },
    },
    write: ({ protection }) => (protection ? `\\${Object.keys(PROTECTIONS).find((word) => entryOf(PROTECTIONS, word) === protection.type)}\\enforceprot${protection.enforced ? 1 : 0}` : ''),
  },
  {
    words: { jcompress: (props) => { props.characterSpacing = 'punctuation'; }, jexpand: (props) => { props.characterSpacing = 'none'; } },
    write: ({ characterSpacing }) => (!characterSpacing ? '' : characterSpacing === 'none' ? '\\jexpand' : '\\jcompress'),
  },
  { words: { ksulang: (props, value = 0) => { const language = languageTag(value); if (language) props.lineBreakRules = { ...props.lineBreakRules, language }; } },
    write: ({ lineBreakRules: { language, notAtStart, notAtEnd } = {} }) => `${language ? `\\ksulang${languageId(language) ?? 0}` : ''}${notAtStart ? `{\\*\\fchars ${escapeRtf(notAtStart)}}` : ''}${notAtEnd ? `{\\*\\lchars ${escapeRtf(notAtEnd)}}` : ''}`,
  },
  themeLanguage('latin', 'themelang'), themeLanguage('eastAsian', 'themelangfe'), themeLanguage('complex', 'themelangcs'),
  noteWords<RawDocument>('', { ftnbj: 'pageBottom', ftntj: 'beneathText', endnotes: 'sectionEnd', enddoc: 'documentEnd' }, 'start'),
  // Borders of the page may stand here as well.
  {
    words: Object.fromEntries(Object.entries(PAGE_BORDERS.words).map(([word, read]): [string, ReadWord<RawDocument>] => [word, (props, value, context) => {
      const page = { ...props.page };
      read(page, value, context);
      props.page = page;
    }])),
  },
  compatibility as Codec<RawDocument>,
];

export const DOCUMENT_WORDS: ReadonlyMap<string, ReadWord<RawDocument>> = wordsOf(CODECS);
export const NEW_DOCUMENT: RawDocument = { page: RTF_PAGE };

const ROMAN = 'lowerRoman';
const EAST_ASIAN_PAGES = new Set([932, 936, 949, 950, 1361]);
export const isEastAsian = (font: Font | undefined): boolean => font !== undefined && (EAST_ASIAN_PAGES.has(font.codepage) || scriptOfName(font.name) !== undefined);

// `styleFont`: the font for East Asian text that all styles begin with, if the file names one.
export function settingsOf(raw: Raw, hasEndnotes: boolean, styleFont?: Font): Settings {
  const {
    page: _, ansiCodepage: _1, defaultFont: _2, defaultLanguage: _3, defaultEastAsian: _4, widowControl: _5, notesAtEnd: _6, tableStyle: _7, defaultTabSize = 36, compatibility: flags, modern, styleFont: number, endnotes, password, protection, ...rest
  } = raw;
  const compatibility = compatibilityOf({ ...(flags && { compatibility: flags }), ...(modern && { modern }) }, number === undefined || isEastAsian(styleFont));
  // Numbers of endnotes are 1, 2, 3 in RTF if it says nothing, and i, ii, iii elsewhere.
  const { format = 'decimal', ...others } = endnotes ?? {}, said = { ...others, ...(format !== ROMAN && { format }) }, notes = (hasEndnotes || endnotes) && Object.keys(said).length ? { endnotes: said } : {};
  return { ...rest, ...(protection && { protection: { ...protection, ...(password && { extra: password }) } }), ...notes, defaultTabSize, compatibility, ...(number === undefined && compatibility.balanceSingleByteDoubleByteWidth === true && { averageBlanks: true }) };
}

// What the document says holds for sections that say nothing.
const allLandscape = ({ body }: WordDocument): boolean => body.blocks.every((block) => !isParagraph(block) || !block.props.section || (block.props.section as SectionProps).landscape);

export function writeSettings(document: WordDocument, context: WriteContext): string {
  const { settings, section } = document;
  const { width, height, marginLeft, marginRight, marginTop, marginBottom, gutter, landscape, gutterSide } = section;
  return `\\paperw${twipsOf(width)}\\paperh${twipsOf(height)}\\margl${twipsOf(marginLeft)}\\margr${twipsOf(marginRight)}\\margt${twipsOf(marginTop)}\\margb${twipsOf(marginBottom)}`
    + `${gutter ? `\\gutter${twipsOf(gutter)}` : ''}${landscape && allLandscape(document) ? '\\landscape' : ''}${gutterSide === 'right' ? '\\rtlgutter' : ''}`
    + writeProps<RawDocument>({ ...settings, endnotes: { format: ROMAN, ...settings.endnotes }, page: section }, CODECS, context);
}
