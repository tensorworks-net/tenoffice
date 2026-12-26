// Random commands on random presentations: never an error, always a valid presentation, all of it can be taken back, and
// what two people do at the same time comes to the same valid presentation for both.
import { afterEach, expect, test } from 'vitest';
import { dice, pick } from '../../../test/dice.ts';
import { loadPresets } from '../../core/drawing/geometry/presets.ts';
import { select, typeText } from '../../core/text/edit/index.ts';
import { applyAll, get, type Path } from '../../core/document/op.ts';
import { Editor } from '../../core/edit/index.ts';
import { equal } from '../../core/equal.ts';
import { fixedFonts } from '../../core/fonts/fixed-fonts.ts';
import type { Shape } from '../../core/drawing/model.ts';
import { isRichText, plainText, richText, textLength } from '../../core/text/text.ts';
import { createPresentation } from '../create.ts';
import type { SlideEnvironment } from '../layout/index.ts';
import type { Presentation } from '../model.ts';
import { fits, moveSlides, deleteSlides, repair, selectSlides, validate } from './index.ts';
import { randomEdit, randomPresentation, seedIds } from './testing.ts';

const RUNS = Number(process.env['FUZZ'] ?? 4), FIRST = Number(process.env['SEED'] ?? 1);
const environment: SlideEnvironment = { fonts: fixedFonts(), presets: await loadPresets() };
let restore = (): void => {};
afterEach(() => restore());

// The places of a selection that are not in the document.
function* nowhere(selection: unknown, document: Presentation): Generator<string> {
  if (typeof selection !== 'object' || selection === null) return;
  const { path, offset = 0 } = selection as { path?: Path; offset?: number };
  if (!Array.isArray(path)) for (const value of Object.values(selection)) yield* nowhere(value, document);
  else if (path.length) {
    const found = get(document, path as Path);
    if (found === undefined || (isRichText(found) && offset >= textLength(found))) yield `${path.join('/')} ${offset} is selected`;
  }
}

// Files stay when what brought them is undone, for others may use them by then.
const bare = ({ media: _, ...rest }: Presentation): object => rest;
const same = (a: Presentation, b: Presentation): boolean => equal(bare(a), bare(b));

test(`${RUNS} random sessions leave valid presentations, and undo takes all of it back`, () => {
  for (let seed = FIRST; seed < FIRST + RUNS; seed++) {
    const roll = dice(seed);
    restore = seedIds(roll);
    const start = randomPresentation(roll), editor = new Editor<Presentation>(start, { client: 1, fits }), done: string[] = [];
    expect([...validate(start)], `seed ${seed}`).toEqual([]);
    for (let step = 0; step < 25; step++) {
      const { document } = editor;
      let made: ReturnType<typeof randomEdit>;
      try { made = randomEdit(document, roll, environment); } catch (error) { throw new Error(`seed ${seed}, step ${step}, after ${done.join(' ')}`, { cause: error }); }
      if (!made) continue;
      done.push(made.name);
      const label = `seed ${seed}, step ${step}: ${done.join(' ')}`;
      editor.apply(made.edit.ops);
      if (!equal(editor.document, applyAll(document, made.edit.ops))) expect(editor.document, label).toEqual(applyAll(document, made.edit.ops));
      expect([...validate(editor.document)], label).toEqual([]);
      expect([...nowhere(made.edit.selection, editor.document)], label).toEqual([]);
      if (roll(6) === 0 && editor.document !== document) { const now = editor.document; editor.undo(); if (!same(editor.document, document)) expect(bare(editor.document), `${label}, undone`).toEqual(bare(document)); editor.redo(); if (!equal(editor.document, now)) expect(editor.document, `${label}, redone`).toEqual(now); }
    }
    while (editor.canUndo) editor.undo();
    if (!same(editor.document, start)) expect(bare(editor.document), `seed ${seed}, all undone: ${done.join(' ')}`).toEqual(bare(start));
    restore();
  }
}, 600_000);

test(`${RUNS} sessions of two people come to the same valid presentation`, () => {
  for (let seed = FIRST; seed < FIRST + RUNS; seed++) {
    const roll = dice(seed + 1e6);
    restore = seedIds(roll);
    const start = randomPresentation(roll), people = [1, 2].map((client) => new Editor<Presentation>(start, { client, fits })), done: string[] = [];
    for (let round = 0; round < 6; round++) {
      for (const [who, editor] of people.entries()) for (let i = roll(4); i >= 0; i--) {
        if (roll(8) === 0) { editor.undo(); done.push(`${who}:undo`); continue; }
        let made: ReturnType<typeof randomEdit>;
        try { made = randomEdit(editor.document, roll, environment); } catch (error) { throw new Error(`seed ${seed}, round ${round}, after ${done.join(' ')}`, { cause: error }); }
        if (made) { editor.apply(made.edit.ops); done.push(`${who}:${made.name}`); }
      }
      const [a, b] = people as [Editor<Presentation>, Editor<Presentation>], label = `seed ${seed}, round ${round}: ${done.join(' ')}`;
      a.merge(b.changes(a.version));
      b.merge(a.changes(b.version));
      if (!equal(a.document, b.document)) expect(a.document, label).toEqual(b.document);
      const mended = applyAll(a.document, repair(a.document));
      expect([...validate(mended)], label).toEqual([]);
      if (pick(roll, [true, false])) { a.apply(repair(a.document)); b.apply(repair(b.document)); a.merge(b.changes(a.version)); b.merge(a.changes(b.version)); expect([...validate(applyAll(a.document, repair(a.document)))], `${label}, both repaired`).toEqual([]); }
    }
    restore();
  }
}, 600_000);

// ---- moving ----

const blank = createPresentation(), box = (text: string): Shape => ({ type: 'shape', id: '2', text: richText(text) });
const deck: Presentation = { ...blank, slides: ['a', 'b', 'c', 'd'].map((name, i) => ({ id: String(256 + i), layout: Object.keys(blank.layouts)[0]!, shapes: [box(name)] })) };
const read = ({ slides }: Presentation): string => slides.map(({ shapes }) => plainText((shapes[0] as Shape).text!)).join(' ');
function both(one: (editor: Editor<Presentation>) => void, two: (editor: Editor<Presentation>) => void, then?: (editor: Editor<Presentation>) => void): string {
  const [a, b] = [new Editor<Presentation>(deck, { client: 1, fits }), new Editor<Presentation>(deck, { client: 2, fits })];
  one(a);
  two(b);
  a.merge(b.changes(a.version));
  b.merge(a.changes(b.version));
  if (then) { then(a); b.merge(a.changes(b.version)); }
  expect(b.document).toEqual(a.document);
  expect([...validate(a.document)]).toEqual([]);
  return read(a.document);
}
const moves = (from: number, to: number) => (editor: Editor<Presentation>): void => editor.apply(moveSlides(editor.document, selectSlides(from), to).ops);
const types = (slide: number, text: string) => (editor: Editor<Presentation>): void => editor.apply(typeText(editor.document, select(['slides', slide, 'shapes', 0, 'text'], 1, 1), text).ops);

test('two people moving the same slide leave it once', () => {
  expect(['b c a d', 'b c d a']).toContain(both(moves(0, 3), moves(0, 4)));
});
test('what is typed on a slide goes with it when it is moved', () => {
  expect(both(moves(0, 4), types(0, '!'))).toBe('b c d a!');
});
test('a slide that one moves and another deletes is gone', () => {
  expect(both(moves(0, 4), (editor) => editor.apply(deleteSlides(editor.document, selectSlides(0)).ops))).toBe('b c d');
});
test('a move that is undone leaves what others did there', () => {
  expect(both(moves(0, 4), types(0, '!'), (editor) => editor.undo())).toBe('a! b c d');
  expect(both(moves(0, 4), moves(1, 0), (editor) => editor.undo())).toBe('b a c d');
});
