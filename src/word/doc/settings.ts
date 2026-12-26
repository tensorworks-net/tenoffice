// The document's settings ([MS-DOC] 2.7): one long record that grew with every version of Word, where most are single bits.
import { entryOf } from '../../core/entries.ts';
import type { NoteProps, Settings } from '../model.ts';
import { VERSION_2000 } from './fib.ts';
import { NOTE_RESTARTS } from './section.ts';
import type { Mutable } from './sprm.ts';
import { NUMBER_FORMATS } from './values.ts';

type Bits = readonly (readonly [byte: number, name: string, isOpposite?: true])[];
// Eight names a byte, from the lowest bit. '-': of no interest, '!': the bit means the opposite of the name.
const names = (byte: number, words: string): Bits => words.split(' ').flatMap((word, i) =>
  (word === '-' ? [] : [word[0] === '!' ? [byte * 8 + i, word.slice(1), true] as const : [byte * 8 + i, word] as const]));

// Flags of w:compat. The first 16 are repeated twice further on, for later versions.
const COMPATIBILITY: Bits = [
  ...names(8, 'noTabHangInd noSpaceRaiseLower suppressSpBfAfterPgBrk wrapTrailSpaces printColBlack noColumnBalance convMailMergeEsc suppressTopSpacing '
    + 'useSingleBorderforContiguousCells - showBreaksInFrames swapBordersFacingPages !doNotLeaveBackslashAlone !doNotExpandShiftReturn !ulTrailSpace '
    + '!balanceSingleByteDoubleByteWidth'),
  ...names(86, 'suppressSpacingAtTopOfPage spacingInWholePoints printBodyTextBeforeHeader noLeading !spaceForUL mwSmallCaps suppressTopSpacingWP '
    + 'truncateFontHeightsLikeWP6 subFontBySize lineWrapLikeWord6 doNotSuppressParagraphBorders noExtraLineSpacing suppressBottomSpacing wpSpaceWidth '
    + 'wpJustification usePrinterMetrics'),
  ...names(512, 'shapeLayoutLikeWW8 footnoteLayoutLikeWW8 doNotUseHTMLParagraphAutoSpacing !adjustLineHeightInTable forgetLastTabAlignment autoSpaceLikeWord95 '
    + 'alignTablesRowByRow layoutRawTableWidth layoutTableRowsApart useWord97LineBreakRules doNotBreakWrappedTables doNotSnapToGridInCell '
    + 'selectFldWithFirstOrLastChar applyBreakingRules doNotWrapTextWithPunct doNotUseEastAsianBreakRules useWord2002TableStyleRules growAutofit '
    + 'useNormalStyleForList doNotUseIndentAsNumberingTabStop useAltKinsokuLineBreakRules allowSpaceOfSameStyleInTable doNotSuppressIndentation '
    + 'doNotAutofitConstrainedTables autofitToFirstFixedWidthCell underlineTabInNumList displayHangulFixedWidth splitPgBreakAndParaMark '
    + 'doNotVertAlignCellWithSp doNotBreakConstrainedForcedTable doNotVertAlignInTxbx useAnsiKerningPairs cachedColBalance'),
];
// What a version of Word switches on in the documents of those before it, to show them as they did: up to which size of the
// record. So it is in all of its files.
const UPGRADES = ([
  [544, 'shapeLayoutLikeWW8 footnoteLayoutLikeWW8 doNotUseHTMLParagraphAutoSpacing forgetLastTabAlignment alignTablesRowByRow layoutRawTableWidth '
    + 'layoutTableRowsApart useWord97LineBreakRules'],
  [594, 'doNotBreakWrappedTables doNotSnapToGridInCell selectFldWithFirstOrLastChar doNotWrapTextWithPunct doNotUseEastAsianBreakRules'],
  [616, 'useWord2002TableStyleRules growAutofit'],
  [674, 'useNormalStyleForList doNotUseIndentAsNumberingTabStop useAltKinsokuLineBreakRules allowSpaceOfSameStyleInTable doNotSuppressIndentation '
    + 'doNotAutofitConstrainedTables autofitToFirstFixedWidthCell displayHangulFixedWidth splitPgBreakAndParaMark doNotVertAlignCellWithSp '
    + 'doNotBreakConstrainedForcedTable doNotVertAlignInTxbx useAnsiKerningPairs cachedColBalance'],
] as const).map(([before, words]): readonly [number, readonly string[]] => [before, words.split(' ')]);
// Those that have no place in the model: they are kept as elements of w:settings.
const OTHERS: Bits = [
  ...names(4, '- - - - - - - - hideSpellingErrors hideGrammaticalErrors - - - - linkStyles - - - - - - - - - - - - - - - - embedTrueTypeFonts'),
  ...names(54, '- - - - - - - - - - printFormsData saveFormsData !doNotShadeFormData'),
  ...names(90, '!noPunctuationKerning'),
  ...names(542, 'doNotDisplayPageBoundaries - - - - - - removePersonalInformation'),
  ...names(548, '!embedSystemFonts - - !doNotEmbedSmartTags - - - bookFoldRevPrinting'),
  ...names(598, '- - removeDateAndTime'),
];
const EVEN_AND_ODD = 0, AUTO_HYPHENATION = 4 * 8 + 12, HYPHENATE_CAPS = 4 * 8 + 11, TRACK = 4 * 8 + 15, LOCK_COMMENTS = 4 * 8 + 20, MIRROR = 4 * 8 + 21, FORMS = 4 * 8 + 25;
// Whether tracked changes are shown, on the screen and in print. That they are not is kept as an element, too.
const SHOW_CHANGES = 4 * 8 + 27, PRINT_CHANGES = 4 * 8 + 28, WITHOUT_CHANGES = '<w:revisionView w:markup="0"/>', IS_WITHOUT_CHANGES = /<w:revisionView\b[^<>]*\bw:markup="(?:0|false|off)"/;
const LOCK_TRACKING = 4 * 8 + 30, GUTTER_AT_TOP = 82 * 8 + 15, BOOK_FOLD = 548 * 8 + 6, COMMENTS_ARE_READ_ONLY = 594 * 8, ENFORCED = 598 * 8 + 3, BACKGROUND = 598 * 8 + 7;
const TYPOGRAPHY = 90, NOTE_FORMATS = 492, SIZE_2007 = 674, SIZE_2003 = 616, SIZE_2000 = 544, SIZE_97 = 500;

const POSITIONS = ['sectionEnd', 'pageBottom', 'beneathText'] as const, SPACINGS = ['none', 'punctuation', 'punctuationAndKana'] as const;
const LANGUAGES = [undefined, 'ja-JP', 'zh-CN', 'ko-KR', 'zh-TW'] as const, PROTECTIONS = ['trackedChanges', 'comments', 'forms', 'readOnly'] as const;

export function readSettings(source: Uint8Array | undefined, version: number, latentStyles?: string): Settings {
  // Shorter ones are older: what they do not have is off.
  const data = new Uint8Array(1024), size = source?.length ?? 0;
  data.set((source ?? data).subarray(0, 1024));
  const view = new DataView(data.buffer), word = (at: number): number => view.getUint16(at, true);
  const bit = (at: number): boolean => ((data[at >> 3]! >> (at & 7)) & 1) !== 0;
  const isOn = (list: Bits): string[] => list.filter(([at, , isOpposite]) => at >> 3 < size && (size >= SIZE_97 || at < 128) && bit(at) !== (isOpposite ?? false)).map(([, name]) => name);

  const settings: Mutable<Settings> = {
    defaultTabSize: word(10) / 20 || 36,
    compatibility: Object.fromEntries([
      ...isOn(COMPATIBILITY).filter((name) => size >= SIZE_2000 || name !== 'adjustLineHeightInTable'), ...UPGRADES.flatMap(([before, own]) => (size < before ? own : [])),
      'useFELayout',                       // only docx has to ask for East Asian text to be set as such
    ].map((name) => [name, true])),
  };
  const on = { evenAndOddHeaders: bit(EVEN_AND_ODD), mirrorMargins: bit(MIRROR), gutterAtTop: bit(GUTTER_AT_TOP), trackChanges: bit(TRACK), bookFold: bit(BOOK_FOLD), showBackground: bit(BACKGROUND) };
  for (const [key, value] of Object.entries(on) as [keyof typeof on, boolean][]) if (value) settings[key] = true;
  const zoom = (word(82) >> 3) & 0x1ff;
  if (zoom >= 10 && zoom <= 500 && zoom !== 100) settings.zoom = zoom / 100;
  const zone = word(14) / 20, consecutive = word(16);
  const hyphenation = { ...(bit(AUTO_HYPHENATION) && { auto: true }), ...(zone && zone !== 18 && { zone }), ...(consecutive && { consecutive }), ...(!bit(HYPHENATE_CAPS) && size && { caps: false }) };
  if (Object.keys(hyphenation).length) settings.hyphenation = hyphenation;

  if (size >= SIZE_2003) {
    const type = PROTECTIONS[(data[598]! >> 4) & 7];
    if (type && bit(ENFORCED)) settings.protection = { type, enforced: true };
  }
  const type = bit(FORMS) ? 'forms' : bit(LOCK_COMMENTS) ? (bit(COMMENTS_ARE_READ_ONLY) ? 'readOnly' : 'comments') : bit(LOCK_TRACKING) && bit(TRACK) ? 'trackedChanges' : undefined;
  if (type) settings.protection ??= { type, enforced: true };

  if (size >= TYPOGRAPHY + 310) {
    const bits = word(TYPOGRAPHY), spacing = SPACINGS[(bits >> 1) & 3], language = LANGUAGES[(bits >> 7) & 7];
    if (spacing && spacing !== 'none') settings.characterSpacing = spacing;
    const text = (from: number, count: number, most: number): string =>
      String.fromCharCode(...Array.from({ length: Math.min(count, most) }, (_, i) => word(from + i * 2)));
    const notAtStart = text(TYPOGRAPHY + 6, word(TYPOGRAPHY + 2), 101), notAtEnd = text(TYPOGRAPHY + 208, word(TYPOGRAPHY + 4), 51);
    if (language && (notAtStart || notAtEnd)) settings.lineBreakRules = { language, ...(notAtStart && { notAtStart }), ...(notAtEnd && { notAtEnd }) };
    if (((bits >> 3) & 3) === 1) settings.lineBreakRules = { ...settings.lineBreakRules, strict: true };
  }
  if (latentStyles !== undefined) settings.latentStyles = latentStyles;
  const others = isOn(OTHERS).filter((name) => size >= SIZE_2003 || name !== 'embedSystemFonts' && name !== 'doNotEmbedSmartTags');
  const extra = others.map((name) => `<w:${name}/>`).join('') + (size >= SIZE_97 && !bit(SHOW_CHANGES) ? WITHOUT_CHANGES : '');
  if (extra) settings.extra = extra;

  const position = POSITIONS[(data[0]! >> 5) & 3], footnote = word(2), endnote = word(52);
  const note = (bits: number, format: number, usual: string): NoteProps => {
    const start = bits >> 2, restart = NOTE_RESTARTS.read(bits & 3), own = size >= SIZE_97 ? NUMBER_FORMATS.read(word(format)) : undefined;
    return { ...(start > 1 && { start }), ...(restart && restart !== 'continuous' && { restart }), ...(own && own !== usual && { format: own }) };
  };
  const notes = {
    footnotes: { ...note(footnote, NOTE_FORMATS, 'decimal'), ...(position && position !== 'pageBottom' && { position }) },
    endnotes: { ...note(endnote, NOTE_FORMATS + 2, 'lowerRoman'), ...((word(54) & 3) === 0 && size && { position: 'sectionEnd' as const }) },
  };
  // Up to Word 2000 notes are the same in all sections.
  if (version > VERSION_2000) {
    // Newer files say these with each section, but where endnotes stand is still said here.
    if (notes.endnotes.position) settings.endnotes = { position: notes.endnotes.position };
  } else for (const key of ['footnotes', 'endnotes'] as const) if (Object.keys(notes[key]).length) settings[key] = notes[key];
  return settings;
}

// Times that are kept here as well as in the document's properties.
export const DATES = { created: 20, modified: 24, printed: 28 } as const;

export function writeSettings({ settings, mathFont, dates }: { readonly settings: Settings; readonly mathFont: number; readonly dates: Readonly<Record<keyof typeof DATES, number>> }): Uint8Array {
  const data = new Uint8Array(SIZE_2007), view = new DataView(data.buffer);
  const word = (at: number, value: number): void => view.setUint16(at, value, true);
  const set = (at: number, isOn: boolean | undefined): void => { if (isOn) data[at >> 3]! |= 1 << (at & 7); };
  const setAll = (list: Bits, isOn: (name: string) => boolean): void => { for (const [at, name, isOpposite] of list) set(at, isOn(name) !== (isOpposite ?? false)); };
  setAll(COMPATIBILITY, (name) => entryOf(settings.compatibility, name) === true);
  setAll(OTHERS, (name) => settings.extra?.includes(`<w:${name}/>`) ?? false);
  view.setUint32(84, word16(view, 8) | (word16(view, 86) << 16), true);
  view.setUint32(508, view.getUint32(84, true), true);

  set(EVEN_AND_ODD, settings.evenAndOddHeaders);
  set(MIRROR, settings.mirrorMargins);
  set(GUTTER_AT_TOP, settings.gutterAtTop);
  set(TRACK, settings.trackChanges);
  const areShown = !IS_WITHOUT_CHANGES.test(settings.extra ?? '');
  set(SHOW_CHANGES, areShown);
  set(PRINT_CHANGES, areShown);
  set(BOOK_FOLD, settings.bookFold);
  set(BACKGROUND, settings.showBackground);
  const { auto, zone = 18, consecutive = 0, caps = true } = settings.hyphenation ?? {};
  set(AUTO_HYPHENATION, auto);
  set(HYPHENATE_CAPS, caps);
  word(14, Math.round(zone * 20));
  word(16, consecutive);
  word(10, Math.round(settings.defaultTabSize * 20));
  for (const [key, at] of Object.entries(DATES)) view.setUint32(at, dates[key as keyof typeof DATES], true);
  word(82, word16(view, 82) | 1 | (Math.max(10, Math.min(500, Math.round((settings.zoom ?? 1) * 100))) << 3));

  const { type, enforced = false } = settings.protection ?? {};
  data[598]! |= (type ? PROTECTIONS.indexOf(type) : 7) << 4;
  set(ENFORCED, enforced);
  if (enforced) {
    set(FORMS, type === 'forms');
    set(LOCK_COMMENTS, type === 'comments' || type === 'readOnly');
    set(COMMENTS_ARE_READ_ONLY, type === 'readOnly');
    set(LOCK_TRACKING, type === 'trackedChanges');
    set(TRACK, type === 'trackedChanges');
  }

  const { language, notAtStart = '', notAtEnd = '', strict } = settings.lineBreakRules ?? {}, custom = Math.max(0, LANGUAGES.findIndex((tag) => tag !== undefined && tag === language));
  word(TYPOGRAPHY, word16(view, TYPOGRAPHY) | (Math.max(0, SPACINGS.indexOf(settings.characterSpacing ?? 'none')) << 1) | (custom ? (2 << 3) | (custom << 7) : strict ? 1 << 3 : 0));
  for (const [text, count, from, most] of [[notAtStart, 2, 6, 100], [notAtEnd, 4, 208, 50]] as const) {
    word(TYPOGRAPHY + count, Math.min(most, text.length));
    for (let i = 0; i < Math.min(most, text.length); i++) word(TYPOGRAPHY + from + i * 2, text.charCodeAt(i));
  }

  const { footnotes = {}, endnotes = {} } = settings;
  data[0]! |= Math.max(0, POSITIONS.indexOf((footnotes.position ?? 'pageBottom') as (typeof POSITIONS)[number])) << 5;
  word(2, (NOTE_RESTARTS.write(footnotes.restart) ?? 0) | ((footnotes.start ?? 1) << 2));
  word(52, (NOTE_RESTARTS.write(endnotes.restart) ?? 0) | ((endnotes.start ?? 1) << 2));
  word(54, word16(view, 54) | (endnotes.position === 'sectionEnd' ? 0 : 3));
  word(NOTE_FORMATS, NUMBER_FORMATS.write(footnotes.format) ?? 0);
  word(NOTE_FORMATS + 2, NUMBER_FORMATS.write(endnotes.format) ?? 2);
  // That there may be tentative levels in lists, fitted text, East Asian layout and lengths in characters and lines. Without
  // these bits there may not (2.7.5), and Word need not look for them.
  data[504]! |= 0x0c;
  data[507]! |= 0x60;
  // What Word 2007 added: what is tracked and how styles are sorted, and how equations are set, all as it is without a choice.
  for (const [at, value] of [[620, 0x0421], [640, 0x1c10], [644, mathFont], [654, 120], [658, 120], [670, 1440]] as const) word(at, value);
  return data;
}
const word16 = (view: DataView, at: number): number => view.getUint16(at, true);
