// The document's settings: w:settings (§17.15).
import type { ColorMap, ThemeSlot } from '../../core/drawing/theme.ts';
import type { ThemeColorName } from '../../core/color.ts';
import { fromTwips } from '../../core/units.ts';
import { escapeCharacters, unescapeCharacters } from '../../core/package/xstring.ts';
import { child, elements, isElement, serialize, xml, type XmlElement, type XmlNode } from '../../core/package/xml.ts';
import type { NoteProps, Settings, WordDocument } from '../model.ts';
import { flag, ignored, isOn, property, readProps, single, value, words, writeChildren, writeFlag, type Codec, type Codecs } from './codec.ts';
import { keepRaw, restoreRaw, type ReadContext, type WriteContext } from './context.ts';
import { readNoteProps, writeNoteProps } from './section.ts';
import { integer, measure } from './values.ts';

const nothing = ignored as Codec<Settings>;

// ---- several elements that are one property ----

type Hyphenation = NonNullable<Settings['hyphenation']>;
const hyphenation = <K extends keyof Hyphenation>(key: K, read: (text: string | undefined) => Hyphenation[K], write: (value: NonNullable<Hyphenation[K]>, name: string) => XmlElement): Codec<Settings> => ({
  read(element, props) {
    const found = read(element.attributes['w:val']);
    if (found !== undefined) props.hyphenation = { ...props.hyphenation, [key]: found };
  },
  write({ hyphenation: all }, name) {
    const own = all?.[key];
    return own === undefined || own === null ? undefined : write(own as NonNullable<Hyphenation[K]>, name);
  },
});

const breakRules = (key: 'notAtStart' | 'notAtEnd'): Codec<Settings> => ({
  read({ attributes }, props) {
    const language = attributes['w:lang'], characters = attributes['w:val'];
    if (characters) props.lineBreakRules = { ...props.lineBreakRules, ...(language && { language }), [key]: characters };
  },
  write: ({ lineBreakRules: rules }, name) => (rules?.[key] ? xml(name, { 'w:lang': rules.language ?? '', 'w:val': rules[key] }) : undefined),
});

// ---- those with more to them ----

const PROTECTIONS = words<NonNullable<Settings['protection']>['type']>({ readOnly: 'readOnly', comments: 'comments', trackedChanges: 'trackedChanges', forms: 'forms' });
const protection = property<Settings, 'protection'>('protection', (element) => {
  const { 'w:edit': edit, 'w:enforcement': enforced, ...rest } = element.attributes, type = PROTECTIONS.read(edit);
  if (!type) return undefined;
  const more = Object.keys(rest).length > 0; // how the password is checked
  return { type, ...(enforced !== undefined && isOn(enforced) && { enforced: true }), ...(more && { extra: serialize(xml(element.name, rest)) }) };
}, ({ type, enforced, extra }, name, context) => {
  const [kept] = extra ? restoreRaw(extra, context) : [];
  return xml(name, { 'w:edit': PROTECTIONS.write(type), 'w:enforcement': enforced ? 1 : 0, ...(typeof kept === 'object' && 'attributes' in kept && kept.attributes) });
});

const SPACINGS = words<NonNullable<Settings['characterSpacing']>>({ doNotCompress: 'none', compressPunctuation: 'punctuation', compressPunctuationAndJapaneseKana: 'punctuationAndKana' });

const variables = property<Settings, 'variables'>('variables',
  (element) => Object.fromEntries([...elements(element, 'w:docVar')].map(({ attributes }) => [unescapeCharacters(attributes['w:name'] ?? ''), unescapeCharacters(attributes['w:val'] ?? '')])),
  (all, name) => xml(name, null, Object.entries(all).map(([key, text]) => xml('w:docVar', { 'w:name': escapeCharacters(key), 'w:val': escapeCharacters(text) }))));

const MATH = ('m:mathFont m:brkBin m:brkBinSub m:smallFrac m:dispDef m:lMargin m:rMargin m:defJc m:preSp m:postSp m:interSp m:intraSp m:wrapIndent m:wrapRight '
  + 'm:intLim m:naryLim').split(' ');

// The settings of today have a name and a value, the flags of old are elements.
const WORD_SETTINGS = 'http://schemas.microsoft.com/office/word';
const compatibility = property<Settings, 'compatibility'>('compatibility', (element) => Object.fromEntries([...elements(element)].flatMap(({ name, attributes }): (readonly [string, string | boolean])[] => (name === 'w:compatSetting'
  ? [[attributes['w:name'] ?? '', attributes['w:val'] ?? '']]
  : FLAGS.includes(name.slice(2)) ? [[name.slice(2), isOn(attributes['w:val'])]] : []))), (all, name) => {
  const flags = Object.entries(all).filter(([, on]) => typeof on === 'boolean').sort(([a], [b]) => FLAGS.indexOf(a) - FLAGS.indexOf(b));
  const settings = Object.entries(all).filter(([, text]) => typeof text === 'string');
  return xml(name, null,
    flags.map(([key, on]) => writeFlag(`w:${key}`, on === true)),
    settings.map(([key, text]) => xml('w:compatSetting', { 'w:name': key, 'w:uri': WORD_SETTINGS, 'w:val': text as string })));
});
// In the order of the schema.
const FLAGS = ('useSingleBorderforContiguousCells wpJustification noTabHangInd noLeading spaceForUL noColumnBalance balanceSingleByteDoubleByteWidth noExtraLineSpacing '
  + 'doNotLeaveBackslashAlone ulTrailSpace doNotExpandShiftReturn spacingInWholePoints lineWrapLikeWord6 printBodyTextBeforeHeader printColBlack wpSpaceWidth showBreaksInFrames '
  + 'subFontBySize suppressBottomSpacing suppressTopSpacing suppressSpacingAtTopOfPage suppressTopSpacingWP suppressSpBfAfterPgBrk swapBordersFacingPages convMailMergeEsc '
  + 'truncateFontHeightsLikeWP6 mwSmallCaps usePrinterMetrics doNotSuppressParagraphBorders wrapTrailSpaces footnoteLayoutLikeWW8 shapeLayoutLikeWW8 alignTablesRowByRow '
  + 'forgetLastTabAlignment adjustLineHeightInTable autoSpaceLikeWord95 noSpaceRaiseLower doNotUseHTMLParagraphAutoSpacing layoutRawTableWidth layoutTableRowsApart '
  + 'useWord97LineBreakRules doNotBreakWrappedTables doNotSnapToGridInCell selectFldWithFirstOrLastChar applyBreakingRules doNotWrapTextWithPunct doNotUseEastAsianBreakRules '
  + 'useWord2002TableStyleRules growAutofit useFELayout useNormalStyleForList doNotUseIndentAsNumberingTabStop useAltKinsokuLineBreakRules allowSpaceOfSameStyleInTable '
  + 'doNotSuppressIndentation doNotAutofitConstrainedTables autofitToFirstFixedWidthCell underlineTabInNumList displayHangulFixedWidth splitPgBreakAndParaMark '
  + 'doNotVertAlignCellWithSp doNotBreakConstrainedForcedTable doNotVertAlignInTxbx useAnsiKerningPairs cachedColBalance').split(' ');

// ---- the color map: in words of its own ----

const MAP_NAMES = { bg1: 'w:bg1', tx1: 'w:t1', bg2: 'w:bg2', tx2: 'w:t2', accent1: 'w:accent1', accent2: 'w:accent2', accent3: 'w:accent3', accent4: 'w:accent4', accent5: 'w:accent5', accent6: 'w:accent6', hlink: 'w:hyperlink', folHlink: 'w:followedHyperlink' } as const;
const SLOTS = { dark1: 'dk1', light1: 'lt1', dark2: 'dk2', light2: 'lt2', accent1: 'accent1', accent2: 'accent2', accent3: 'accent3', accent4: 'accent4', accent5: 'accent5', accent6: 'accent6', hyperlink: 'hlink', followedHyperlink: 'folHlink' } as const;
const SLOT = words<ThemeSlot>(SLOTS);
const USUAL: ColorMap = { bg1: 'lt1', tx1: 'dk1', bg2: 'lt2', tx2: 'dk2' };
const colorMap = property<Settings, 'colorMap'>('colorMap',
  ({ attributes }) => Object.fromEntries(Object.entries(MAP_NAMES).flatMap(([color, name]) => { const slot = SLOT.read(attributes[name]); return slot ? [[color, slot]] : []; })),
  (map, name) => xml(name, Object.fromEntries(Object.entries(MAP_NAMES).map(([color, attribute]) => [attribute, SLOT.write(map[color as ThemeColorName] ?? USUAL[color as ThemeColorName] ?? (color as ThemeSlot))]))));

const later = (...names: string[]): Codecs<Settings> => Object.fromEntries(names.map((name) => [`w:${name}`, null]));

const SETTINGS: Codecs<Settings> = {
  ...later('writeProtection', 'view'),
  'w:zoom': property('zoom', ({ attributes }) => { const percent = Number.parseFloat(attributes['w:percent'] ?? ''); return percent > 0 ? percent / 100 : undefined; }, (zoom, name) => xml(name, { 'w:percent': Math.round(zoom * 100) })),
  ...later('removePersonalInformation', 'removeDateAndTime', 'doNotDisplayPageBoundaries'),
  'w:displayBackgroundShape': flag('showBackground'),
  ...later('printPostScriptOverText', 'printFractionalCharacterWidth', 'printFormsData', 'embedTrueTypeFonts', 'embedSystemFonts', 'saveSubsetFonts', 'saveFormsData'),
  'w:mirrorMargins': flag('mirrorMargins'),
  ...later('alignBordersAndEdges', 'bordersDoNotSurroundHeader', 'bordersDoNotSurroundFooter'),
  'w:gutterAtTop': flag('gutterAtTop'),
  ...later('hideSpellingErrors', 'hideGrammaticalErrors', 'activeWritingStyle', 'proofState', 'formsDesign', 'attachedTemplate', 'linkStyles', 'stylePaneFormatFilter', 'stylePaneSortMethod',
    'documentType', 'mailMerge', 'revisionView'),
  'w:trackRevisions': flag('trackChanges'),
  ...later('doNotTrackMoves', 'doNotTrackFormatting'),
  'w:documentProtection': protection,
  ...later('autoFormatOverride', 'styleLockTheme', 'styleLockQFSet'),
  'w:defaultTabStop': value('defaultTabSize', measure, fromTwips),
  'w:autoHyphenation': hyphenation('auto', isOn, (on, name) => writeFlag(name, on)),
  'w:consecutiveHyphenLimit': hyphenation('consecutive', integer, (most, name) => xml(name, { 'w:val': most })),
  'w:hyphenationZone': hyphenation('zone', measure, (zone, name) => xml(name, { 'w:val': fromTwips(zone) })),
  'w:doNotHyphenateCaps': hyphenation('caps', (text) => !isOn(text), (caps, name) => writeFlag(name, !caps)),
  ...later('showEnvelope', 'summaryLength', 'clickAndTypeStyle', 'defaultTableStyle'),
  'w:evenAndOddHeaders': flag('evenAndOddHeaders'),
  ...later('bookFoldRevPrinting'),
  'w:bookFoldPrinting': flag('bookFold'),
  ...later('bookFoldPrintingSheets', 'drawingGridHorizontalSpacing', 'drawingGridVerticalSpacing', 'displayHorizontalDrawingGridEvery', 'displayVerticalDrawingGridEvery',
    'doNotUseMarginsForDrawingGridOrigin', 'drawingGridHorizontalOrigin', 'drawingGridVerticalOrigin', 'doNotShadeFormData', 'noPunctuationKerning'),
  'w:characterSpacingControl': value('characterSpacing', SPACINGS.read, SPACINGS.write),
  ...later('printTwoOnOne'),
  'w:strictFirstAndLastChars': {
    read: ({ attributes }, props) => { if (isOn(attributes['w:val'])) props.lineBreakRules = { ...props.lineBreakRules, strict: true }; },
    write: ({ lineBreakRules: rules }, name) => (rules?.strict ? writeFlag(name, true) : undefined),
  },
  'w:noLineBreaksAfter': breakRules('notAtEnd'),
  'w:noLineBreaksBefore': breakRules('notAtStart'),
  ...later('savePreviewPicture', 'doNotValidateAgainstSchema', 'saveInvalidXml', 'ignoreMixedContent', 'alwaysShowPlaceholderText', 'doNotDemarcateInvalidXml', 'saveXmlDataOnly',
    'useXSLTWhenSaving', 'saveThroughXslt', 'showXMLTags', 'alwaysMergeEmptyNamespace'),
  'w:updateFields': flag('updateFields'),
  'w:hdrShapeDefaults': nothing,           // the next free id of a shape: counted anew
  'w:footnotePr': property('footnotes', noteProps, () => undefined), // written with the separators: below
  'w:endnotePr': property('endnotes', noteProps, () => undefined),
  'w:compat': compatibility,
  'w:docVars': variables,
  'w:rsids': nothing,
  'm:mathPr': property('math', (element, context) => keepRaw({ ...element, children: [...elements(element)] }, context), (math, _, context) => {
    const [props] = restoreRaw(math, context).filter(isElement);
    if (!props) return undefined;
    const all = [...elements(props)].sort((a, b) => MATH.indexOf(a.name) - MATH.indexOf(b.name)), right = all.find(({ name }) => name === 'm:wrapRight');
    // Lines that are broken go to the right or have an indent, not both.
    const other = right && (isOn(right.attributes['m:val']) ? 'm:wrapIndent' : 'm:wrapRight');
    return { ...props, children: all.filter(({ name }) => name !== other || !all.some((one) => one.name === 'm:wrapIndent')) };
  }),
  ...later('attachedSchema'),
  'w:themeFontLang': property('themeLanguages', ({ attributes: { 'w:val': latin, 'w:eastAsia': eastAsian, 'w:bidi': complex } }) =>
    ({ ...(latin && { latin }), ...(eastAsian && { eastAsian }), ...(complex && { complex }) }),
  ({ latin, eastAsian, complex }, name) => xml(name, { 'w:val': latin, 'w:eastAsia': eastAsian, 'w:bidi': complex })),
  'w:clrSchemeMapping': colorMap,
  ...later('doNotIncludeSubdocsInStats', 'doNotAutoCompressPictures', 'forceUpgrade', 'captions', 'readModeInkLockDown', 'smartTagType'),
  'sl:schemaLibrary': null,
  'w:shapeDefaults': nothing,
  ...later('doNotEmbedSmartTags'),
  'w:decimalSymbol': value('decimalSymbol', String, String),
  'w:listSeparator': value('listSeparator', String, String),
  '*': null,
  'w14:docId': nothing, 'w15:docId': nothing, // random numbers
};

function noteProps(element: XmlElement): NoteProps | undefined {
  const props = readNoteProps(element);
  return Object.keys(props).length ? props : undefined;
}

export function readSettings(root: XmlElement | undefined, context: ReadContext): Settings {
  const settings = readProps<Partial<Settings>>(root, SETTINGS as Codecs<Partial<Settings>>, context);
  // Word 2021 translates the old UI flag to a compatibility mode on save. Without either setting the default stays 12.
  const old = single(root, 'w:uiCompat97To2003');
  const compatibility = old ? { compatibilityMode: isOn(old.attributes['w:val']) ? '11' : '15', ...settings.compatibility } : settings.compatibility ?? {};
  return { ...settings, defaultTabSize: settings.defaultTabSize ?? 36, compatibility };
}

const SILENT = new Set(['<w:defaultTabStop w:val="720"/>', '<w:compat/>']);

// Word supplies the two required choices when a document only names
// a mail-merge query (tdf#67207). Preserve any explicit choices and links.
function mergeSettings(node: XmlNode): XmlNode {
  if (!isElement(node) || node.name !== 'w:mailMerge' || !child(node, 'w:query')) return node;
  const main = child(node, 'w:mainDocumentType'), data = child(node, 'w:dataType');
  if (main && data) return node;
  const link = child(node, 'w:linkToQuery');
  return xml(node.name, node.attributes, main ?? xml('w:mainDocumentType', { 'w:val': 'formLetters' }), link,
    data ?? xml('w:dataType', { 'w:val': 'textFile' }), node.children.filter((item) => item !== main && item !== link && item !== data));
}

// `separators`: the ids of the notes that are the lines above notes. Settings that say nothing are not written, as in most
// files that have none: LibreOffice adds up the space between paragraphs if there are no settings.
export function writeSettings({ settings }: WordDocument, separators: Readonly<Record<'footnote' | 'endnote', readonly number[]>>, context: WriteContext): XmlElement | undefined {
  const notes = (['footnote', 'endnote'] as const).map((type) => {
    const props = settings[`${type}s`];
    return props || separators[type].length ? writeNoteProps(props ?? {}, `w:${type}Pr`, ...separators[type].map((id) => xml(`w:${type}`, { 'w:id': id }))) : undefined;
  });
  const children = writeChildren(settings, SETTINGS, context, notes).map(mergeSettings);
  return children.every((element) => SILENT.has(serialize(element))) ? undefined : xml('w:settings', null, children);
}

