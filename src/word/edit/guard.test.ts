import { expect, test } from 'vitest';
import { applyAll } from '../../core/document/op.ts';
import { edited, select } from '../../core/text/edit/index.ts';
import { embedded, paragraph, run, type Inline } from '../../core/text/text.ts';
import type { ControlStart, FormField, SectionProps, WordDocument } from '../model.ts';
import { addComment } from './comments.ts';
import { toggleCheckbox } from './controls.ts';
import { nextPlace } from './filling.ts';
import { canEdit, guarded, mayDo } from './guard.ts';
import { tab } from './keys.ts';
import { setSettings } from './properties.ts';
import { at, document, done, table } from './testing.ts';
import { backspace, deleteSelection, typeText } from './text.ts';

const object = (type: string, props: object = {}): Inline => embedded({ type, ...props } as never);
const control = (props: Partial<ControlStart>, ...content: readonly Inline[]): Inline[] => [object('controlStart', { kind: 'richText', ...props }), ...content, object('controlEnd')];
const form = (form: FormField, ...content: readonly Inline[]): Inline[] => [object('fieldStart', { instruction: 'FORM', form }), ...content, object('fieldEnd')];
const protectedFor = (type: 'readOnly' | 'comments' | 'trackedChanges' | 'forms', ...blocks: Parameters<typeof document>[0] & object[]): WordDocument => {
  const start = document(blocks);
  return { ...start, settings: { ...start.settings, protection: { type, enforced: true } } };
};
const may = (value: WordDocument, ...places: readonly string[]): boolean[] => places.map((place) => { const here = at(value, place); return mayDo(value, typeText(value, here, 'x').ops); });

test('a control whose content is locked can go, but not be changed', () => {
  const start = document([paragraph([run('ab'), ...control({ lock: 'content' }, run('cd')), run('ef')])]);
  expect(['a|b', 'c|d', 'e|f'].map((place) => canEdit(start, at(start, place)))).toEqual([true, false, true]);
  expect(may(start, 'a|b', 'c|d', 'e|f')).toEqual([true, false, true]);
  expect(mayDo(start, backspace(start, at(start, '|ef')).ops)).toBe(false);
  expect(mayDo(start, deleteSelection(start, at(start, 'a[b', 'e]f')).ops)).toBe(true);
});

test('one that is locked itself can be changed, but not go', () => {
  const start = document([paragraph([run('ab'), ...control({ lock: 'control' }, run('cd')), run('ef')])]), all = at(start, 'a[b', 'e]f');
  expect(may(start, 'c|d')).toEqual([true]);
  expect(mayDo(start, deleteSelection(start, all).ops)).toBe(false);
  expect(guarded(start, all, deleteSelection(start, all))).toEqual({ ops: [], selection: all });
});

test('of what is grouped only the controls in it', () => {
  const start = document([paragraph([...control({ kind: 'group' }, run('ab'), ...control({}, run('cd')), run('ef'))])]);
  expect(may(start, 'a|b', 'c|d', 'e|f')).toEqual([false, true, false]);
});

test('what is in a table in a locked control is locked too, after other changes as well', () => {
  const start = document([paragraph('ab'), object('controlStart', { kind: 'richText', lock: 'content', block: true }).embed as never, table([['cd']]), object('controlEnd', { block: true }).embed as never, paragraph('ef')]);
  expect(may(start, 'a|b', 'c|d', 'e|f')).toEqual([true, false, true]);
  const before = edited(['body'], [{ at: 0, insert: [{ insert: 'x' }] }]), after = applyAll(start, before);
  expect(mayDo(start, [...before, ...typeText(after, at(after, 'c|d'), 'y').ops])).toBe(false);
});

test('a protected document: what somebody may edit, comments, or what is recorded', () => {
  const words = paragraph([run('ab'), object('permissionStart', { id: '1' }), run('cd'), object('permissionEnd', { id: '1' }), run('ef')]);
  const read = protectedFor('readOnly', words), comments = protectedFor('comments', words), changes = protectedFor('trackedChanges', words);
  expect(['a|b', 'c|d', 'e|f'].map((place) => canEdit(read, at(read, place)))).toEqual([false, true, false]);
  expect([may(read, 'a|b', 'c|d'), may(comments, 'a|b', 'c|d'), may(changes, 'a|b')]).toEqual([[false, true], [false, true], [true]]);
  const comment = (value: WordDocument) => mayDo(value, addComment(value, at(value, '[ab]'), { author: 'Ann', text: 'Why?' }).ops);
  expect([comment(read), comment(comments)]).toEqual([false, true]);
  expect(mayDo(read, setSettings(read, undefined, { protection: null }).ops)).toBe(true);
});

test('a form: only its places, and the sections that are left open', () => {
  const start = protectedFor('forms', paragraph([run('ab'), ...form({ type: 'text' }, run('cd')), run('ef'), ...control({ kind: 'checkbox', checked: false }, run('gh'))]));
  expect(may(start, 'a|b', 'c|d', 'e|f')).toEqual([false, true, false]);
  expect(mayDo(start, toggleCheckbox(start, at(start, 'a|b'), ['body', 8]).ops)).toBe(true);
  const section = { ...start.section, formProtected: false } satisfies SectionProps, open = protectedFor('forms', paragraph('ab', { section } as never), paragraph('cd'));
  expect(may(open, 'a|b', 'c|d')).toEqual([true, false]);
});

test('Tab goes from one place of a form to the next, in tables as well', () => {
  const start = protectedFor('forms', paragraph([run('a'), ...form({ type: 'text', maxLength: 3 }, run('bc')), ...form({ type: 'checkbox' }), ...form({ type: 'text', enabled: false }, run('no'))]),
    table([[paragraph([...control({ kind: 'text' }, run('d'))])]].map((row) => row.map((cell) => ({ blocks: [cell] })))), paragraph('e'));
  let selection = select(['body'], 0);
  const seen = Array.from({ length: 4 }, () => { ({ selection } = tab(start, selection)); return [selection.anchor.path.length, selection.anchor.offset, selection.focus.offset]; });
  expect(seen).toEqual([[1, 2, 4], [1, 5, 7], [7, 1, 2], [1, 2, 4]]);
  expect(nextPlace(start, selection, -1)!.focus.path).toHaveLength(7);
  const typed = done(start, typeText(start, selection, 'wxyz'));
  expect(typed.text).toContain('a<fieldStart>wxy<fieldEnd>');
  expect(typeText(typed.document, typed.selection, 'z').ops).toEqual([]);
});

test('the space bar ticks the box of an old form', () => {
  const start = protectedFor('forms', paragraph([...form({ type: 'checkbox', default: true })])), box = nextPlace(start, select(['body'], 0), 1)!;
  const { document: after } = done(start, typeText(start, box, ' '));
  expect(after.body.blocks[0]).toMatchObject({ content: [{ embed: { form: { checked: false } } }, {}] });
});
