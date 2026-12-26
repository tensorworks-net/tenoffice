import { expect, test } from 'vitest';
import { shape } from '../../../core/drawing/edit/index.ts';
import { painters } from '../../../core/drawing/paint/testing.ts';
import { fixedFonts } from '../../../core/fonts/fixed-fonts.ts';
import type { Commands, Pointer, Press } from '../../../core/text/edit/input/index.ts';
import { createPresentation } from '../../create.ts';
import { editPresentation, selectSlides } from '../../edit/index.ts';
import type { Presentation } from '../../model.ts';
import { overviewCommands, type Dragging } from './index.ts';
import type { PresentationSelection } from '../selection.ts';

const blank = createPresentation(), under = Object.keys(blank.layouts)[0]!;
const named = (...names: readonly string[]): Presentation => ({ ...blank, slides: names.map((name, i) => ({ id: String(256 + i), name, layout: under, shapes: [{ ...shape('rect', { x: 0, y: 0, width: 9, height: 9 }), id: '2' }] })) });

// Somebody at the list, where each slide is ten pixels high.
function sit(columns = 1) {
  const editor = editPresentation<PresentationSelection>(named('a', 'b', 'c', 'd', 'e')), dragging: Dragging = { goal: undefined };
  const commands = overviewCommands({
    editor, current: () => 0, columns: () => columns, environment: () => ({ fonts: fixedFonts(), ...painters }),
    slideAt: ({ clientY }) => { const index = Math.floor(clientY / 10); return index >= 0 && index < editor.document.slides.length ? { index, isBehind: clientY % 10 >= 5 } : undefined; },
  }, dragging) as Required<Commands<Presentation, PresentationSelection>>;
  const done = (edit: ReturnType<typeof commands.press>): void => { if (edit) editor.apply(edit.ops, { selection: edit.selection }); };
  return {
    editor, commands, dragging,
    press: (press: Press) => { done(commands.press(editor.document, editor.selection!, press)); },
    enter: () => { done(commands.input(editor.document, editor.selection!, { does: 'enter' })); },
    drag(from: number, to: number, keys: { readonly shiftKey?: boolean; readonly ctrlKey?: boolean } = {}) {
      const before = editor.selection, eventAt = (clientY: number): MouseEvent => ({ shiftKey: false, ctrlKey: false, metaKey: false, altKey: false, clientX: 0, clientY, ...keys }) as MouseEvent, down = eventAt(from);
      const tell = (at: number, phase: Pointer<PresentationSelection>['phase']): void => { done(commands.point(editor.document, editor.selection, { event: eventAt(at), phase, clicks: 1, down, before })); };
      tell(from, 'down');
      if (to !== from) tell(to, 'drag');
      const { goal } = dragging;
      tell(to, 'up');
      return goal;
    },
    copy: async () => { await commands.paste({}, []); return commands.copy(editor.document, editor.selection!)!; },
    paste: async (clipboard: Awaited<ReturnType<typeof commands.copy>>) => { done((await commands.paste(clipboard!, []))?.(editor.document, editor.selection!)); },
    get order() { return editor.document.slides.map(({ name = '-' }) => name).join(''); },
    get chosen() { const { selection } = editor; return selection && 'slides' in selection ? selection.slides.map(({ path }) => path[1]).join('') : ''; },
  };
}

test('keys go from slide to slide, with Shift over several, with Ctrl they take the slide along', () => {
  const me = sit();
  me.press({ does: 'move', to: 'down', extend: false });
  me.press({ does: 'move', to: 'down', extend: true });
  me.press({ does: 'move', to: 'down', extend: true });
  expect(me.chosen).toBe('123');
  me.press({ does: 'move', to: 'up', extend: true });
  expect(me.chosen).toBe('12');
  me.press({ does: 'move', to: 'down', reach: 'far', extend: false });
  expect([me.order, me.chosen]).toEqual(['adbce', '23']);
  me.press({ does: 'move', to: 'home', reach: 'far', extend: false });
  expect([me.order, me.chosen]).toEqual(['bcade', '01']);
  me.press({ does: 'move', to: 'up', reach: 'far', extend: false });
  expect(me.order).toBe('bcade');
});

test('in rows a key leads to the slide below, if there is one', () => {
  const me = sit(3);
  me.press({ does: 'move', to: 'down', extend: false });
  expect(me.chosen).toBe('3');
  me.press({ does: 'move', to: 'down', extend: false });
  expect(me.chosen).toBe('3');
  me.press({ does: 'move', to: 'end', extend: false });
  expect(me.chosen).toBe('4');
});

test('Enter adds a slide, Ctrl+D a copy, Delete takes them away', () => {
  const me = sit();
  me.press({ does: 'move', to: 'down', extend: false });
  me.enter();
  expect([me.order, me.chosen]).toEqual(['ab-cde', '2']);
  me.press({ does: 'delete', back: false });
  expect([me.order, me.chosen]).toEqual(['abcde', '2']);
  const edit = me.commands.key(me.editor.document, me.editor.selection!, { key: 'd', code: 'KeyD', ctrlKey: true, shiftKey: false, altKey: false, metaKey: false })!;
  me.editor.apply(edit.ops, { selection: edit.selection });
  expect([me.order, me.chosen]).toEqual(['abccde', '3']);
  me.press({ does: 'all' });
  me.press({ does: 'delete', back: false });
  expect([me.order, me.chosen]).toEqual(['', '']);
});

test('the pointer chooses, and drags what is chosen', () => {
  const me = sit();
  me.drag(12, 12);
  me.drag(32, 32, { shiftKey: true });
  expect(me.chosen).toBe('123');
  me.drag(22, 22, { ctrlKey: true });
  expect(me.chosen).toBe('13');
  expect(me.drag(12, 48)).toBe(5);
  expect([me.order, me.chosen, me.dragging.goal]).toEqual(['acebd', '34', undefined]);
  me.drag(32, 32);
  expect(me.chosen).toBe('3');
  expect(me.drag(32, 2, { ctrlKey: true })).toBe(0);
  expect([me.order, me.chosen]).toEqual(['bacebd', '0']);
  me.drag(2, 200); // away from them all
  expect(me.order).toBe('bacebd');
});

test('slides are copied, and come after those that are chosen', async () => {
  const me = sit();
  me.editor.selection = selectSlides(3, 1);
  const clipboard = await me.copy();
  me.editor.selection = selectSlides(0);
  await me.paste(clipboard);
  expect([me.order, me.chosen]).toEqual(['abdbcde', '12']);
});
