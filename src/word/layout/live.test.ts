import { expect, test } from 'vitest';
import { fixedFonts } from '../../core/fonts/fixed-fonts.ts';
import type { LiveParts } from '../../core/paint/pages.ts';
import type { Field, Item, Page, Scene } from '../../core/paint/scene.ts';
import { embedded, paragraph, richText, run, type Block } from '../../core/text/text.ts';
import type { ControlStart, FormField, WordDocument } from '../model.ts';
import { pages } from './index.ts';
import { livePage } from './live.ts';
import { type Parts, wordDocument } from './testing.ts';

const show = (body: readonly Block[], parts: LiveParts, more?: Parts): Page[] => [...pages(wordDocument(body, more) as WordDocument, { fonts: fixedFonts(), live: livePage(parts) })];
const fieldsIn = (scene: Scene): Field[] => scene.flatMap((item: Item) => (item.type === 'group' ? [...(item.field ? [item.field] : []), ...fieldsIn(item.items)] : []));
const control = (start: Omit<ControlStart, 'type'>, text: string): Block => paragraph([run('Ask: '), embedded({ type: 'controlStart', ...start } as ControlStart), run(text), embedded({ type: 'controlEnd' })]);
const form = (field: FormField, text = ''): Block => paragraph([embedded({ type: 'fieldStart', instruction: '', form: field } as never), run(text), embedded({ type: 'fieldEnd' })]);

test('content controls can be filled in, but for those that are locked', () => {
  const [page] = show([
    control({ kind: 'text', tag: 'name', alias: 'Your name' }, 'Ann'),
    control({ kind: 'text', placeholder: true }, 'Click here'),
    control({ kind: 'text', lock: 'content' }, 'fixed'),
    control({ kind: 'dropdown', items: [{ text: 'Red', value: 'r' }, { text: 'Blue', value: 'b' }] }, 'Blue'),
  ], { fields: true });
  expect(fieldsIn(page!.scene)).toMatchObject([
    { kind: 'text', name: 'name', label: 'Your name', value: 'Ann' }, { kind: 'text', name: 'Text 1', value: '' }, { kind: 'choice', name: 'Choice 2', value: 'Blue', choices: [{ text: 'Red', value: 'r' }, { text: 'Blue', value: 'b' }], open: false },
  ]);
  expect(fieldsIn(show([control({ kind: 'text' }, 'Ann')], { notes: true })[0]!.scene)).toEqual([]);
});

test('a box to tick has its other look too', () => {
  const symbols = { checked: { text: 'X' }, unchecked: { text: 'O' } }, [page] = show([control({ kind: 'checkbox', checked: false, symbols } as never, 'O')], { fields: true });
  const [{ checked, other }] = fieldsIn(page!.scene) as [Field];
  expect([checked, JSON.stringify(other).includes('"X"')]).toEqual([false, true]);
});

test('a legacy checkbox keeps its frame and toggles the thinner cross in a PDF', () => {
  const strokes = (scene: Scene): number[] => scene.flatMap((item) =>
    item.type === 'group' ? strokes(item.items) : item.type === 'path' && item.stroke ? [item.stroke.width] : []);
  for (const checked of [true, false]) {
    const [page] = show([form({ type: 'checkbox', default: checked })], { fields: true });
    const [field] = fieldsIn(page!.scene);
    expect(field!.checked).toBe(checked);
    expect(strokes(page!.scene)).toEqual(checked ? [0.75, 0.5] : [0.75]);
    expect(strokes(field!.other!)).toEqual(checked ? [0.75] : [0.75, 0.5]);
  }
});

test('the older form fields too', () => {
  const [page] = show([form({ type: 'text', name: 'City', maxLength: 5 } as FormField, 'Rome'), form({ type: 'dropdown', entries: ['a', 'b'], selected: 1 } as FormField), form({ type: 'text', enabled: false } as FormField, 'x')], { fields: true });
  expect(fieldsIn(page!.scene)).toMatchObject([{ kind: 'text', name: 'City', value: 'Rome', longest: 5 }, { kind: 'choice', value: 'b', choices: [{ text: 'a' }, { text: 'b' }] }]);
});

test('comments are notes on their words, with what was answered', () => {
  const comment = (text: string, author: string, parent?: string) => ({ author, content: richText([paragraph(text)]), ...(parent && { parent }) });
  const body = [paragraph('first'), paragraph([run('a '), embedded({ type: 'commentStart', id: '1' } as never), run('word'), embedded({ type: 'commentEnd', id: '1' } as never), run(' more')])];
  const [page] = show(body, { notes: true }, { comments: { 1: comment('Why?', 'Ann'), 2: comment('So', 'Bob', '1') } } as never), [note] = page!.notes!;
  expect([page!.notes!.length, note!.text, note!.author]).toEqual([1, 'Why?\n\nBob: So', 'Ann']);
  expect(note!.on).toHaveLength(1);
  expect(note!.on![0]!.width).toBeGreaterThan(0);
  expect(show(body, { fields: true })[0]!.notes).toBeUndefined();
});
