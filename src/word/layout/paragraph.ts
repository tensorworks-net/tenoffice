// The properties of a paragraph as its layout wants them, but for its text.
import { LEAST_WORD } from '../../core/text/hyphenation.ts';
import type { LayoutLabel, LayoutParagraph, TextStyle } from '../../core/text/layout.ts';
import type { BorderLine, ParagraphProps, Spacing } from '../../core/text/properties.ts';
import type { Settings, WordDocument } from '../model.ts';
import { isOlder } from '../resolve/index.ts';
import type { ParagraphBorders } from './format.ts';
import type { Grid } from './given.ts';
import { isVisible } from './strokes.ts';

const EAST_ASIAN = { hangingPunctuation: true, autoSpaceLatin: true, autoSpaceNumbers: true }; // unless the file says otherwise
// So much may stay empty at the end of a line before a word is divided, in the modes up to Word 2010. Word 2013's ignores the
// zone, whatever the document says: it divides wherever two letters fit (tools/reference/word.ts: word-hyphenation-zone).
const ZONE = 18;

export function baseOf(
  props: ParagraphProps, { settings, defaults }: WordDocument, mark: TextStyle, label: LayoutLabel | undefined,
  { pitch = 0, unit }: Grid = {}, hyphenate: LayoutParagraph['hyphenate'],
): Omit<LayoutParagraph, 'inlines'> {
  const { compatibility, hyphenation, lineBreakRules } = settings, modern = !isOlder(settings);
  return {
    mark,
    defaultTabSize: settings.defaultTabSize,
    ...pick(props, ['align', 'rtl', 'indentStart', 'indentEnd', 'indentFirst', 'lineSpacing', 'tabs', 'wordWrap',
      'eastAsianLineBreak', 'verticalAlign']),
    ...(lineBreakRules && (isFor(lineBreakRules.language, defaults.character.languageEastAsian) ? { lineBreakRules }
      : lineBreakRules.strict && { lineBreakRules: { strict: true } })),
    ...EAST_ASIAN, ...pick(props, ['hangingPunctuation', 'autoSpaceLatin', 'autoSpaceNumbers']),
    // Going by one file, Word does not do it in a document whose own language is another.
    ...((settings.characterSpacing ?? 'none') !== 'none' && /^(zh|ja|ko)/i.test(defaults.character.languageEastAsian ?? 'zh')
      && { compressPunctuation: true }),
    ...(label && { label }),
    ...((pitch || unit) && { grid: { pitch, ...(unit && { characters: unit }) } }),
    ...(hyphenate && hyphenation?.auto && !props.suppressHyphens && {
      hyphenate: hyphenation.caps === false ? butCapitals(hyphenate) : hyphenate,
      hyphenation: hyphensOf(hyphenation, settings.textRules === 'writer' ? hyphenation.zone ?? 0 : modern ? 0 : hyphenation.zone ?? ZONE, settings.textRules === 'writer'),
    }),
    compatibility: { lineHeight: compatibility.noLeading === true ? 'solid' : settings.plainEastAsianLines ? 'writer' : 'word',
      ...(settings.olderSpacing?.fullFirstLines && { fullFirstLine: true }),
      ...(settings.textRules === 'writer' && { breaks: 'unicode', gapBesideHangul: false }), shrinkSpaces: settings.shrinkSpaces ?? modern,
      expandBrokenLines: compatibility.doNotExpandShiftReturn !== true,
      tabsPastMargin: !modern, ...(compatibility.balanceSingleByteDoubleByteWidth === true && { balanceSpaces: true }) },
  };
}

// On a narrow screen indents take a third of the width at most, and nothing leads out of it.
export function narrowed(props: ParagraphProps, width: number): ParagraphProps {
  const { indentStart = 0, indentEnd = 0, indentFirst = 0, tabs } = props;
  const share = Math.min(1, width / 3 / Math.max(indentStart + indentEnd, 1)), first = indentFirst * share;
  return { ...props, indentStart: Math.max(indentStart * share, -first, 0), indentEnd: Math.max(indentEnd * share, 0), indentFirst: first,
    ...(tabs && { tabs: tabs.map((stop) => (stop.at > width ? { ...stop, at: width } : stop)) }) };
}

function pick<T extends object, K extends keyof T>(object: T, keys: readonly K[]): Pick<T, K> {
  const result: Partial<T> = {};
  for (const key of keys) if (object[key] !== undefined) result[key] = object[key];
  return result as Pick<T, K>;
}

// Lists of characters go by language: 'ja-JP' is for text in that.
const isFor = (language: string | undefined, own: string | undefined): boolean => !language || !own || language.toLowerCase() === own.toLowerCase();

// Of LibreOffice's files, which say nothing where the usual holds.
const hyphensOf = ({ consecutive, before, after, word }: NonNullable<Settings['hyphenation']>, zone: number, inWriter: boolean): NonNullable<LayoutParagraph['hyphenation']> => ({
  zone, ...(consecutive && { consecutive }), ...(before && { before }), ...(after && { after }), ...((word ?? inWriter) && { word: word ?? LEAST_WORD }),
});
const butCapitals = (hyphenate: NonNullable<LayoutParagraph['hyphenate']>): typeof hyphenate => (word, language) =>
  (word === word.toUpperCase() ? [] : hyphenate(word, language));

export const spaceOf = (space: Spacing | undefined, html: number, pitch: number | undefined): number =>
  space === undefined ? 0 : typeof space === 'number' ? space : space === 'auto' ? html : space.lines * (pitch ?? 12);

// Sides without a line have no room for text either, unless the document counts it (`emptySides`).
export function bordersOf(props: ParagraphProps, emptySides = false): ParagraphBorders | undefined {
  const holds = (line: BorderLine | undefined): boolean => (emptySides && line?.space ? true : isVisible(line));
  const [top, bottom, borderStart, borderEnd, between, bar] = [props.borderTop, props.borderBottom, props.borderStart, props.borderEnd, props.borderBetween, props.borderBar].map((line) => (holds(line) ? line : undefined)), { rtl } = props;
  const left = rtl ? borderEnd : borderStart, right = rtl ? borderStart : borderEnd;
  const all = { ...(top && { top }), ...(bottom && { bottom }), ...(left && { left }), ...(right && { right }),
    ...(between && { between }), ...(bar && { bar }) };
  return Object.keys(all).length ? all : undefined;
}
