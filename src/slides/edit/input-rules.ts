// What typing on a slide turns into by itself: '* ' or '1. ' at the start of a paragraph into a list, and what core/text/edit/rules.ts
// has for letters. Whoever wants this calls `inputRule` after each letter that has been typed, and makes what comes out an edit of its
// own, so that undo gives back what was typed.
import { chain } from '../../core/document/op.ts';
import { entryOf } from '../../core/entries.ts';
import { caret, edited, handsOf, inputRule as firstRule, LETTER_RULES, type InputRule as Rule, type TextEdit, type TextSelection, type Typed } from '../../core/text/edit/index.ts';
import type { Bullet } from '../../core/text/properties.ts';
import type { Paragraph } from '../../core/text/text.ts';
import type { Presentation } from '../model.ts';
import { ownerOf, TEXT } from './context.ts';
import { toggleBullets } from './text.ts';

export { CAPITALS, EMPHASIS, replacing } from '../../core/text/edit/index.ts';
export type InputRule = Rule<Presentation>;

// What the first rule makes of it, if there is one.
export const inputRule = (document: Presentation, selection: TextSelection, context = TEXT, rules: readonly InputRule[] = INPUT_RULES): TextEdit | undefined =>
  firstRule(document, selection, rules, handsOf(context));

const SIGNS: Readonly<Record<string, string>> = { '-': '-', '\u2013': '\u2013', '>': '\u27a2' };
const FORMATS: Readonly<Record<string, string>> = { a: 'alphaLc', A: 'alphaUc', i: 'romanLc', I: 'romanUc' };

const bulletOf = (document: Presentation, { range: { path } }: Typed<Presentation>, paragraph: Paragraph): Bullet | undefined => {
  const { bullet } = TEXT.paragraph(document, path, paragraph);
  return bullet?.type && bullet.type !== 'none' ? bullet : undefined;
};

// Takes away what was typed for it, and makes the paragraph an item. A title is none, and a diagram makes its own.
function listed(typed: Typed<Presentation>, bullet: Bullet | undefined): TextEdit | undefined {
  const { document, selection, paragraph, range: { path, from, to } } = typed, drawing = ownerOf(document, path)?.drawing;
  const isTitle = drawing?.type === 'shape' && /^(title|centeredTitle)$/.test(drawing.placeholder?.type ?? '');
  if (!bullet || isTitle || drawing?.type === 'diagram' || bulletOf(document, typed, paragraph)) return undefined;
  return chain<Presentation, TextSelection>(document, selection,
    () => ({ ops: edited(path, [{ at: from, delete: to - from }]), selection: caret(path, from) }),
    (document, selection) => toggleBullets(document, selection, bullet));
}

// A number that does not begin a list goes on with the one before it.
function numbered(typed: Typed<Presentation>): TextEdit | undefined {
  const { match: [, open = '', number = '', close = ''], document, before } = typed, above = before && bulletOf(document, typed, before);
  if (open && close === '.') return undefined;
  if (/\d/.test(number) && Number(number) !== 1) return listed(typed, above?.type === 'number' ? above : undefined);
  return listed(typed, { type: 'number', scheme: `${entryOf(FORMATS, number) ?? 'arabic'}${open ? 'ParenBoth' : close === '.' ? 'Period' : 'ParenR'}` });
}

export const INPUT_RULES: readonly InputRule[] = [
  { name: 'bullets', typed: / /, match: /^([*\u2022>\u2013-]) $/, apply: (typed) => listed(typed, { type: 'character', text: entryOf(SIGNS, typed.match[1]!) ?? '\u2022' }) },
  { name: 'numbers', typed: / /, match: /^(\(?)(\d{1,3}|[aAiI])([.)]) $/, apply: numbered },
  ...LETTER_RULES,
];
