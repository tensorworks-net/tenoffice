// Random hands on random presentations, while somebody else changes them too: never an error, what is selected is there, the
// presentation stays valid, and all of it can be taken back.
import { afterEach, expect, test } from 'vitest';
import { dice, pick, type Dice } from '../../../test/dice.ts';
import { paintChart } from '../../core/chart/paint/paint.ts';
import { chartText } from '../../core/chart/paint/texts.ts';
import { applyAll, get, type Path } from '../../core/document/op.ts';
import { loadPresets } from '../../core/drawing/geometry/presets.ts';
import { shape, textBox } from '../../core/drawing/edit/index.ts';
import { cropping, eraser, highlighter, pen, PointEditing, pointByPoint, scribble } from '../../core/drawing/edit/pointer/modes/index.ts';
import type { Point } from '../../core/drawing/edit/transform.ts';
import { painters } from '../../core/drawing/paint/testing.ts';
import { equal } from '../../core/equal.ts';
import { fixedFonts } from '../../core/fonts/fixed-fonts.ts';
import { EQUATIONS } from '../../core/math/edit/testing.ts';
import * as inEquations from '../../core/math/in-text.ts';
import type { Clipboard, Input, Press } from '../../core/text/edit/input/index.ts';
import { isRichText, textLength } from '../../core/text/text.ts';
import { repair, validate } from '../edit/index.ts';
import { randomEdit, randomPresentation, seedIds } from '../edit/testing.ts';
import type { SlideEnvironment } from '../layout/index.ts';
import type { Presentation } from '../model.ts';
import { Person, type Keys } from './testing.ts';

const RUNS = Number(process.env['FUZZ'] ?? 4), FIRST = Number(process.env['SEED'] ?? 1);
const environment: SlideEnvironment = { fonts: fixedFonts(), ...painters, charts: paintChart, chartText, equations: inEquations.setEquations, inEquations, presets: await loadPresets() };
let restore = (): void => {};
afterEach(() => restore());

const PRESSES: readonly Press[] = [
  ...(['left', 'right', 'up', 'down', 'home', 'end'] as const).flatMap((to): Press[] => [{ does: 'move', to, extend: false }, { does: 'move', to, extend: true }, { does: 'move', to, reach: 'far', extend: false }]),
  { does: 'tab', back: false }, { does: 'tab', back: true }, { does: 'enter', held: 'command' }, { does: 'all' }, { does: 'escape' }, { does: 'edit' }, { does: 'drawings' }, { does: 'delete', back: true },
];
const INPUTS: readonly Input[] = [
  { does: 'enter' }, { does: 'lineBreak' }, { does: 'cut' }, { does: 'toggle', what: 'bold' },
  ...(['letter', 'word', 'line'] as const).flatMap((unit): Input[] => [{ does: 'delete', unit, direction: -1 }, { does: 'delete', unit, direction: 1 }]),
];
const TOOLS = [{ make: (frame: Parameters<typeof textBox>[0]) => textBox(frame) }, { make: (frame: Parameters<typeof textBox>[0]) => shape('ellipse', frame) }, { line: {} }, scribble(), pointByPoint(), pen(), highlighter(), eraser()];
const HELD: readonly Keys[] = [{}, {}, {}, { shiftKey: true }, { ctrlKey: true }, { altKey: true }];

const point = (roll: Dice): Point => [roll(960), roll(540)];
const way = (roll: Dice): Point[] => Array.from({ length: 1 + roll(3) }, () => point(roll));
// What is selected is rather clicked on again than something else.
const near = (me: Person, roll: Dice): Point => {
  const { grips } = me.desk.pointer.drawings.grips(me.document, 'drawings' in me.selection ? me.selection : { drawings: [] });
  return grips.length && roll(2) ? pick(roll, grips).at : point(roll);
};

async function act(me: Person, roll: Dice, kept: { clipboard?: Clipboard | undefined }): Promise<string> {
  const what = roll(18), keys = pick(roll, HELD);
  switch (what) {
    case 0: case 1: { const at = point(roll); me.click(at, keys); return `click ${at}`; }
    case 2: { const at = point(roll); me.doubleClick(at); return `double click ${at}`; }
    case 3: case 4: case 5: { const points = [near(me, roll), ...way(roll)]; me.drag(points, keys); return `drag ${points.join(' ')} ${Object.keys(keys)}`; }
    case 6: me.type(pick(roll, ['a', 'Wörter ', '\u{1f600}'])); return 'type';
    case 7: { const input = pick(roll, INPUTS); me.input(input); return JSON.stringify(input); }
    case 8: case 9: { const press = pick(roll, PRESSES); me.press(press); return JSON.stringify(press); }
    case 10: { const key = pick(roll, ['d', 'g', 'G', 'ArrowLeft']); me.key(key, key === 'ArrowLeft' ? { altKey: true } : { ctrlKey: true, shiftKey: key === 'G' }); return `key ${key}`; }
    case 11: { const tool = roll(TOOLS.length); me.desk.pointer.drawings.draw(TOOLS[tool] as Parameters<typeof me.desk.pointer.drawings.draw>[0]); me.drag(way(roll), keys); return `draw ${tool}`; }
    case 13: { const points = [near(me, roll), ...way(roll)], by = pick(roll, ['tap', 'drag', 'hold'] as const); me.finger(points, by); return `${by} ${points.join(' ')}`; }
    case 14: { const [a, b, c, d] = [point(roll), point(roll), point(roll), point(roll)]; me.pinch([a, b], [c, d]); return `pinch ${[a, b, c, d].join(' ')}`; }
    case 15: {
      const charts = me.document.slides[0]!.shapes.flatMap(({ type, frame }) => (type === 'chart' && frame ? [frame] : [])), steps = roll(12);
      if (!charts.length) return 'no chart';
      const { x, y, width, height } = pick(roll, charts);
      me.click([x + width / 2, y + height / 2]);
      me.press({ does: 'edit' });
      for (let i = 0; i < steps; i++) me.press({ does: 'move', to: 'right', extend: false });
      me.press({ does: 'edit' });
      me.type('ab c');
      return `into a chart, ${steps} steps`;
    }
    case 16: {
      const [what, change] = pick(roll, EQUATIONS);
      if (roll(3)) me.done(me.commands.newEquation(me.document, me.selection));
      me.type(pick(roll, ['x', '1/2 ', 'a^2 ']));
      me.done(me.commands.onEquation(change)(me.document, me.selection));
      me.type('y');
      return `equation ${what}`;
    }
    case 12: kept.clipboard = await me.copy() ?? kept.clipboard; return 'copy';
    default:
      if (roll(3) === 0) { me.desk.pointer.drawings.edit(pick(roll, [new PointEditing(), cropping, undefined])); me.drag([near(me, roll), ...way(roll)], keys); return 'mode'; }
      if (kept.clipboard) await me.paste(kept.clipboard);
      return 'paste';
  }
}

function* nowhere(selection: unknown, document: Presentation): Generator<string> {
  if (typeof selection !== 'object' || selection === null) return;
  const { path, offset = 0 } = selection as { path?: Path; offset?: number };
  if (!Array.isArray(path)) for (const value of Object.values(selection)) yield* nowhere(value, document);
  else if (path.length) {
    const found = get(document, path as Path);
    if (found === undefined || (isRichText(found) && offset >= textLength(found))) yield `${path.join('/')} ${offset} is selected`;
  }
}
const bare = ({ media: _, ...rest }: Presentation): object => rest; // files stay when what brought them is undone

test(`${RUNS} random hands`, async () => {
  for (let seed = FIRST; seed < FIRST + RUNS; seed++) {
    const roll = dice(seed + 7e6);
    restore = seedIds(roll);
    const start = randomPresentation(roll);
    if (!start.slides.length) { restore(); continue; }
    const me = new Person(start, environment, roll(2) ? { snap: undefined as never } : {}), kept = {}, done: string[] = [];
    await Promise.all([me.desk.loadDiagrams(), me.desk.pointer.charts.load(), me.desk.equations.load()]);
    for (let step = 0; step < 30 && me.document.slides.length; step++) {
      const label = (): string => `seed ${seed}, step ${step}: ${done.join('; ')}`;
      try {
        if (roll(8) === 0) {
          const release = me.hold([near(me, roll), ...way(roll)], pick(roll, HELD));
          me.other((document) => randomEdit(document, roll, environment)?.edit ?? { ops: [] });
          void me.shown;
          release();
          done.push('drag while another changes it');
        } else done.push(await act(me, roll, kept));
        me.commands.field(me.document, me.selection);
        me.desk.pointer.marks(me.document, me.selection);
        me.desk.pointer.cursor(me.document, me.selection, point(roll));
      } catch (error) { throw new Error(label(), { cause: error }); }
      expect([...validate(applyAll(me.document, repair(me.document)))], label()).toEqual([]);
      expect([...nowhere(me.selection, me.document)], label()).toEqual([]);
    }
    restore();
  }
}, 600_000);

test('all that hands do can be taken back', async () => {
  for (let seed = FIRST; seed < FIRST + RUNS; seed++) {
    const roll = dice(seed + 8e6);
    restore = seedIds(roll);
    const start = randomPresentation(roll), kept = {}, done: string[] = [];
    if (!start.slides.length) { restore(); continue; }
    const me = new Person(start, environment);
    for (let step = 0; step < 20; step++) done.push(await act(me, roll, kept));
    while (me.editor.canUndo) me.editor.undo();
    if (!equal(bare(me.document), bare(start))) expect(bare(me.document), `seed ${seed}: ${done.join('; ')}`).toEqual(bare(start));
    restore();
  }
}, 600_000);
