// What typing turns into by itself: '--' into a dash, straight quotes into curly ones, addresses into links. Whoever wants this calls
// `inputRule` after each letter that has been typed, and makes what comes out an edit of its own, so that undo gives back what was typed.
// The rules here are for any text. What makes a list or a line is up to the application, and stands before them.
import { entryOf } from '../../entries.ts';
import type { CharacterProps, Hyperlink } from '../properties.ts';
import { isParagraph, type Paragraph } from '../text.ts';
import type { TextContext } from './context.ts';
import { formatText, formattingOf } from './format.ts';
import { lettersOf } from './letters.ts';
import { edited, paragraphsIn } from './pieces.ts';
import { isCaret, mapSelection, select, textOf, type TextEdit, type TextRange, type TextSelection } from './selection.ts';
import { typeText } from './type.ts';

// How the application does what a rule comes to.
export interface RuleHands<D> {
  readonly typeText: (document: D, selection: TextSelection, text: string) => TextEdit;
  readonly formatText: (document: D, selection: TextSelection, change: CharacterProps) => TextEdit;
  readonly setLink: (document: D, selection: TextSelection, link: Hyperlink) => TextEdit;
  readonly linkAt: (document: D, selection: TextSelection) => unknown; // undefined: there is none
  readonly languageAt: (document: D, selection: TextSelection) => string | undefined;
}
export const handsOf = <D>(context: TextContext<D>): RuleHands<D> => ({
  typeText,
  formatText: (document, selection, change) => formatText(document, selection, context, change),
  setLink: (document, selection, link) => formatText(document, selection, context, { link }),
  linkAt: (document, selection) => formattingOf(document, selection, context).character.props.link,
  languageAt: (document, selection) => formattingOf(document, selection, context).character.props.language,
});

export interface Typed<D> {
  readonly document: D;
  readonly selection: TextSelection;       // the caret after what was typed
  readonly paragraph: Paragraph;           // that it was typed in. After Enter, the one before
  readonly before: Paragraph | undefined;  // the one above it
  readonly range: TextRange;               // what the rule has found
  readonly match: RegExpExecArray;
  readonly hands: RuleHands<D>;
}

export interface InputRule<D> {
  readonly name: string;
  readonly typed: RegExp;                  // the last letter, '\n' for Enter
  readonly match: RegExp;                  // the paragraph up to there, which it ends
  readonly apply: (typed: Typed<D>) => TextEdit | undefined;
}
// For the text of any application.
export type LetterRule = Omit<InputRule<never>, 'apply'> & { readonly apply: <D>(typed: Typed<D>) => TextEdit | undefined };

const RECENT = 1000;                       // letters before the caret that a rule sees

// What the first rule makes of it, if there is one.
export function inputRule<D>(document: D, selection: TextSelection, rules: readonly InputRule<D>[], hands: RuleHands<D>): TextEdit | undefined {
  if (!isCaret(selection)) return undefined;
  const { path, offset } = selection.focus, text = textOf(document, path), { blocks } = text, [at] = paragraphsIn(text, offset, offset);
  if (!at) return undefined;
  const above = blocks[at.index - 1], entered = offset === at.start && isParagraph(above) && !above.open;
  const paragraph = entered ? above : at.paragraph, letters = entered ? `${lettersOf(above).slice(-RECENT)}\n` : lettersOf(paragraph).slice(Math.max(0, offset - at.start - RECENT), offset - at.start), start = offset - letters.length;
  const typed = letters.slice(-1), before = blocks[at.index - (entered ? 2 : 1)];
  for (const rule of rules) {
    const match = rule.typed.test(typed) ? rule.match.exec(letters) : null;
    const edit = match && rule.apply({ document, selection, paragraph, before: isParagraph(before) ? before : undefined, range: { path, from: start + match.index, to: start + match.index + match[0].length }, match, hands });
    if (edit && (edit.ops.length || edit.selection.pending !== selection.pending)) return edit;
  }
  return undefined;
}

// ---- letters ----

// Another text in place of a part of what was found.
function exchange<D>({ document, selection, range: { path, from }, hands }: Typed<D>, start: number, length: number, text: string): TextEdit {
  const { ops } = hands.typeText(document, select(path, from + start, from + start + length), text);
  return { ops, selection: mapSelection(selection, ops) };
}
const becomes = (of: (match: RegExpExecArray) => string | undefined) => <D>(typed: Typed<D>): TextEdit | undefined => {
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

const languageOf = <D>({ document, selection, hands }: Typed<D>): string => hands.languageAt(document, selection) ?? 'en-US';

function curly<D>(typed: Typed<D>): TextEdit {
  const { match: [, before = '', quote] } = typed, opens = !before || /[\s([{<\u2013\u2014\u201c\u201e\u2018\u201a\u00ab-]/.test(before);
  const [open, close, openSingle, closeSingle] = entryOf(QUOTES, languageOf(typed).slice(0, 2).toLowerCase()) ?? QUOTES['en']!;
  // Between two letters it is an apostrophe.
  const apostrophe = !opens && /\p{L}|\p{N}/u.test(before);
  return exchange(typed, before.length, 1, quote === '"' ? (opens ? open : close) : opens ? openSingle : apostrophe ? '\u2019' : closeSingle);
}

// ---- links and ordinals ----

function linked<D>({ document, selection, range: { path, from }, match, hands }: Typed<D>): TextEdit | undefined {
  const [all, found = ''] = match, address = found.replace(/(?<![.,;:!?'\u2019\u201d])[.,;:!?'\u2019\u201d]+$/, ''), start = from + all.indexOf(found);
  const url = /^www\./i.test(address) ? `http://${address}` : /^[a-z]+:/i.test(address) ? address : `mailto:${address}`, range = select(path, start, start + address.length);
  if (hands.linkAt(document, range)) return undefined;
  const { ops } = hands.setLink(document, range, { url });
  return { ops, selection };
}

function raised<D>(typed: Typed<D>): TextEdit | undefined {
  const { document, selection, range: { path, to }, match: [, letters = ''], hands } = typed;
  if (!/^en\b/i.test(languageOf(typed))) return undefined;
  return { ops: hands.formatText(document, select(path, to - 1 - letters.length, to - 1), { script: 'super' }).ops, selection };
}

// ---- capitals and mistakes ----

// What a full stop does not end a sentence after, besides single letters and numbers.
const SHORT = /(?:^|[^\p{L}])(?:abb|abs|approx|art|bzgl|bzw|ca|cf|dept|dr|ed|esp|est|etc|evtl|excl|fig|ggf|hr|inc|incl|inkl|jr|kap|max|min|mr|mrs|ms|no|nr|pag|pp|prof|resp|sog|sr|st|str|tab|tel|usw|vgl|vol|vs|zzgl)$/iu;

function capital<D>(typed: Typed<D>): TextEdit | undefined {
  const [all, before = '', first = ''] = typed.match;
  return before.endsWith('.') && SHORT.test(before.slice(0, -1)) ? undefined : exchange(typed, before.length + all.slice(before.length).indexOf(first), 1, first.toUpperCase());
}

// ---- all of them ----

export const LETTER_RULES: readonly LetterRule[] = [
  { name: 'signs', typed: /[.)>]/, match: /(?:<?-?->|==>|<=>|<--|\.\.\.|\((?:c|r|tm)\))$/i, apply: becomes(([all]) => entryOf(SIGNS, all.toLowerCase())) },
  { name: 'fractions', typed: /[\s,;)]/, match: /(?<![\d/.,])([13]\/[24])[\s,;)]$/, apply: becomes(([, all = '']) => entryOf(SIGNS, all)) },
  { name: 'dash', typed: /[^\s-]/, match: /[^\s-](--)[^\s->]$/, apply: becomes(() => '\u2014') },
  { name: 'dash between words', typed: /[^\s-]/, match: /[^\s-] (--?) [^\s->]$/, apply: becomes(() => '\u2013') },
  { name: 'quotes', typed: /["']/, match: /([^]?)(["'])$/, apply: curly },
  { name: 'ordinals', typed: /[\s.,;)]/, match: /(?<=\b\d*(?:1(?<!11)(?=st)|2(?<!12)(?=nd)|3(?<!13)(?=rd)|\d(?=th)))(st|nd|rd|th)[\s.,;)]$/, apply: raised },
  { name: 'links', typed: /\s/, match: /(?<![^\s([{<"'\u201c\u2018])((?:https?:\/\/|ftp:\/\/|mailto:|www\.)[^\s<>"]{2,}|[\w.+-]+@[\w-]+(?:\.[\w-]+)+)\s$/i, apply: linked },
];

// Sentences begin with a capital, words have but one, and English says I. For those who want it, after the others:
// `[...LETTER_RULES, ...CAPITALS, ...EMPHASIS, replacing({ teh: 'the' })]`.
export const CAPITALS: readonly LetterRule[] = [
  { name: 'sentences', typed: /[\s.,;:!?]/, match: /(^|(?:[^\s.\p{N}]{2,20}[.!?]|[^\s.][!?])["'\u201d\u2019)\u00bb]{0,9}(?=\s))\s*["'\u201c\u2018(\u00ab]?(\p{Ll})[\p{Ll}\p{M}'\u2019]*[\s,;:!?]$/u, apply: capital },
  { name: 'two capitals', typed: /[\s.,;:!?]/, match: /(?<![\p{L}\p{N}])\p{Lu}(\p{Lu})(?!s[^\p{Ll}])\p{Ll}+[\s.,;:!?]$/u, apply: (typed) => exchange(typed, 1, 1, typed.match[1]!.toLowerCase()) },
  { name: 'I', typed: /[\s'\u2019]/, match: /(?<=^|[\s"\u201c\u2018(])i[\s'\u2019]$/, apply: (typed) => (/^en\b/i.test(languageOf(typed)) ? exchange(typed, 0, 1, 'I') : undefined) },
];

// *bold* and _italic_ as they are written where there is only plain text. For those who want it, as in Word.
export const EMPHASIS: readonly LetterRule[] = [{
  name: 'emphasis', typed: /[*_]/, match: /(?<![\p{L}\p{N}*_])([*_])(?=[^\s*_])[^*_]*(?<=\S)\1$/u,
  apply({ document, selection, range: { path, from, to }, match: [, sign], hands }) {
    const change = sign === '*' ? { bold: true } : { italic: true }, plain = sign === '*' ? { bold: null, boldComplex: null } : { italic: null, italicComplex: null };
    const { ops } = hands.formatText(document, select(path, from + 1, to - 1), change);
    return { ops: [...ops, ...edited(path, [{ at: from, delete: 1 }, { at: to - 1, delete: 1 }])], selection: { ...select(path, to - 2), pending: { ...selection.pending, ...plain } } };
  },
}];

// Words to be put in place of others. Written with a capital they come with one.
export const replacing = (words: Readonly<Record<string, string>>): LetterRule => ({
  name: 'words', typed: /[\s.,;:!?)]/, match: /(?<![\p{L}\p{N}])([\p{L}\p{N}][\p{L}\p{N}'\u2019-]*)[\s.,;:!?)]$/u,
  apply: becomes(([, word = '']) => {
    const small = word.charAt(0).toLowerCase() + word.slice(1), found = entryOf(words, word) ?? entryOf(words, small);
    return found !== undefined && word !== small && entryOf(words, word) === undefined ? found.charAt(0).toUpperCase() + found.slice(1) : found;
  }),
});
