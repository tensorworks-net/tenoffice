// The properties of a paragraph as its layout wants them, but for its text.
import { entryOf } from '../../core/entries.ts';
import { scriptOfName } from '../../core/fonts/east-asian.ts';
import { LEAST_WORD } from '../../core/text/hyphenation.ts';
import type { LayoutLabel, LayoutParagraph, TextStyle } from '../../core/text/layout.ts';
import type { BorderLine, ParagraphProps, Spacing } from '../../core/text/properties.ts';
import type { Settings, WordDocument } from '../model.ts';
import { themeFont } from '../resolve/character.ts';
import { isOlder } from '../resolve/index.ts';
import type { ParagraphBorders } from './format.ts';
import type { Grid } from './given.ts';
import { isVisible } from '../../core/text/strokes.ts';

const EAST_ASIAN = { hangingPunctuation: true, autoSpaceLatin: true, autoSpaceNumbers: true }; // unless the file says otherwise
// Word 2010 and later lay out the text of East Asia by its own rules only in documents that say so, as those do of every Word
// that is set up for one of its languages. In others there is no room between scripts, punctuation gives up room only in distributed
// lines, and justified lines get theirs in spaces only (word-stops-fe-layout and word-justify J17 in tools/reference/word.ts).
const isPlain = ({ textRules, compatibility: { compatibilityMode, useFELayout } }: Settings): boolean =>
  textRules !== 'writer' && Number(compatibilityMode ?? 0) >= 14 && useFELayout !== true;
// So much may stay empty at the end of a line before a word is divided, in the modes up to Word 2010. Word 2013's ignores the
// zone, whatever the document says: it divides wherever two letters fit (tools/reference/word.ts: word-hyphenation-zone).
const ZONE = 18;

// Whether spaces are balanced. For Word that hangs on the font for East Asian text that the document as a whole has: it is to be one made for that.
// No matter are the font of the text or its style, its language, the mode and `useFELayout` (measured with all of them, as .docx and .rtf).
function balanceOf(document: WordDocument): NonNullable<LayoutParagraph['compatibility']>['balanceSpaces'] {
  const { settings } = document;
  if (settings.averageBlanks) return 'average';
  if (settings.compatibility.balanceSingleByteDoubleByteWidth !== true) return undefined;
  return settings.textRules === 'writer' || isOfEastAsia(document) ? 'half' : undefined;
}
function isOfEastAsia(document: WordDocument): boolean {
  const { defaults, fonts } = document, named = defaults.character.font?.eastAsian, name = named?.startsWith('+') ? themeFont(named, document) : named;
  return name !== undefined && (scriptOfName(name) !== undefined || EAST_ASIAN_CHARSETS.test(entryOf(fonts ?? {}, name)?.charset ?? ''));
}
const EAST_ASIAN_CHARSETS = /^(80|81|82|86|88)$/;

export function baseOf(
  props: ParagraphProps, document: WordDocument, mark: TextStyle, label: LayoutLabel | undefined,
  { pitch = 0, line = pitch, above, unit, fills, snap, onlyEastAsian }: Grid = {}, hyphenate: LayoutParagraph['hyphenate'],
): Omit<LayoutParagraph, 'inlines'> {
  const { settings, defaults } = document, { compatibility, hyphenation, lineBreakRules } = settings, balanceSpaces = balanceOf(document), modern = !isOlder(settings), plain = isPlain(settings);
  // Up to Word 2010 text is compressed in documents whose own font for East Asian text is one, whatever their language is, and in RTF that names none:
  // punctuation, spaces, and no line ends after a hyphen. Later only punctuation: going by one file, not in a document whose own language is another.
  const compresses = (settings.characterSpacing ?? 'none') !== 'none', isOld = !modern && settings.textRules !== 'writer';
  const tight = compresses && isOld && (settings.compressesAnyFont === true || isOfEastAsia(document));
  // Distributed lines can use the empty half of East Asian punctuation even without useFELayout.
  const closesUp = (!plain || props.align === 'distribute') && (isOld ? tight : compresses && /^(zh|ja|ko)/i.test(defaults.character.languageEastAsian ?? 'zh'));
  return {
    mark,
    defaultTabSize: settings.defaultTabSize,
    ...pick(props, ['align', 'rtl', 'indentStart', 'indentEnd', 'indentFirst', 'lineSpacing', 'tabs', 'wordWrap',
      'eastAsianLineBreak', 'verticalAlign']),
    lineBreakRules: { ...lineBreakRules, ...(settings.textRules !== 'writer' && { byLanguage: true }) },
    ...(!plain && { ...EAST_ASIAN, ...pick(props, ['hangingPunctuation', 'autoSpaceLatin', 'autoSpaceNumbers']) }),
    ...(closesUp && { compressPunctuation: true }),
    ...(label && { label }),
    ...((pitch || unit) && { grid: { pitch, ...(above && { above }), ...(unit && { characters: unit, ...(fills && { fills }), ...(snap === false && { snap }), ...(onlyEastAsian && { onlyEastAsian }) }) } }),
    ...(hyphenate && hyphenation?.auto && !props.suppressHyphens && {
      hyphenate: hyphenation.caps === false ? butCapitals(hyphenate) : hyphenate,
      hyphenation: hyphensOf(hyphenation, settings.textRules === 'writer' ? hyphenation.zone ?? 0 : modern ? 0 : hyphenation.zone ?? ZONE, settings.textRules === 'writer'),
    }),
    compatibility: { lineHeight: compatibility.noLeading === true ? 'solid' : settings.plainEastAsianLines === true || (line && settings.plainEastAsianLines) ? 'writer' : 'word',
      ...(settings.olderSpacing?.fullFirstLines && { fullFirstLine: true }),
      ...(settings.textRules === 'writer' ? { breaks: 'unicode', gapBesideHangul: false } : { breaks: 'word', gapOfLettersBefore: true }), ...(plain && { stretchesEastAsian: false }), shrinkSpaces: settings.shrinkSpaces ?? (modern || (compatibility.wpJustification === true && 'wordPerfect')),
      expandBrokenLines: compatibility.doNotExpandShiftReturn !== true,
      tabsPastMargin: settings.textRules === 'writer' ? settings.olderSpacing?.tabsPastMargin === true : !modern, wordTabs: settings.textRules !== 'writer', wordBlanks: settings.textRules !== 'writer',
      ...((compatibility.noTabHangInd || compatibility.doNotUseIndentAsNumberingTabStop) && { hangingStop: compatibility.noTabHangInd ? 'never' : 'late' }),
      ...(settings.tabsFromIndent && { tabsFromIndent: true }), ...(settings.textRules === 'writer' && !settings.olderSpacing?.tabsBreakLines && { tabsFillLine: true }), ...(balanceSpaces && { balanceSpaces }), ...(tight && { breaks: 'spaces', spacesGiveWay: true }) },
  };
}

// On a narrow screen indents take a third of the width at most, and nothing leads out of it.
export function narrowed(props: ParagraphProps, width: number): ParagraphProps {
  const { indentStart = 0, indentEnd = 0, indentFirst = 0, tabs } = props;
  const share = Math.min(1, width / 3 / Math.max(indentStart + indentEnd, 1)), first = indentFirst * share;
  return { ...props, indentStart: Math.max(indentStart * share, -first, 0), indentEnd: Math.max(indentEnd * share, 0), indentFirst: first,
    ...(tabs && { tabs: tabs.map((stop) => (stop.at > width ? { ...stop, at: width } : stop)) }) };
}

// The room that the shadow of its box takes at each side, where the text has none.
export function shadowOf({ boxShadow: shadow }: ParagraphProps): { readonly top: number; readonly right: number; readonly bottom: number; readonly left: number } {
  const { x, y } = shadow && shadow !== 'none' ? shadow : { x: 0, y: 0 };
  return { top: Math.max(-y, 0), right: Math.max(x, 0), bottom: Math.max(y, 0), left: Math.max(-x, 0) };
}
export function besideShadow(props: ParagraphProps): ParagraphProps {
  const { left, right } = shadowOf(props), [before, after] = props.rtl ? [right, left] : [left, right];
  return left || right ? { ...props, indentStart: (props.indentStart ?? 0) + before, indentEnd: (props.indentEnd ?? 0) + after } : props;
}

function pick<T extends object, K extends keyof T>(object: T, keys: readonly K[]): Pick<T, K> {
  const result: Partial<T> = {};
  for (const key of keys) if (object[key] !== undefined) result[key] = object[key];
  return result as Pick<T, K>;
}

// Of LibreOffice's files, which say nothing where the usual holds.
const hyphensOf = ({ consecutive, before, after, word, lastWord }: NonNullable<Settings['hyphenation']>, zone: number, inWriter: boolean): NonNullable<LayoutParagraph['hyphenation']> => ({
  zone, ...(consecutive && { consecutive }), ...(before && { before }), ...(after && { after }), ...((word ?? inWriter) && { word: word ?? LEAST_WORD }), ...(lastWord === false && { lastWord }),
});
const butCapitals = (hyphenate: NonNullable<LayoutParagraph['hyphenate']>): typeof hyphenate => (word, language) =>
  (word === word.toUpperCase() ? [] : hyphenate(word, language));

export const spaceOf = (space: Spacing | undefined, html: number, pitch: number | undefined): number =>
  space === undefined ? 0 : typeof space === 'number' ? space : space === 'auto' ? html : space.lines * (pitch ?? 12);

// Sides without a line have no room for text either, unless the document counts it (`emptySides`) or the line is only too thin
// to be seen (word-stops-text.docx PB4d).
export function bordersOf(props: ParagraphProps, emptySides = false): ParagraphBorders | undefined {
  const holds = (line: BorderLine | undefined): boolean => (line?.space && (emptySides || (line.style !== 'none' && line.style !== 'nil')) ? true : isVisible(line));
  const [top, bottom, borderStart, borderEnd, between, bar] = [props.borderTop, props.borderBottom, props.borderStart, props.borderEnd, props.borderBetween, props.borderBar].map((line) => (holds(line) ? line : undefined)), { rtl } = props;
  const left = rtl ? borderEnd : borderStart, right = rtl ? borderStart : borderEnd;
  const all = { ...(top && { top }), ...(bottom && { bottom }), ...(left && { left }), ...(right && { right }),
    ...(between && { between }), ...(bar && { bar }) };
  return Object.keys(all).length ? all : undefined;
}
