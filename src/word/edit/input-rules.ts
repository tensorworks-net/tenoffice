// What typing turns into by itself: '* ' at the start of a paragraph into a bullet, three dashes into a line, and what
// core/text/edit/rules.ts has for letters. Whoever wants this calls `inputRule` after each letter that has been typed, and makes
// what comes out an edit of its own, so that undo gives back what was typed.
import { chain } from '../../core/document/op.ts';
import { entryOf } from '../../core/entries.ts';
import { caret, edited, inputRule as firstRule, LETTER_RULES, mapSelection, type InputRule as Rule, type RuleHands, type TextEdit, type TextSelection, type Typed as Any } from '../../core/text/edit/index.ts';
import type { ListLevel, WordDocument } from '../model.ts';
import { formatParagraphs, formattingOf, formatText } from './format.ts';
import { bulletLevels, listAt, numberLevels, toggleList } from './lists.ts';
import { linkAt, setLink } from './marks.ts';
import { typeText } from './text.ts';

export { CAPITALS, EMPHASIS, replacing } from '../../core/text/edit/index.ts';
export type Typed = Any<WordDocument>;
export type InputRule = Rule<WordDocument>;

const HANDS: RuleHands<WordDocument> = { typeText, formatText, setLink, linkAt, languageAt: (document, selection) => formattingOf(document, selection).character.props.language };

// What the first rule makes of it, if there is one.
export const inputRule = (document: WordDocument, selection: TextSelection, rules: readonly InputRule[] = INPUT_RULES): TextEdit | undefined => firstRule(document, selection, rules, HANDS);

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

// ---- lines ----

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

// ---- all of them ----

export const INPUT_RULES: readonly InputRule[] = [
  { name: 'bullets', typed: / /, match: /^([*\u2022>\u2013-]) $/, apply: (typed) => listed(typed, 'bullet', entryOf(BULLETS, typed.match[1]!) ? bulletLevels([{ text: entryOf(BULLETS, typed.match[1]!)! }]) : undefined) },
  { name: 'numbers', typed: / /, match: /^(\(?)(\d{1,3}|[aAiI])([.)]) $/, apply: numbered },
  { name: 'line', typed: /\n/, match: /^(?:-{3,}|_{3,}|={3,}|\*{3,}|~{3,}|#{3,})\n$/, apply: ruled },
  ...LETTER_RULES,
];
