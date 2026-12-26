import { expect, test } from 'vitest';
import * as inEquations from '../../core/math/in-text.ts';
import { insertStructure } from '../../core/math/edit/index.ts';
import { toLinear } from '../../core/math/linear/write.ts';
import { equationIn } from '../../core/math/omml.ts';
import { caret, select, type TextSelection } from '../../core/text/edit/index.ts';
import { paragraph, plainText } from '../../core/text/text.ts';
import { revisionsIn } from '../edit/revisions.ts';
import { wordDocument } from '../layout/testing.ts';
import type { WordDocument } from '../model.ts';
import { placeOf, selectedRects } from './moving.ts';
import { chartAround, isDrawn } from './selection.ts';
import { box, drawn, FIRST, floats, holding, letter, sit } from './testing.ts';

const EQUALS = { key: '=', altKey: true }, page = { section: { width: 600, height: 800 } };
const said = ({ body }: WordDocument): string => plainText(body, (embed) => (embed.type === 'math' ? `[${toLinear(equationIn(embed as unknown as { omml: string }))}]` : '<>'));

async function begin(text: string, offset: number, more: Parameters<typeof sit>[2] = {}) {
  const desk = await sit(wordDocument([paragraph(text), paragraph('below')], page), caret(['body'], offset), { equations: inEquations.setEquations, inEquations, ...more });
  desk.key({ key: 'Alt', altKey: true });
  await desk.equations.load();
  return { ...desk, said: () => said(desk.editor.document), place: () => placeOf(desk.layout(), desk.editor.selection!)! };
}

test('Alt and = begins an equation, which is typed, left with the arrow and gone into again', async () => {
  const { key, type, press, said, place, editor, layout } = await begin('So . And', 3);
  key(EQUALS);
  const { page, x, height } = place();
  expect([page, x > 10, height > 5]).toEqual([0, true, true]);
  type('a^2 +b');
  expect([said(), place().x > x]).toEqual(['So [a^2+b]. And\nbelow', true]);
  press({ does: 'move', to: 'right', extend: false });
  expect(editor.selection).toEqual(caret(['body'], 4));
  press({ does: 'move', to: 'left', extend: false }, { does: 'move', to: 'left', extend: true });
  expect(selectedRects(layout(), editor.selection!)).toHaveLength(1);
  type('c');
  press({ does: 'move', to: 'down', extend: false });
  expect([said(), (editor.selection as TextSelection).equation]).toEqual(['So [a^2+c]. And\nbelow', undefined]);
  expect((editor.selection as TextSelection).focus.offset).toBeGreaterThan(8);
});

test('one alone in its paragraph is centered; a structure from a button; the pointer goes into it and drags out of it', async () => {
  const desk = await begin('', 0), { commands, editor, said, place, drag, layout } = desk;
  desk.done(commands.newEquation(editor.document, editor.selection!));
  desk.done(commands.onEquation(insertStructure({ type: 'fraction', numerator: [], denominator: [] }))(editor.document, editor.selection!));
  desk.type('a');
  desk.press({ does: 'tab', back: false });
  desk.type('b');
  expect([said(), JSON.stringify(editor.document.body).includes('"display":"centerGroup"')]).toEqual(['[a/b]\nbelow', true]);
  const { x, y, height } = place();
  desk.press('escape');
  const [found] = selectedRects(layout(), editor.selection!);
  expect(found!.rects[0]!.x + found!.matrix[4]).toBeLessThan(x);
  drag([[x, y + height / 2]]);
  expect((editor.selection as TextSelection).equation?.focus.row).toEqual([0, 0, 1]);
  drag([[x, y + height / 2], [x + 100, y + 60], [x + 100, y + 80]]);
  expect(editor.selection).toMatchObject({ anchor: { offset: 0 }, focus: { offset: expect.any(Number) as number } });
  expect((editor.selection as TextSelection).focus.offset).toBeGreaterThan(1);
});

test('while changes are tracked those in an old equation are recorded in it', async () => {
  const who = { author: 'Ann', date: '2026-01-01T00:00:00Z' };
  let isOn = false;
  const { key, type, press, editor, input, said } = await begin('ab', 1, { recording: () => (isOn ? who : undefined) });
  key(EQUALS);
  type('xy');
  isOn = true;
  input({ does: 'delete', unit: 'letter', direction: -1 });
  type('z');
  expect(said()).toContain('z');
  expect(revisionsIn(editor.document).map(({ kind, of, revision }) => [kind, of, revision.author])).toEqual([['inserted', 'equation', 'Ann'], ['deleted', 'equation', 'Ann']]);
  press('escape');
  expect(editor.selection).toEqual(select(['body'], 1, 2));
});

test('in the shape that is selected, and in no chart', async () => {
  const { key, type, equations, editor, drawing } = await sit(letter(holding(box('5', { geometry: { preset: 'rect' }, frame: { x: 0, y: 0, width: 80, height: 60 } }), floats)), drawn(FIRST), { equations: inEquations.setEquations, inEquations });
  await equations.load();
  expect(key(EQUALS)).toBe(true);
  type('x');
  expect([isDrawn(editor.selection!), chartAround(editor.selection as TextSelection), JSON.stringify(drawing()).includes('x</m:t>')]).toEqual([false, undefined, true]);
});
