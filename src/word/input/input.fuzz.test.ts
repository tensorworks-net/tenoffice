// Random hands on a document with drawings of all kinds, while somebody else changes it too: never an error, what is selected is
// there, the document stays valid, and all of it can be taken back.
import { expect, test } from 'vitest';
import { dice, pick, type Dice } from '../../../test/dice.ts';
import { newChart } from '../../core/chart/edit/index.ts';
import { paintChart } from '../../core/chart/paint/paint.ts';
import { chartText } from '../../core/chart/paint/texts.ts';
import { applyAll, get, type Path } from '../../core/document/op.ts';
import { shape, textBox } from '../../core/drawing/edit/insert.ts';
import { cropping, eraser, highlighter, pen, PointEditing, pointByPoint, scribble } from '../../core/drawing/edit/pointer/modes/index.ts';
import type { Drawing } from '../../core/drawing/model.ts';
import { OFFICE_THEME_2023 } from '../../core/drawing/office-theme.ts';
import { equal } from '../../core/equal.ts';
import { EQUATIONS } from '../../core/math/edit/testing.ts';
import * as inEquations from '../../core/math/in-text.ts';
import { select } from '../../core/text/edit/index.ts';
import type { Input, Press } from '../../core/text/edit/input/index.ts';
import { isRichText, paragraph, richText, run, textLength } from '../../core/text/text.ts';
import { repair, typeText, validate } from '../edit/index.ts';
import { wordDocument } from '../layout/testing.ts';
import type { WordDocument } from '../model.ts';
import { selectedRects, placeOf } from './moving.ts';
import { box, floats, holding, sit } from './testing.ts';

const RUNS = Number(process.env['FUZZ'] ?? 4), FIRST = Number(process.env['SEED'] ?? 1);
const PRESSES: readonly Press[] = [
  ...(['left', 'right', 'up', 'down', 'home', 'end'] as const).flatMap((to): Press[] => [{ does: 'move', to, extend: false }, { does: 'move', to, extend: true }]), { does: 'move', to: 'pageDown', extend: false },
  { does: 'tab', back: false }, { does: 'tab', back: true }, { does: 'all' }, { does: 'escape' }, { does: 'edit' }, { does: 'drawings' }, { does: 'delete', back: true },
];
const INPUTS: readonly Input[] = [
  { does: 'enter' }, { does: 'lineBreak' }, { does: 'cut' }, { does: 'toggle', what: 'bold' }, { does: 'align', to: 'center' },
  ...(['letter', 'word', 'line'] as const).flatMap((unit): Input[] => [{ does: 'delete', unit, direction: -1 }, { does: 'delete', unit, direction: 1 }]),
];
const HELD = [{}, {}, {}, { shiftKey: true }, { ctrlKey: true }, { altKey: true }];
type Frame = Parameters<typeof textBox>[0];
const TOOLS = [{ make: (frame: Frame) => textBox(frame) }, { make: (frame: Frame) => shape('ellipse', frame) }, { line: {} }, scribble(), pointByPoint(), pen(), highlighter(), eraser()] as const;

function random(roll: Dice): WordDocument {
  const at = (width: number, height: number) => ({ geometry: { preset: 'rect' }, frame: { x: 0, y: 0, width, height } });
  const drawings: readonly Drawing[] = [
    { type: 'chart', id: '7', name: 'Chart', frame: { x: 0, y: 0, width: 260, height: 160 }, chart: { ...newChart('column'), title: { text: richText('Sold') } } },
    box('8', { ...at(80, 50), text: richText('in it') }), box('9', { ...at(60, 60), type: 'picture', image: { type: 'image', media: 'm' } }),
    { type: 'group', id: '10', name: '', frame: { x: 0, y: 0, width: 200, height: 80 }, inner: { x: 0, y: 0, width: 200, height: 80 }, children: [box('11', at(50, 50)), box('12', { ...at(40, 40), frame: { x: 100, y: 10, width: 40, height: 40 } })] },
  ];
  const some = drawings.filter(() => roll(3)).map((drawing) => holding(drawing, roll(2) ? { ...floats, x: { relativeTo: 'column', offset: roll(300) } } : undefined));
  return wordDocument([paragraph('Some words before.'), ...some.map((one) => paragraph([run('ab '), one, run(' cd')])), paragraph('And after.')], { theme: OFFICE_THEME_2023, section: { width: 600, height: 700 } });
}

type Desk = Awaited<ReturnType<typeof sit>>;
type At = readonly [number, number];
const point = (roll: Dice): At => [roll(600), roll(700)], way = (roll: Dice): At[] => Array.from({ length: 1 + roll(3) }, () => point(roll));
const near = ({ pointer, editor }: Desk, roll: Dice): At => {
  const now = editor.selection!, { grips } = pointer.drawings.grips(editor.document, 'drawings' in now ? now : { drawings: [] });
  return grips.length && roll(2) ? pick(roll, grips).at : point(roll);
};

function act(me: Desk, roll: Dice): string {
  const keys = pick(roll, HELD), step = roll(4) ? undefined : (): void => { me.change((document) => typeText(document, select(['body'], 0, 0), 'x')); };
  switch (roll(13)) {
    case 0: case 1: { const at = point(roll); me.drag([at], keys); return `click ${at}`; }
    case 2: { const at = point(roll); me.drag([at]); me.drag([at], { clicks: 2 }); return `double click ${at}`; }
    case 3: case 4: { const points = [near(me, roll), ...way(roll)]; me.drag(points, { ...keys, ...(step && { step }) }); return `drag ${points.join(' ')} ${Object.keys(keys)} ${step ? 'with another' : ''}`; }
    case 5: me.type(pick(roll, ['a', 'Wörter ', '\u{1f600}'])); return 'type';
    case 6: { const input = pick(roll, INPUTS); me.input(input); return JSON.stringify(input); }
    case 7: { const press = pick(roll, PRESSES); me.press(press); return JSON.stringify(press); }
    case 8: { const tool = roll(TOOLS.length); me.pointer.drawings.draw(TOOLS[tool] as Parameters<typeof me.pointer.drawings.draw>[0]); me.drag(way(roll), keys); me.over(point(roll)); return `draw ${tool}`; }
    case 9: { const points = [near(me, roll), ...way(roll)]; me.drag(points, { touch: 'drag' }); return `finger ${points.join(' ')}`; }
    case 10: me.pointer.drawings.edit(pick(roll, [new PointEditing(), cropping, undefined])); me.drag([near(me, roll), ...way(roll)], keys); return 'mode';
    case 11: {
      const [what, change] = pick(roll, EQUATIONS);
      if (roll(3)) me.done(me.commands.newEquation(me.editor.document, me.editor.selection!));
      me.type(pick(roll, ['x', '1/2 ', 'a^2 ']));
      me.done(me.commands.onEquation(change)(me.editor.document, me.editor.selection!));
      me.type('y');
      return `equation ${what}`;
    }
    default: {
      const steps = roll(12);
      me.press('drawings', { does: 'edit' });
      for (let i = 0; i < steps; i++) me.press({ does: 'move', to: 'right', extend: false });
      me.press({ does: 'edit' });
      me.type('ab c');
      return `into the first drawing, ${steps} steps`;
    }
  }
}

function* nowhere(selection: unknown, document: WordDocument): Generator<string> {
  if (typeof selection !== 'object' || selection === null) return;
  const { path, offset = 0 } = selection as { path?: Path; offset?: number };
  if (!Array.isArray(path)) for (const value of Object.values(selection)) yield* nowhere(value, document);
  else {
    const found = get(document, path as Path);
    if (found === undefined || (isRichText(found) && offset >= textLength(found))) yield `${path.join('/')} ${offset} is selected`;
  }
}

test(`${RUNS} random hands`, async () => {
  for (let seed = FIRST; seed < FIRST + RUNS; seed++) {
    const roll = dice(seed + 9e6), me = await sit(random(roll), select(['body'], 2, 2), { charts: paintChart, chartText, equations: inEquations.setEquations, inEquations }), { editor, pointer, commands, layout } = me, done: string[] = [];
    await Promise.all([pointer.charts.load(), me.equations.load()]);
    for (let step = 0; step < 25; step++) {
      const label = (): string => `seed ${seed}, step ${step}: ${done.join('; ')}`;
      try {
        done.push(act(me, roll));
        const { document, selection } = editor;
        commands.field(document, selection!);
        pointer.marks({ document, selection: selection! }, 0, undefined, {});
        pointer.cursor(document, selection, { page: 0, x: roll(600), y: roll(700) });
        selectedRects(layout(), selection!);
        placeOf(layout(), selection!);
      } catch (error) { throw new Error(label(), { cause: error }); }
      expect(validate(applyAll(editor.document, repair(editor.document))), label()).toEqual([]);
      expect([...nowhere(editor.selection, editor.document)], label()).toEqual([]);
    }
  }
}, 600_000);

test('all that hands do can be taken back', async () => {
  for (let seed = FIRST; seed < FIRST + RUNS; seed++) {
    const roll = dice(seed + 10e6), start = random(roll), me = await sit(start, select(['body'], 2, 2), { charts: paintChart, chartText, equations: inEquations.setEquations, inEquations }), done: string[] = [];
    await Promise.all([me.pointer.charts.load(), me.equations.load()]);
    for (let step = 0; step < 20; step++) done.push(act({ ...me, change: () => {} }, roll));
    while (me.editor.canUndo) me.editor.undo();
    if (!equal(me.editor.document, start)) expect(me.editor.document, `seed ${seed}: ${done.join('; ')}`).toEqual(start);
  }
}, 600_000);
