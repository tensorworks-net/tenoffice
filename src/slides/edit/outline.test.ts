import { expect, test } from 'vitest';
import type { Shape } from '../../core/drawing/model.ts';
import { applyAll, type Edit } from '../../core/document/op.ts';
import { applyDelta } from '../../core/text/delta.ts';
import { paragraph, plainText, richText, run, type RichText } from '../../core/text/text.ts';
import { dice, pick } from '../../../test/dice.ts';
import { createPresentation } from '../create.ts';
import type { Presentation, Slide } from '../model.ts';
import { matchUp } from './matches.ts';
import { insertOutline, joinSlide, outlineOf, outlineText, setOutline, splitSlide } from './outline.ts';
import { linesOf, rewrite, type OutlineLine } from './rewrite.ts';

const blank = createPresentation(), content = Object.keys(blank.layouts).find((id) => blank.layouts[id]!.type === 'obj')!;
const after = <D>(document: D, { ops }: Edit<unknown>): D => applyAll(document, ops);
const textOf = (lines: readonly OutlineLine[]): RichText => ({ blocks: lines.map(({ text, level }) => paragraph(text, level ? { level } : {})) });
const slide = (id: string, title: string, ...lines: string[]): Slide => ({
  id, layout: content, shapes: [
    { type: 'shape', id: '2', placeholder: { type: 'title' }, text: richText(title) } as Shape,
    { type: 'shape', id: '3', placeholder: { type: 'object', index: 1 }, text: lines.length ? textOf(lines.map((line) => ({ text: line.trimStart(), level: line.length - line.trimStart().length }))) : richText() } as Shape,
    { type: 'shape', id: '9' },
  ],
});
const deck: Presentation = { ...blank, slides: [slide('1', 'One', 'a', ' b', 'c'), slide('2', 'Two', 'd'), slide('3', 'Three')] };
const OUTLINE = 'One\n\ta\n\t\tb\n\tc\nTwo\n\td\nThree';
const ids = ({ slides }: Presentation): string => slides.map(({ id }) => (id.length === 1 ? id : '+')).join('');

test('lines that two lists share are found in order', () => {
  expect(matchUp([...'abcdef'], [...'abxdef'])).toEqual([[0, 0], [1, 1], [3, 3], [4, 4], [5, 5]]);
  expect(matchUp([...'abc'], [...'cab'])).toEqual([[0, 1], [1, 2]]);
  expect(matchUp([...'xxaxx'], [...'xax'])).toEqual([[0, 0], [2, 1], [4, 2]]);
  expect(matchUp([], ['a'])).toEqual([]);
});

test('a text becomes other lines by writing only what differs', () => {
  const text: RichText = { blocks: [paragraph([run('bold', { bold: true }), run(' words')], { align: 'center' }), paragraph('two', { level: 1 }), paragraph('three')] };
  const delta = rewrite(text, [{ text: 'bolder words', level: 0 }, { text: 'three', level: 2 }]), next = applyDelta(text, delta);
  expect(linesOf(next)).toEqual([{ text: 'bolder words', level: 0 }, { text: 'three', level: 2 }]);
  expect(next.blocks[0]).toEqual(paragraph([run('bolder', { bold: true }), run(' words')], { align: 'center' }));
  expect(rewrite(text, linesOf(text))).toEqual([]);
});

test('whatever the lines were and will be', () => {
  for (let seed = 1; seed <= 1500; seed++) {
    const roll = dice(seed), lines = (least: number): OutlineLine[] => Array.from({ length: least + roll(6) }, () => ({ text: pick(roll, ['', 'a', 'b', 'ab', 'abc', 'x y']), level: roll(3) }));
    const [old, now] = [lines(1), lines(0)];
    expect(linesOf(applyDelta(textOf(old), rewrite(textOf(old), now))), `seed ${seed}`).toEqual(now.length ? now : [{ text: '', level: 0 }]);
  }
});

test('titles and bullets make the outline', () => {
  expect(outlineText(deck)).toBe(OUTLINE);
  expect(outlineOf(deck)[0]!.bodies[0]!.path).toEqual(['slides', 0, 'shapes', 1, 'text']);
  expect(setOutline(deck, undefined, OUTLINE).ops).toEqual([]);
});

test('an outline that comes back changes what differs, and slides are known wherever they went', () => {
  const typed = setOutline(deck, undefined, OUTLINE.replace('\tc', '\tc!'));
  expect(typed.ops).toEqual([{ path: ['slides', 0, 'shapes', 1, 'text'], delta: [{ retain: 5 }, { insert: '!' }] }]);
  const moved = after(deck, setOutline(deck, undefined, 'Three\nOne\n\ta\nNew\n\tx\nTwo'));
  expect(ids(moved)).toBe('31+2');
  expect(outlineText(moved)).toBe('Three\nOne\n\ta\nNew\n\tx\nTwo');
  expect(moved.slides[1]!.shapes).toHaveLength(3);
  expect(ids(after(deck, setOutline(deck, undefined, 'One\nThree')))).toBe('13');
  const renamed = after(deck, setOutline(deck, undefined, OUTLINE.replace('Two', 'Second')));
  expect(ids(renamed)).toBe('123');
  expect(after(deck, setOutline(deck, undefined, '')).slides).toEqual([]);
});

test('and any outline comes back as it was given', () => {
  for (let seed = 1; seed <= 300; seed++) {
    const roll = dice(seed), text = Array.from({ length: 1 + roll(5) }, () => [pick(roll, ['One', 'Two', 'Three', 'New', 'Two']), ...Array.from({ length: roll(4) }, () => '\t'.repeat(1 + roll(3)) + pick(roll, [...'abcdx']))].join('\n')).join('\n');
    expect(outlineText(after(deck, setOutline(deck, undefined, text))), `seed ${seed}`).toBe(text);
  }
});

test('slides are made from an outline', () => {
  const made = after(deck, insertOutline(deck, 1, 'X\n\ty\n\t\tz'));
  expect(ids(made)).toBe('1+23');
  expect(outlineText(made)).toBe('One\n\ta\n\t\tb\n\tc\nX\n\ty\n\t\tz\nTwo\n\td\nThree');
});

test('nothing that was written is lost where the layout has no place for it', () => {
  const without = (...ids: string[]) => applyAll(deck, ids.map((id) => ({ path: ['layouts', id, 'shapes'], set: [] }))), bare = without(content), path = ['slides', 0, 'shapes', 1, 'text'];
  expect(outlineText(after(bare, splitSlide(bare, { path, offset: 1 })))).toBe('One\na\n\tb\n\tc\nTwo\n\td\nThree');
  expect(splitSlide(without(...Object.keys(deck.layouts)), { path, offset: 1 }).ops).toEqual([]);
  expect(outlineText(after(bare, insertOutline(bare, 1, 'X\n\ty')))).toBe('One\n\ta\n\t\tb\n\tc\nX\n\ty\nTwo\n\td\nThree');
});

test('a bullet becomes a slide, and a slide bullets', () => {
  const path = ['slides', 0, 'shapes', 1, 'text'], edit = splitSlide(deck, { path, offset: 1 }), split = after(deck, edit);
  expect(outlineText(split)).toBe('One\na\n\tb\n\tc\nTwo\n\td\nThree');
  expect(edit.selection.focus).toEqual({ path: ['slides', 1, 'shapes', 0, 'text'], offset: 1 });
  expect(outlineText(after(deck, splitSlide(deck, { path, offset: 5 })))).toBe('One\n\ta\n\t\tb\nc\nTwo\n\td\nThree');
  const joined = after(deck, joinSlide(deck, 1));
  expect(outlineText(joined)).toBe('One\n\ta\n\t\tb\n\tc\n\tTwo\n\t\td\nThree');
  expect(plainText((joined.slides[0]!.shapes[1] as Shape).text!)).toBe('a\nb\nc\nTwo\nd');
  expect(outlineText(after(split, joinSlide(split, 1)))).toBe('One\n\ta\n\t\tb\n\t\tc\nTwo\n\td\nThree');
  expect(joinSlide(deck, 0).ops).toEqual([]);
  const shown = { ...deck, customShows: [{ id: '1', name: 'S', slides: ['1', '2'] }] };
  expect(after(shown, joinSlide(shown, 1)).customShows[0]!.slides).toEqual(['1']);
});
