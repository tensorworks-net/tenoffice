import { expect, test } from 'vitest';
import { applyAll, type Edit } from '../../../document/op.ts';
import { plainText, richText } from '../../../text/text.ts';
import type { DiagramFrame, DiagramPoint } from '../../model.ts';
import { addPoint, demote, joinPoint, movePoints, placePoints, pointPath, promote, removePoints, selectPoints, setPointLook, splitPoint, type DiagramSelection } from './points.ts';

// 'A >B >>C >D* E': a point for each word, below the one before it that has fewer marks. * is an assistant.
interface Page { readonly shapes: readonly DiagramFrame[] }
const page = (outline: string): Page => ({ shapes: [{ type: 'diagram', id: '1', parts: {}, content: {
  points: outline.split(' ').map((word): DiagramPoint => {
    const [, marks = '', name = '', star] = /^(>*)(\w*)(\*?)$/.exec(word)!;
    return { id: name, level: marks.length, text: richText(name), ...(star && { assistant: true }) };
  }),
} }] });
const said = ({ shapes: [diagram] }: Page): string => diagram!.content!.points.map(({ level, text, assistant }) => '>'.repeat(level) + (plainText(text) || '-') + (assistant ? '*' : '')).join(' ');
const AT = ['shapes', 0];
const at = (outline: string, name: string): number => outline.split(' ').findIndex((word) => word.replace(/[>*]/g, '') === name);

// The outline after a command on the points of these names, with those that are selected then in brackets.
function after(outline: string, names: string, command: (document: Page, selection: DiagramSelection) => Edit<DiagramSelection>): string {
  const document = page(outline), { ops, selection } = command(document, selectPoints(AT, ...names.split(' ').filter(Boolean).map((name) => at(outline, name))));
  const words = said(applyAll(document, ops)).split(' ');
  for (const { path } of selection.points) words[path.at(-1) as number] = `[${words[path.at(-1) as number]}]`;
  return words.join(' ');
}

test('new points come beside, above and below another, with what is below that in mind', () => {
  const add = (where: Parameters<typeof addPoint>[2]) => after('A >B >C D', 'A', (document, selection) => addPoint(document, selection, where));
  expect(add('after')).toBe('A >B >C [-] D');
  expect(add('before')).toBe('[-] A >B >C D');
  expect(add('above')).toBe('[-] >A >>B >>C D');
  expect(add('below')).toBe('A >B >C [>-] D');
  expect(add('assistant')).toBe('A [>-*] >B >C D');
  expect(after('A >H* >B', 'A', (document, selection) => addPoint(document, selection, 'assistant'))).toBe('A >H* [>-*] >B');
  expect(after('A >B', '', (document, selection) => addPoint(document, selection))).toBe('A >B [-]');
});

test('the first below a point that is removed takes its place', () => {
  expect(after('A >B >>C >D E', 'A', removePoints)).toBe('[B] >C >D E');
  expect(after('A >B >>C >D E', 'A B', removePoints)).toBe('[C] >D E');
  expect(after('A >B >>C >D E', 'B', (document, selection) => removePoints(document, selection, true))).toBe('A [>D] E');
  expect(after('A', 'A', (document, selection) => removePoints(document, selection))).toBe('');
});

test('points go up and down a level with all that is below them', () => {
  expect(after('A >B >>C >D', 'B', promote)).toBe('A [B] >C >D');
  expect(after('A B >C', 'B', demote)).toBe('A [>B] >>C');
  expect(after('A B C', 'B C', demote)).toBe('A [>B] [>C]');
  expect(after('A >B', 'B', demote)).toBe('A [>B]'); // there is nothing that it could be below
  expect(after('A >H* >B', 'H', promote)).toBe('A [H] >B');
});

test('points move past their neighbors, and on to those below the next', () => {
  const up = (outline: string, names: string) => after(outline, names, (document, selection) => movePoints(document, selection, 'up')), down = (outline: string, names: string) => after(outline, names, (document, selection) => movePoints(document, selection, 'down'));
  expect(up('A >B C >D', 'C')).toBe('[C] >D A >B');
  expect(down('A >B C >D', 'A')).toBe('C >D [A] >B');
  expect(up('A >B C >D', 'D')).toBe('A >B [>D] C');
  expect(down('A >B C >D', 'B')).toBe('A C [>B] >D');
  expect(up('A B C', 'A B')).toBe('[A] [B] C');
  expect(up('A B C', 'B C')).toBe('[B] [C] A');
  expect(down('A B C', 'A B')).toBe('C [A] [B]');
  expect(down('A >B', 'B')).toBe('A [>B]');
});

test('dragged points go next to another or below it, but not into themselves', () => {
  const place = (names: string, target: string, where: 'before' | 'after' | 'below') => after('A >B >>C D >E', names, (document, selection) => placePoints(document, selection, { path: pointPath(AT, at('A >B >>C D >E', target)) }, where));
  expect(place('B', 'D', 'below')).toBe('A D >E [>B] >>C');
  expect(place('B', 'A', 'before')).toBe('[B] >C A D >E');
  expect(place('D', 'C', 'after')).toBe('A >B >>C [>>D] >>>E');
  expect(place('A', 'C', 'below')).toBe('[A] >B >>C D >E');
  expect(place('C E', 'A', 'before')).toBe('[C] [E] A >B D');
});

test('a point is divided in two at the caret, and joined again', () => {
  const document = page('Alpha >B'), { ops, selection } = splitPoint(document, { path: [...pointPath(AT, 0), 'text'], offset: 2 }), divided = applyAll(document, ops);
  expect(said(divided)).toBe('Al pha >B');
  expect(selection.focus).toMatchObject({ path: [...pointPath(AT, 1), 'text'], offset: 0 });
  const joined = joinPoint(divided, { path: [...pointPath(AT, 1), 'text'], offset: 0 });
  expect(said(applyAll(divided, joined.ops))).toBe('Alpha >B');
  expect(joined.selection.focus).toMatchObject({ path: [...pointPath(AT, 0), 'text'], offset: 2 });
  expect(said(applyAll(document, splitPoint(document, { path: [...pointPath(AT, 1), 'text'], offset: 1 }).ops))).toBe('Alpha >B >-');
  // The caret may be behind what others have left of the text.
  expect(said(applyAll(document, splitPoint(document, { path: [...pointPath(AT, 1), 'text'], offset: 9 }).ops))).toBe('Alpha >B >-');
  expect(applyAll(document, splitPoint(document, { path: [...pointPath(AT, 1), 'text'], offset: 9 }).ops).shapes[0]!.content!.points[2]!.text).toEqual(richText(''));
});

test('looks of a point are set one by one, and taken away', () => {
  const fill = { type: 'none' } as const, line = { width: 2 }, look = (document: Page) => document.shapes[0]!.content!.points[1]!.look, on = selectPoints(AT, 1);
  const filled = applyAll(page('A B'), setPointLook(page('A B'), on, { fill }).ops);
  expect(look(filled)).toEqual({ fill });
  const both = applyAll(filled, setPointLook(filled, on, { line }).ops);
  expect(look(both)).toEqual({ fill, line });
  expect(look(applyAll(both, setPointLook(both, on, { fill: null }).ops))).toEqual({ line });
  expect(look(applyAll(both, setPointLook(both, on).ops))).toBeUndefined();
});
