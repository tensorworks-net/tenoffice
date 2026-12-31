// Random commands on random drawings: never an error, always a valid drawing with values that are right, all of it can be
// taken back, and what two people do at the same time comes to the same valid drawing for both.
import { afterEach, expect, test } from 'vitest';
import { dice, seedIds } from '../../../test/dice.ts';
import { applyAll } from '../../core/document/op.ts';
import { loadPresets } from '../../core/drawing/geometry/presets.ts';
import { equal } from '../../core/equal.ts';
import { fixedFonts } from '../../core/fonts/fixed-fonts.ts';
import { read, write } from '../files.ts';
import { measuring, pages } from '../layout/index.ts';
import type { VisioDocument } from '../model.ts';
import { editDrawing, fits, repair, settled, validate } from './index.ts';
import { randomDrawing, randomEdit } from './testing.ts';

const RUNS = Number(process.env['FUZZ'] ?? 4), FIRST = Number(process.env['SEED'] ?? 1);
const environment = { fonts: fixedFonts() }, presets = await loadPresets(), measure = measuring(environment), means = { presets, measure };
let restore = (): void => {};
afterEach(() => restore());

const bare = ({ media: _, ...rest }: VisioDocument): object => rest; // files stay when what brought them is undone

test(`${RUNS} random sessions leave valid drawings, and undo takes all of it back`, async () => {
  for (let seed = FIRST; seed < FIRST + RUNS; seed++) {
    const roll = dice(seed);
    restore = seedIds(roll);
    const start = randomDrawing(roll), editor = editDrawing(start, { client: 1 }), done: string[] = [];
    expect([...validate(start)], `seed ${seed}`).toEqual([]);
    for (let step = 0; step < 30; step++) {
      const { document } = editor;
      let made: ReturnType<typeof randomEdit>;
      try { made = randomEdit(document, roll, means); } catch (error) { throw new Error(`seed ${seed}, step ${step}, after ${done.join(' ')}`, { cause: error }); }
      if (!made) continue;
      done.push(made.name);
      const label = `seed ${seed}, step ${step}: ${done.join(' ')}`;
      for (const op of made.edit.ops) if ('set' in op) expect(fits(op.path.map((key) => (typeof key === 'number' ? '*' : key)), op.set), `${label}: ${op.path.join('/')} ${JSON.stringify(op.set)?.slice(0, 200)}`).toBe(true);
      editor.apply(made.edit.ops);
      expect([...validate(editor.document)], label).toEqual([]);
      // Nothing is left to be said again. The change that asks for it is of a property that no field shows
      const more = settled(editor.document, { ops: [{ path: ['properties', 'language'], set: `${step}` }], selection: undefined }, measure).ops.slice(1);
      expect(more.filter(({ path }) => !path.includes('text') && !path.includes('Field')), label).toEqual([]);
      // What puts back what was there is no step
      if (roll(6) === 0 && !equal(editor.document, document)) { const now = editor.document; editor.undo(); expect(equal(bare(editor.document), bare(document)), `${label}, undone`).toBe(true); editor.redo(); expect(equal(editor.document, now), `${label}, redone`).toBe(true); }
    }
    expect([...pages(editor.document, environment)].length, `seed ${seed}`).toBeGreaterThan(0);
    const back = await read(await write(editor.document)), again = await read(await write(back));
    expect(equal(again.pages, back.pages), `seed ${seed} is saved again as it was`).toBe(true);
    expect(back.comments ?? [], `seed ${seed}, comments`).toEqual((editor.document.comments ?? []).map((one) => ({ ...one, initials: one.initials ?? one.author[0] })));
    while (editor.canUndo) editor.undo();
    if (!equal(bare(editor.document), bare(start))) expect(bare(editor.document), `seed ${seed}, all undone: ${done.join(' ')}`).toEqual(bare(start));
    restore();
  }
}, 600_000);

test(`${RUNS} pairs of people at once come to the same valid drawing`, () => {
  for (let seed = FIRST; seed < FIRST + RUNS; seed++) {
    const roll = dice(seed + 1000);
    restore = seedIds(roll);
    const start = randomDrawing(roll), ann = editDrawing(start, { client: 1 }), bob = editDrawing(start, { client: 2 }), done: string[] = [];
    for (let round = 0; round < 6; round++) {
      const [seenByAnn, seenByBob] = [ann.version, bob.version];
      for (const [who, editor] of [['ann', ann], ['bob', bob]] as const) for (let i = 0; i < 1 + roll(3); i++) { const made = randomEdit(editor.document, roll, means); if (made) { done.push(`${who}:${made.name}`); editor.apply(made.edit.ops); } }
      const [fromAnn, fromBob] = [ann.changes(seenByBob), bob.changes(seenByAnn)];
      bob.merge(fromAnn);
      ann.merge(fromBob);
      const label = `seed ${seed}, round ${round}: ${done.join(' ')}`;
      if (!equal(ann.document, bob.document)) expect(ann.document, label).toEqual(bob.document);
      const ops = repair(ann.document, start), mended = applyAll(ann.document, ops);
      expect([...validate(mended, start)], label).toEqual([]);
      expect(mended.pages.some((page) => !page.background), label).toBe(true);
      if (ops.length) { ann.apply(ops); bob.merge(ann.changes(bob.version)); }
    }
    [...pages(ann.document, environment)];
    restore();
  }
}, 600_000);
