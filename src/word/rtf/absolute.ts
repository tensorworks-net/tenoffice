// What RTF says is complete: a property that a paragraph or a run does not give has its default, whatever its style says.
// Our model has only what is different from what is below. Here are the defaults, and how to get from one to the other.
import { entryOf, setEntry } from '../../core/entries.ts';
import { equal } from '../../core/equal.ts';
import type { CharacterProps, FontNames, ParagraphProps, TabStop } from '../../core/text/properties.ts';
import type { WordDocument } from '../model.ts';
import { resolveParagraph, type Place, type ResolvedParagraph } from '../resolve/index.ts';
import { AUTO, isAuto, NO_BORDER } from './values.ts';
import type { Mutable } from './codec.ts';

// ---- where nothing is said ----

export const PLAIN: CharacterProps = {
  font: { latin: 'Times New Roman', other: 'Times New Roman' }, size: 12, sizeComplex: 12, bold: false, boldComplex: false, italic: false, italicComplex: false, underline: 'none',
  underlineColor: AUTO, strike: 'none', color: AUTO, highlight: AUTO, shading: { fill: AUTO }, border: NO_BORDER, caps: 'none', script: 'normal', raise: 0, spacing: 0, scale: 1, kerning: 0,
  hidden: false, hiddenOnWeb: false, runIn: false, emboss: false, engrave: false, shadow: false, outline: { fill: { type: 'none' } }, snapToGrid: true, emphasis: 'none', rtl: false, complex: false, noProof: false,
};
// And in a document of our model that says nothing.
const BARE: CharacterProps = { ...PLAIN, size: 10, sizeComplex: 10 };

export const PARD: ParagraphProps = {
  align: 'start', indentStart: 0, indentEnd: 0, indentFirst: 0, indentStartChars: 0, indentEndChars: 0, indentFirstChars: 0, mirrorIndents: false, spaceBefore: 0, spaceAfter: 0,
  lineSpacing: { multiple: 1 }, contextualSpacing: false, tabs: [], keepWithNext: false, keepLines: false, pageBreakBefore: false, widowControl: false, suppressLineNumbers: false,
  suppressHyphens: false, borderTop: NO_BORDER, borderBottom: NO_BORDER, borderStart: NO_BORDER, borderEnd: NO_BORDER, borderBetween: NO_BORDER, borderBar: NO_BORDER, shading: { fill: AUTO },
  list: null, outlineLevel: 9, rtl: false, verticalAlign: 'auto', snapToGrid: true, adjustRightIndent: true, wordWrap: true, eastAsianLineBreak: true, hangingPunctuation: true, autoSpaceLatin: true,
  autoSpaceNumbers: true, frame: {},
};
const BARE_PARAGRAPH: ParagraphProps = { ...PARD, widowControl: true };

// ---- all of it ----

const fontOf = ({ latin, other = latin, ...rest }: FontNames): FontNames => ({ ...rest, ...(latin !== undefined && { latin }), ...(other !== undefined && { other }) });

// `said` with the defaults of a file for what is missing.
export function complete(said: CharacterProps, plain: CharacterProps): CharacterProps {
  return { ...plain, ...said, ...((said.font || plain.font) && { font: { ...plain.font, ...(said.font && fontOf(said.font)) } }) };
}
// The same for what our model has worked out: `resolveRun`.
export const completeRun = (props: CharacterProps): CharacterProps => complete({ sizeComplex: props.size ?? 10, boldComplex: false, italicComplex: false, ...props }, BARE);

const stops = (tabs: readonly TabStop[] = []): readonly TabStop[] => tabs.filter(({ align }) => align !== 'clear');
export const completeParagraph = (said: ParagraphProps, pard: ParagraphProps): ParagraphProps => ({ ...pard, ...said, tabs: stops(said.tabs) });
export const completeResolved = (props: ParagraphProps): ParagraphProps => completeParagraph(props, BARE_PARAGRAPH);

// What a paragraph of a document of ours looks like, with nothing left out.
export function wholeParagraph(document: WordDocument, props: ParagraphProps, place: Place): { readonly resolved: ResolvedParagraph; readonly paragraph: ParagraphProps } {
  const resolved = resolveParagraph(document, props, place), paragraph: { -readonly [K in keyof ParagraphProps]: ParagraphProps[K] } = { ...completeResolved(resolved.props) };
  if (place.table) { // where these are not so, whatever anything says
    const { keepLines, widowControl, mirrorIndents } = completeResolved(resolveParagraph(document, props).props);
    Object.assign(paragraph, { keepLines, widowControl, mirrorIndents });
  }
  // Indents in characters have been turned into points, which stand beside them for programs that do not know of characters.
  for (const [chars, points] of [['indentStartChars', 'indentStart'], ['indentEndChars', 'indentEnd'], ['indentFirstChars', 'indentFirst']] as const) {
    paragraph[chars] = props[chars] ?? fromStyle(document, resolved.style, chars);
    if (props[chars] && props[points] !== undefined) paragraph[points] = props[points];
  }
  return { resolved, paragraph };
}
function fromStyle(document: WordDocument, style: string | undefined, key: 'indentStartChars' | 'indentEndChars' | 'indentFirstChars'): number {
  for (let id = style, depth = 0; id !== undefined && depth < 100; id = entryOf(document.styles, id)?.basedOn, depth++) {
    const value = entryOf(document.styles, id)?.paragraph?.[key];
    if (value !== undefined) return value;
  }
  return 0;
}

// ---- the difference ----

// Of letters. Under these names a paragraph may have anything, for it has no colors but in its shading.
const COLORS: ReadonlySet<string> = new Set<keyof CharacterProps>(['color', 'highlight', 'underlineColor']);
const sameColor = (one: unknown, other: unknown): boolean => (isAuto(one as undefined) && isAuto(other as undefined)) || equal(one, other);
const same = (key: string, one: unknown, other: unknown): boolean => {
  if (key === 'shading') return (blank(one) && blank(other)) || equal(one, other);
  return (typeof one === 'number' && typeof other === 'number' && Math.abs(one - other) < 0.001) || equal(one, other);
};
const blank = (shading: unknown): boolean => {
  const { fill, pattern } = (shading ?? {}) as { readonly fill?: undefined; readonly pattern?: string };
  return isAuto(fill) && (!pattern || pattern === 'none');
};

// What has to be said over `below` to look like `wanted`. Both are complete.
export function characterDifference(wanted: CharacterProps, below: CharacterProps): CharacterProps {
  const result: Record<string, unknown> = {};
  for (const key in wanted) {
    const value = wanted[key as keyof CharacterProps], under = below[key as keyof CharacterProps];
    if (value === undefined || value === under) continue;
    if (key === 'font') {
      const font: Record<string, unknown> = {};
      for (const slot in value as FontNames) if (entryOf(value as Record<string, unknown>, slot) !== entryOf(under as Record<string, unknown> | undefined, slot)) setEntry(font, slot, entryOf(value as Record<string, unknown>, slot));
      if (Object.keys(font).length) result[key] = font;
    } else if (!(COLORS.has(key) ? sameColor(value, under) : same(key, value, under))) setEntry(result, key, value);
  }
  return result as CharacterProps;
}

// The same for writing, where the fonts of Latin and of other letters are said together.
export function characterChange(wanted: CharacterProps, below: CharacterProps): CharacterProps {
  const different = characterDifference(wanted, below), { font } = different, { latin, other = latin } = wanted.font ?? {};
  return font?.latin === undefined && font?.other === undefined ? different : { ...different, font: { ...font, ...(latin !== undefined && { latin }), ...(other !== undefined && { other }) } };
}

// What has to be written. Word does not need what is as in a file that says nothing (`plain`), but others take that from the
// styles, so it is said wherever what is `below` says something else.
export function characterToSay(wanted: CharacterProps, plain: CharacterProps, below: CharacterProps): CharacterProps {
  const own = characterChange(wanted, below), different = characterChange(wanted, plain), font = { ...own.font, ...different.font };
  return { ...own, ...different, ...(Object.keys(font).length && { font }) };
}
export function paragraphToSay(wanted: ParagraphProps, plain: ParagraphProps, below: ParagraphProps): ParagraphProps {
  const { tabs: _, ...own } = paragraphDifference(wanted, below); // no tab but those that are named, anywhere
  return { ...own, ...paragraphDifference(wanted, plain) };
}

export function paragraphDifference(wanted: ParagraphProps, below: ParagraphProps): ParagraphProps {
  const result: Record<string, unknown> = {};
  for (const key in wanted) {
    const value = wanted[key as keyof ParagraphProps], under = below[key as keyof ParagraphProps];
    if (value === undefined || value === under) continue;
    if (key === 'tabs') {
      const tabs = tabDifference(value as readonly TabStop[], under as readonly TabStop[] | undefined);
      if (tabs.length) result[key] = tabs;
    } else if (!same(key, value, under)) setEntry(result, key, value);
  }
  return result as ParagraphProps;
}

function tabDifference(wanted: readonly TabStop[], below: readonly TabStop[] = []): readonly TabStop[] {
  if (!below.length) return wanted;
  const known = new Map(stops(below).map((tab) => [tab.at, tab])), places = new Set(wanted.map(({ at }) => at));
  const added = wanted.filter((tab) => { const under = known.get(tab.at); return !under || !equal({ leader: 'none', ...under }, { leader: 'none', ...tab }); });
  const cleared = [...known.keys()].filter((at) => !places.has(at)).map((at): TabStop => ({ at, align: 'clear' }));
  return [...added, ...cleared].sort((a, b) => a.at - b.at);
}

// For what goes over nothing: a document's defaults.
export const characterDefaults = (plain: CharacterProps): Mutable<CharacterProps> => {
  const { font = {}, size = 10, sizeComplex = size } = plain, { font: _, size: _1, sizeComplex: _2, ...rest } = characterDifference(plain, BARE);
  // The font and the sizes are said even if they are the usual ones, so that nobody has to know what these are.
  return { font, size, sizeComplex, ...rest };
};
export const paragraphDefaults = (pard: ParagraphProps): ParagraphProps => paragraphDifference(pard, BARE_PARAGRAPH);
