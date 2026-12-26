import { expect, test } from 'vitest';
import type { Shape } from '../../core/drawing/model.ts';
import { textBox } from '../../core/drawing/edit/index.ts';
import { OFFICE_THEME } from '../../core/drawing/office-theme.ts';
import { painters } from '../../core/drawing/paint/testing.ts';
import { fixedFonts } from '../../core/fonts/fixed-fonts.ts';
import { caret, typeText } from '../../core/text/edit/index.ts';
import type { Clipboard } from '../../core/text/edit/input/index.ts';
import { isParagraph, plainText, type RichText } from '../../core/text/text.ts';
import { createPresentation } from '../create.ts';
import { editPresentation, selectSlides } from '../edit/index.ts';
import type { SlideEnvironment } from '../layout/index.ts';
import type { Presentation } from '../model.ts';
import { sheetOf } from '../resolve/index.ts';
import { onText, slideInput, type PresentationSelection, type SlideInput } from './index.ts';
import { overviewCommands, overviewInput } from './overview/index.ts';
import { Person } from './testing.ts';

const environment: SlideEnvironment = { fonts: fixedFonts(), ...painters }, blank = createPresentation();
const on = (base: Presentation, text: string): Presentation => ({
  ...base, slides: [{ id: '256', layout: Object.keys(base.layouts)[0]!, shapes: [{ ...textBox({ x: 100, y: 100, width: 200, height: 50 }, text), id: '2', fill: { type: 'solid', color: { theme: 'accent1' } } }] }],
});
const red: Presentation = { ...blank, themes: Object.fromEntries(Object.entries(blank.themes).map(([id, theme]) => [id, { ...theme, colors: { ...OFFICE_THEME.colors, accent1: { rgb: 'FF0000' } }, minor: { latin: 'Georgia', eastAsian: '', complex: '' } }])) };

// What is copied in the red one, and somebody who has another open.
async function between(copy: (me: Person) => void): Promise<{ readonly clipboard: Clipboard; readonly input: SlideInput; readonly shapes: () => readonly Shape[] }> {
  const there = new Person(on(red, 'one two'), environment), editor = editPresentation<PresentationSelection>(on(blank, 'here'));
  copy(there);
  const clipboard = (await there.copy())!, input = slideInput({ editor, sheet: () => ['slides', 0], environment: () => environment, pointAt: () => [0, 0] });
  return { clipboard, input, shapes: () => editor.document.slides[0]!.shapes as readonly Shape[] };
}
const says = ({ text }: Shape): string => plainText(text!).replace(/\n$/, ''), fontsIn = ({ blocks }: RichText) => blocks.filter(isParagraph).flatMap(({ content }) => content.map(({ props }) => props.font?.latin));

test('shapes have the looks of where they are pasted, until those that they had are asked for, or only their words', async () => {
  const { clipboard, input, shapes } = await between((me) => { me.editor.selection = { drawings: [{ path: ['slides', 0, 'shapes', 0] }] }; });
  expect(input.pasted).toBe(undefined);
  expect(await input.paste(clipboard)).toBe(true);
  expect([input.pasted, shapes().map(({ fill }) => fill)]).toEqual(['destination', [{ type: 'solid', color: { theme: 'accent1' } }, { type: 'solid', color: { theme: 'accent1' } }]]);
  expect(await input.pasteAs('source')).toBe(true);
  expect([input.pasted, shapes().length, shapes()[1]!.fill]).toEqual(['source', 2, { type: 'solid', color: { rgb: 'FF0000' } }]);
  expect(await input.pasteAs('text')).toBe(true);
  expect([input.pasted, shapes().map(says), shapes()[1]!.fill]).toEqual(['text', ['here', 'one two'], { type: 'none' }]);
  input.undo();
  expect([input.pasted, shapes().length, await input.pasteAs('source')]).toEqual([undefined, 1, false]);
});

test('text too', async () => {
  const { clipboard, input, shapes } = await between((me) => { me.doubleClick([110, 115]); });
  input.select(caret(['slides', 0, 'shapes', 0, 'text'], 4));
  await input.paste(clipboard);
  const [pasted] = shapes(), words = says(pasted!);
  expect(words).toMatch(/^here \w+$/);
  expect(fontsIn(pasted!.text!)).not.toContain('Georgia');
  await input.pasteAs('source');
  expect(says(shapes()[0]!)).toBe(words);
  expect(fontsIn(shapes()[0]!.text!)).toContain('Georgia');
});

test('a word that is pasted where nobody writes is a whole paragraph in a box of its own', async () => {
  const { clipboard, input, shapes } = await between((me) => { me.doubleClick([110, 115]); });
  await input.paste(clipboard);
  const { text } = shapes()[1]!;
  expect([plainText(text!).trim(), text!.blocks.length, 'open' in text!.blocks[0]!]).toEqual(['one', 1, false]);
});

test('slides in the list of them', async () => {
  const from = editPresentation<PresentationSelection>(on(red, 'x')), to = editPresentation<PresentationSelection>(on(blank, 'here')), sides = [from, to].map((editor) => {
    editor.selection = selectSlides(0);
    return { editor, current: () => 0, slideAt: () => undefined, environment: () => environment };
  }), commands = overviewCommands(sides[0]!, { goal: undefined }), input = overviewInput(sides[1]!), themes = () => to.document.slides.map((slide) => sheetOf(to.document, slide).theme.minor.latin);
  await commands.paste({}, []);            // loads what copies
  await input.paste(commands.copy!(from.document, from.selection!)!);
  const [own] = themes();
  expect([input.pasted, themes(), input.chosen]).toEqual(['destination', [own, own], [1]]);
  await input.pasteAs('source');
  expect([input.pasted, themes(), input.chosen]).toEqual(['source', [own, 'Georgia'], [1]]);
});

test('who goes on working has no more choice, and what others do meanwhile stays', async () => {
  const { clipboard, input, shapes } = await between((me) => { me.editor.selection = { drawings: [{ path: ['slides', 0, 'shapes', 0] }] }; });
  await input.paste(clipboard);
  const waiting = input.pasteAs('source');
  input.select(caret(['slides', 0, 'shapes', 0, 'text'], 0));
  input.run(onText((document, selection) => typeText(document, selection, 'x')));
  expect([await waiting, input.pasted, shapes().map(says), shapes()[1]!.fill]).toEqual([false, undefined, ['xhere', 'one two'], { type: 'solid', color: { theme: 'accent1' } }]);
  expect(await input.paste({ 'image/none': 'x' })).toBe(false);
});
