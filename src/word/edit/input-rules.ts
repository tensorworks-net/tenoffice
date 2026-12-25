// What typing turns into by itself: '* ' at the start of a paragraph into a bullet, '--' into a dash, straight quotes into
// curly ones, addresses into links. Whoever wants this calls `inputRule` after each letter that has been typed, and makes
// what comes out an edit of its own, so that undo gives back what was typed.
import { chain } from '../../core/document/op.ts';
import { entryOf } from '../../core/entries.ts';
import { caret, edited, isCaret, lettersOf, mapSelection, select, textOf, type TextEdit, type TextRange, type TextSelection } from '../../core/text/edit/index.ts';
import { isParagraph, type Paragraph } from '../../core/text/text.ts';
import type { ListLevel, WordDocument } from '../model.ts';
import { formatParagraphs, formattingOf, formatText } from './format.ts';
import { bulletLevels, listAt, numberLevels, toggleList } from './lists.ts';
import { linkAt, setLink } from './marks.ts';
import { paragraphAt, typeText } from './text.ts';

export interface Typed {
  readonly document: WordDocument;
  readonly selection: TextSelection;       // the caret after what was typed
  readonly paragraph: Paragraph;           // that it was typed in. After Enter, the one before
  readonly before: Paragraph | undefined;  // the one above it
  readonly range: TextRange;               // what the rule has found
  readonly match: RegExpExecArray;
}

export interface InputRule {
  readonly name: string;
  readonly typed: RegExp;                  // the last letter, '\n' for Enter
  readonly match: RegExp;                  // the paragraph up to there, which it ends
  readonly apply: (typed: Typed) => TextEdit | undefined;
}

const RECENT = 1000;                       // letters before the caret that a rule sees

// What the first rule makes of it, if there is one.
export function inputRule(document: WordDocument, selection: TextSelection, rules: readonly InputRule[] = INPUT_RULES): TextEdit | undefined {
  const at = paragraphAt(document, selection), { path, offset } = selection.focus;
  if (!at || !isCaret(selection)) return undefined;
  const { blocks } = textOf(document, path), above = blocks[at.index - 1], entered = offset === at.start && isParagraph(above) && !above.open;
  const paragraph = entered ? above : at.paragraph, letters = entered ? `${lettersOf(above).slice(-RECENT)}\n` : lettersOf(paragraph).slice(Math.max(0, offset - at.start - RECENT), offset - at.start), start = offset - letters.length;
  const typed = letters.slice(-1), before = blocks[at.index - (entered ? 2 : 1)];
  for (const rule of rules) {
    const match = rule.typed.test(typed) ? rule.match.exec(letters) : null;
    const edit = match && rule.apply({ document, selection, paragraph, before: isParagraph(before) ? before : undefined, range: { path, from: start + match.index, to: start + match.index + match[0].length }, match });
    if (edit?.ops.length) return edit;
  }
  return undefined;
}

// ---- lists ----

const BULLETS: Readonly<Record<string, string>> = { '-': '-', '\u2013': '\u2013', '>': '\u27a2' };
const FORMATS: Readonly<Record<string, string>> = { a: 'lowerLetter', A: 'upperLetter', i: 'lowerRoman', I: 'upperRoman' };

// Takes away what was typed for it, and makes the paragraph an item.
function listed({ document, selection, range: { path, from, to }, paragraph }: Typed, kind: 'bullet' | 'number', levels?: readonly ListLevel[]): TextEdit | undefined {
  if (listAt(document, paragraph.props)) return undefined;
  return chain(document, selection,
    () => ({ ops: edited(path, [{ at: from, delete: to - from }]), selection: caret(path, from) }),
    (document, selection) => toggleList(document, selection, kind, levels));
}

function numbered(typed: Typed): TextEdit | undefined {
  const { match: [, open = '', number = '', close = ''], document, before } = typed, above = before && listAt(document, before.props);
  if (/\d/.test(number)) return above?.kind === 'number' ? listed(typed, 'number') : Number(number) === 1 ? listed(typed, 'number', numberLevels(undefined, `${open}%${close}`)) : undefined;
  return listed(typed, 'number', numberLevels([entryOf(FORMATS, number)!, 'decimal', 'lowerLetter'], `${open}%${close}`));
}

// ---- letters ----

// Another text in place of a part of what was found.
function exchange({ document, selection, range: { path, from } }: Typed, start: number, length: number, text: string): TextEdit {
  const { ops } = typeText(document, select(path, from + start, from + start + length), text);
  return { ops, selection: mapSelection(selection, ops) };
}
const becomes = (of: (match: RegExpExecArray) => string | undefined) => (typed: Typed): TextEdit | undefined => {
  const [all, old = all] = typed.match, text = of(typed.match);
  return text === undefined ? undefined : exchange(typed, all.indexOf(old), old.length, text);
};

const SIGNS: Readonly<Record<string, string>> = {
  '...': '\u2026', '(c)': '\u00a9', '(r)': '\u00ae', '(tm)': '\u2122', '-->': '\u2192', '->': '\u2192', '<--': '\u2190', '<-->': '\u2194', '==>': '\u21d2', '<=>': '\u21d4', '1/2': '\u00bd', '1/4': '\u00bc', '3/4': '\u00be',
};

// Opening and closing, double and single.
const QUOTES: Readonly<Record<string, readonly [string, string, string, string]>> = {
  en: ['\u201c', '\u201d', '\u2018', '\u2019'], de: ['\u201e', '\u201c', '\u201a', '\u2018'], fr: ['\u00ab\u00a0', '\u00a0\u00bb', '\u2018', '\u2019'], es: ['\u00ab', '\u00bb', '\u201c', '\u201d'],
  it: ['\u00ab', '\u00bb', '\u201c', '\u201d'], pl: ['\u201e', '\u201d', '\u201a', '\u2019'], cs: ['\u201e', '\u201c', '\u201a', '\u2018'], ru: ['\u00ab', '\u00bb', '\u201e', '\u201c'], uk: ['\u00ab', '\u00bb', '\u201e', '\u201c'],
  sv: ['\u201d', '\u201d', '\u2019', '\u2019'], fi: ['\u201d', '\u201d', '\u2019', '\u2019'], da: ['\u201d', '\u201d', '\u2019', '\u2019'], nb: ['\u00ab', '\u00bb', '\u2018', '\u2019'], pt: ['\u201c', '\u201d', '\u2018', '\u2019'],
};

const languageOf = (document: WordDocument, selection: TextSelection): string => formattingOf(document, selection).character.props.language ?? 'en-US';

function curly(typed: Typed): TextEdit {
  const { document, selection, match: [, before = '', quote] } = typed, opens = !before || /[\s([{<\u2013\u2014\u201c\u201e\u2018\u201a\u00ab-]/.test(before);
  const [open, close, openSingle, closeSingle] = entryOf(QUOTES, languageOf(document, selection).slice(0, 2).toLowerCase()) ?? QUOTES['en']!;
  // Between two letters it is an apostrophe.
  const apostrophe = !opens && /\p{L}|\p{N}/u.test(before);
  return exchange(typed, before.length, 1, quote === '"' ? (opens ? open : close) : opens ? openSingle : apostrophe ? '\u2019' : closeSingle);
}

// ---- links and lines ----

function linked({ document, selection, range: { path, from }, match }: Typed): TextEdit | undefined {
  const [all, found = ''] = match, address = found.replace(/(?<![.,;:!?'\u2019\u201d])[.,;:!?'\u2019\u201d]+$/, ''), start = from + all.indexOf(found);
  const url = /^www\./i.test(address) ? `http://${address}` : /^[a-z]+:/i.test(address) ? address : `mailto:${address}`, range = select(path, start, start + address.length);
  if (linkAt(document, range)) return undefined;
  const { ops } = setLink(document, range, { url });
  return { ops, selection };
}

const LINES: Readonly<Record<string, { readonly style: string; readonly width: number }>> = {
  '-': { style: 'single', width: 0.75 }, _: { style: 'single', width: 1.5 }, '=': { style: 'double', width: 0.75 }, '*': { style: 'dotted', width: 2.25 }, '~': { style: 'wave', width: 0.75 }, '#': { style: 'thinThickThinMediumGap', width: 3 },
};

function ruled({ document, selection, range: { path, from, to }, match: [letters] }: Typed): TextEdit {
  return chain(document, selection,
    (document, selection) => ({ ops: formatParagraphs(document, caret(path, from), { borderBottom: { ...entryOf(LINES, letters.charAt(0))!, space: 1 } }).ops, selection }),
    (_, selection) => {
      const ops = edited(path, [{ at: from, delete: to - from - 1 }]);
      return { ops, selection: mapSelection(selection, ops) };
    });
}

function raised({ document, selection, range: { path, to }, match: [, letters = ''] }: Typed): TextEdit | undefined {
  if (!/^en\b/i.test(languageOf(document, selection))) return undefined;
  return { ops: formatText(document, select(path, to - 1 - letters.length, to - 1), { script: 'super' }).ops, selection };
}

// ---- capitals and mistakes ----

// What a full stop does not end a sentence after, besides single letters and numbers.
const SHORT = /(?:^|[^\p{L}])(?:abb|abs|approx|art|bzgl|bzw|ca|cf|dept|dr|ed|esp|est|etc|evtl|excl|fig|ggf|hr|inc|incl|inkl|jr|kap|max|min|mr|mrs|ms|no|nr|pag|pp|prof|resp|sog|sr|st|str|tab|tel|usw|vgl|vol|vs|zzgl)$/iu;

function capital(typed: Typed): TextEdit | undefined {
  const [all, before = '', first = ''] = typed.match;
  return before.endsWith('.') && SHORT.test(before.slice(0, -1)) ? undefined : exchange(typed, before.length + all.slice(before.length).indexOf(first), 1, first.toUpperCase());
}

// ---- all of them ----

export const INPUT_RULES: readonly InputRule[] = [
  { name: 'bullets', typed: / /, match: /^([*\u2022>\u2013-]) $/, apply: (typed) => listed(typed, 'bullet', entryOf(BULLETS, typed.match[1]!) ? bulletLevels([{ text: entryOf(BULLETS, typed.match[1]!)! }]) : undefined) },
  { name: 'numbers', typed: / /, match: /^(\(?)(\d{1,3}|[aAiI])([.)]) $/, apply: numbered },
  { name: 'line', typed: /\n/, match: /^(?:-{3,}|_{3,}|={3,}|\*{3,}|~{3,}|#{3,})\n$/, apply: ruled },
  { name: 'signs', typed: /[.)>]/, match: /(?:<?-?->|==>|<=>|<--|\.\.\.|\((?:c|r|tm)\))$/i, apply: becomes(([all]) => entryOf(SIGNS, all.toLowerCase())) },
  { name: 'fractions', typed: /[\s,;)]/, match: /(?<![\d/.,])([13]\/[24])[\s,;)]$/, apply: becomes(([, all = '']) => entryOf(SIGNS, all)) },
  { name: 'dash', typed: /[^\s-]/, match: /[^\s-](--)[^\s->]$/, apply: becomes(() => '\u2014') },
  { name: 'dash between words', typed: /[^\s-]/, match: /[^\s-] (--?) [^\s->]$/, apply: becomes(() => '\u2013') },
  { name: 'quotes', typed: /["']/, match: /([^]?)(["'])$/, apply: curly },
  { name: 'ordinals', typed: /[\s.,;)]/, match: /(?<=\b\d*(?:1(?<!11)(?=st)|2(?<!12)(?=nd)|3(?<!13)(?=rd)|\d(?=th)))(st|nd|rd|th)[\s.,;)]$/, apply: raised },
  { name: 'links', typed: /\s/, match: /(?<![^\s([{<"'\u201c\u2018])((?:https?:\/\/|ftp:\/\/|mailto:|www\.)[^\s<>"]{2,}|[\w.+-]+@[\w-]+(?:\.[\w-]+)+)\s$/i, apply: linked },
];

// Sentences begin with a capital, words have but one, and English says I. For those who want it, after the others:
// `inputRule(document, selection, [...INPUT_RULES, ...CAPITALS, replacing({ teh: 'the' })])`.
export const CAPITALS: readonly InputRule[] = [
  { name: 'sentences', typed: /[\s.,;:!?]/, match: /(^|(?:[^\s.\p{N}]{2,20}[.!?]|[^\s.][!?])["'\u201d\u2019)\u00bb]{0,9}(?=\s))\s*["'\u201c\u2018(\u00ab]?(\p{Ll})[\p{Ll}\p{M}'\u2019]*[\s,;:!?]$/u, apply: capital },
  { name: 'two capitals', typed: /[\s.,;:!?]/, match: /(?<![\p{L}\p{N}])\p{Lu}(\p{Lu})(?!s[^\p{Ll}])\p{Ll}+[\s.,;:!?]$/u, apply: (typed) => exchange(typed, 1, 1, typed.match[1]!.toLowerCase()) },
  { name: 'I', typed: /[\s'\u2019]/, match: /(?<=^|[\s"\u201c\u2018(])i[\s'\u2019]$/, apply: (typed) => (/^en\b/i.test(languageOf(typed.document, typed.selection)) ? exchange(typed, 0, 1, 'I') : undefined) },
];

// Words to be put in place of others. Written with a capital they come with one.
export const replacing = (words: Readonly<Record<string, string>>): InputRule => ({
  name: 'words', typed: /[\s.,;:!?)]/, match: /(?<![\p{L}\p{N}])([\p{L}\p{N}][\p{L}\p{N}'\u2019-]*)[\s.,;:!?)]$/u,
  apply: becomes(([, word = '']) => {
    const small = word.charAt(0).toLowerCase() + word.slice(1), found = entryOf(words, word) ?? entryOf(words, small);
    return found !== undefined && word !== small && entryOf(words, word) === undefined ? found.charAt(0).toUpperCase() + found.slice(1) : found;
  }),
});
