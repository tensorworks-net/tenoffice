// Random hands on a workbook, while somebody else changes it too: never an error, what is selected is there, what can be asked while
// it is shown has an answer, the workbook stays valid, and all of it can be taken back.
import { expect, test } from 'vitest';
import { sessions } from '../../../test/sessions.ts';
import { applyAll, get } from '../../core/document/op.ts';
import { createChart } from '../../core/chart/create.ts';
import { paintChart } from '../../core/chart/paint/paint.ts';
import { chartText } from '../../core/chart/paint/texts.ts';
import type { Shape } from '../../core/drawing/model.ts';
import { EQUATIONS } from '../../core/math/edit/testing.ts';
import * as inEquations from '../../core/math/in-text.ts';
import { settle } from '../../core/text/edit/selection.ts';
import type { Clipboard, Input, Pointer } from '../../core/text/edit/input/index.ts';
import { paragraph, richText, type RichText } from '../../core/text/text.ts';
import { validate } from '../edit/index.ts';
import { selected, type SheetCommand, type SheetSelection } from '../edit/selection.ts';
import { pick, random, type Dice } from '../edit/testing.ts';
import { anyCommand, isLarge } from '../edit/trying.ts';
import type { SheetInput as SheetProps } from '../layout/testing.ts';
import type { SheetDrawing, Workbook } from '../model.ts';
import { cellName } from '../refs.ts';
import { areCells, isDrawn, isText, sheetOf, type WorkbookSelection } from './index.ts';
import { sit } from './testing.ts';

const RUNS = Number(process.env['FUZZ'] ?? 6), FIRST = Number(process.env['SEED'] ?? 1);

const box = (x: number, y: number, more: Partial<Shape> = {}): SheetDrawing => {
  const frame = { x, y, width: 40, height: 30 };
  return { anchor: frame, drawing: { type: 'shape', id: `${x}`, frame, fill: { type: 'solid', color: { rgb: 'FF0000' } }, ...more } } as SheetDrawing;
};
const WRITTEN: Partial<Shape> = { textBox: true, body: { fit: { type: 'shape' } }, text: richText([paragraph('some words'), paragraph('and more')]) };
const plot = (x: number, y: number): SheetDrawing => {
  const frame = { x, y, width: 150, height: 110 }, data = (formula: string, values: readonly (string | number)[]) => ({ formula, values });
  return { anchor: frame, drawing: { type: 'chart', id: `${x}`, frame, chart: createChart('column', {
    categories: data('Sheet1!$A$2:$A$4', ['x', 'y', 'z']), series: [{ name: data('Sheet1!$C$1', ['Sales']), values: data('Sheet1!$C$2:$C$4', [3, 1, 4]) }],
  }, { title: 'Sales' }) } } as SheetDrawing;
};
const START: readonly SheetProps[] = [{
  cells: { A1: 'Name', B1: 'Area', C1: 'Sales', A2: 'x', B2: 'east', C2: 3, A3: 'y', B3: 'west', C3: 1, A4: 'z', B4: 'east', C4: { formula: 'C2+C3' }, D2: true, F9: 'end' },
  merges: ['D5:E6'], filter: { range: 'A1:C4' }, rows: { 3: { level: 1 }, 4: { level: 1 } }, drawings: [box(200, 60), box(300, 90), box(350, 20, WRITTEN), plot(400, 130)],
  validations: [{ ranges: 'B2:B9', type: 'list', formulas: ['"east,west"'] }], comments: [{ id: 'c', cell: 'C3', text: { blocks: [] } }],
}, { name: 'Other one', cells: { A1: 1, B2: { formula: 'Sheet1!C2*2' } }, view: { frozenRows: 1, frozenColumns: 1 } }];

const KEYS = [
  'F4', 'ctrl+;', 'ctrl+:', 'ctrl+shift+Enter', 'ctrl+PageUp', 'ctrl+PageDown', 'ctrl+PageDown', 'ctrl+space', 'shift+space', 'ctrl+shift+space', 'space', 'shift+Backspace',
  'ctrl+.', 'alt+PageUp', 'alt+PageDown', 'alt+shift+PageDown', 'F8', 'shift+F8', 'ctrl+d', 'ctrl+r', 'ctrl++', 'ctrl+-', 'ctrl+9', 'ctrl+shift+9', 'ctrl+0', 'ctrl+shift+0',
  'ctrl+~', 'ctrl+shift+3', 'ctrl+shift+7', 'ctrl+_', 'ctrl+2', 'ctrl+shift+l', 'alt+shift+ArrowRight', 'alt+shift+ArrowLeft', 'ctrl+\'', 'ctrl+"', 'alt+=', 'alt+ArrowDown',
];
const TYPED = ['=', '=SUM(', 'C2', ',', ')', '+', 'x', '12', 'ea', '\'', '1/2/2024', '=T1[', '50%'];
const GOALS = ['left', 'right', 'up', 'down', 'home', 'end', 'pageUp', 'pageDown'] as const;

type Desk = ReturnType<typeof sit>;
type Place = readonly [number, number];

// Somewhere on the window: anywhere, in a cell, at the edge of a heading, on the handle of what is selected or on a drawing.
function place(desk: Desk, dice: Dice): Place {
  const { editor: { document, selection }, middle, handle, edge, input } = desk, cell = cellName(dice(9), dice(6));
  try {
    switch (dice(7)) {
      case 0: return [dice(640) - 20, dice(340) - 20];
      case 1: return [dice(600), 6];
      case 2: return [4, dice(300)];
      case 3: if (areCells(selection!) && input.sheet === selection!.path[1]) return handle(selected(document, selection!).ranges.length ? selection!.ranges.split(' ')[0]! : 'A1'); break;
      case 4: return edge(cell);
      case 5: return pick<Place>(dice, [[230, 90], [240, 100], [330, 120], [340, 130], [385, 45], [395, 50], [400, 60], [475, 160], [470, 210], [500, 200], [440, 235], [560, 210], [420, 160]]);
      default:
    }
  } catch { /* it is out of sight */ }
  return middle(cell);
}

const others = (dice: Dice) => (document: Workbook): SheetCommand => {
  const { ops, selection } = anyCommand(document, dice).result;
  // A column that gets a format where all rows have one is a million cells.
  return { ops: ops.length && isLarge(applyAll(document, ops)) ? [] : ops, selection: selection as SheetSelection };
};

async function act(desk: Desk, dice: Dice, kept: { clipboard?: Clipboard }): Promise<string> {
  switch (dice(18)) {
    case 0: case 1: { const at = place(desk, dice), clicks = 1 + dice(2); desk.drag([at], { clicks }); return `click ${at} ${clicks}`; }
    case 2: case 3: case 4: {
      const places = Array.from({ length: 2 + dice(3) }, () => place(desk, dice)), keys = pick(dice, [{}, {}, { shiftKey: true }, { ctrlKey: true }]);
      const step = dice(4) ? undefined : () => { if (!dice(3)) desk.change(others(dice)); void desk.input.shown; };
      desk.drag(places, { ...keys, ...(step && { step }) });
      return `drag ${places.join(' ')} ${Object.keys(keys)}${step ? ' with somebody else' : ''}`;
    }
    case 15: {                             // fingers
      const at = place(desk, dice), touch = pick(dice, ['tap', 'tap', 'hold', 'drag'] as const), isDrag = desk.grabs(at) && !dice(3), to = place(desk, dice);
      const by: Pointer<unknown>['touch'] = isDrag ? 'drag' : touch === 'drag' ? 'tap' : touch;
      desk.drag(by === 'tap' ? [at] : [at, to], { touch: by, clicks: by === 'hold' ? 2 : 1 + (dice(4) ? 0 : 1) });
      return `${by} ${at} ${to}`;
    }
    case 16: {
      const from = [place(desk, dice), place(desk, dice)], to = [place(desk, dice), place(desk, dice)];
      if (dice(2)) { desk.pinch(from, to); return `pinch ${from.join(' ')} to ${to.join(' ')}`; }
      let left = 1 + dice(3);
      desk.drag([...from, ...to], { step: () => { if (!--left) desk.leave(); } });
      return `drag ${from.join(' ')} ${to.join(' ')} called off`;
    }
    case 5: case 6: { const text = pick(dice, TYPED); desk.type(text); return `type ${text}`; }
    case 7: case 8: { 
      const to = pick(dice, GOALS), extend = !dice(3), reach = pick(dice, [undefined, undefined, 'far', 'end'] as const);
      desk.press({ does: 'move', to, extend, ...(reach && { reach }) });
      return `${extend ? 'extend' : 'move'} ${to} ${reach ?? ''}`;
    }
    case 9: case 10: { const key = pick(dice, KEYS); desk.key(key); return key; }
    case 11: {
      const press = pick(dice, [
        { does: 'tab', back: false }, { does: 'tab', back: true }, { does: 'escape' }, { does: 'edit' }, { does: 'delete', back: false }, { does: 'delete', back: true },
        { does: 'enter', held: 'command' }, { does: 'enter', held: 'alt' }, { does: 'all' }, { does: 'drawings' },
      ] as const);
      desk.press(press);
      return JSON.stringify(press);
    }
    case 12: {
      const input = pick<Input>(dice, [
        { does: 'enter' }, { does: 'enter' }, { does: 'lineBreak' }, { does: 'toggle', what: 'bold' }, { does: 'align', to: 'center' }, { does: 'clear' }, { does: 'font', value: 'Arial' },
        { does: 'delete', unit: 'letter', direction: -1 }, { does: 'delete', unit: 'word', direction: 1 }, { does: 'delete', unit: 'line', direction: -1 },
      ]);
      desk.does(input);
      return JSON.stringify(input);
    }
    case 17: {
      const [what, change] = pick(dice, EQUATIONS), { input } = desk;
      if (dice(3)) input.run(input.newEquation);
      desk.type(pick(dice, ['x', '1/2 ', 'a^2 ']));
      input.run(input.onEquation(change));
      desk.type('y');
      return `equation ${what}`;
    }
    case 13: { const isCut = !dice(3), clipboard = isCut ? desk.cut() : desk.copy(); if (clipboard) kept.clipboard = clipboard; return isCut ? 'cut' : 'copy'; }
    default: if (kept.clipboard) await desk.paste(kept.clipboard); return 'paste';
  }
}

function* nowhere({ sheets }: Workbook, document: Workbook, selection: WorkbookSelection): Generator<string> {
  if (isDrawn(selection)) for (const { path } of selection.drawings) { if (get(document, path) === undefined) yield `${path.join('/')} is selected`; }
  else if (isText(selection)) {
    const { path, offset } = selection.focus, text = get(document, path) as RichText | undefined;
    if (!text) yield `${path.join('/')} is written in`;
    else if (settle(text, offset) !== offset) yield `the caret is at ${offset} of ${path.join('/')}`;
  } else if (!sheets[sheetOf(selection)]) yield `${selection.path.join('/')} is selected`;
}
const plain = (book: Workbook): unknown => JSON.parse(JSON.stringify(book));

async function begin(): Promise<Desk> {
  const desk = sit(START, 'A2', { painters: { charts: paintChart, chartText, equations: inEquations.setEquations, inEquations } });
  await desk.input.drawings();
  await Promise.all([desk.writing.drawings!.charts.load(), desk.writing.drawings!.text.equations.load()]);
  desk.focus();
  return desk;
}

test(`${RUNS} random hands on a workbook`, async () => {
  for (const seed of sessions(FIRST, RUNS)) {
    const dice = random(seed), desk = await begin(), kept = {}, done: string[] = [], { editor, input } = desk;
    for (let step = 0; step < 40; step++) {
      try {
        if (dice(9)) done.push(await act(desk, dice, kept));
        else { desk.change(others(dice)); done.push('somebody else'); }
        desk.focus();
        const { shown, sheet } = input;
        expect(shown.document.sheets[sheet]).toBeDefined();
        expect(!input.editing || areCells(editor.selection!)).toBe(true);
        void [input.marks(), input.places, input.cell, input.caret, input.chart, input.cursor({ clientX: dice(600), clientY: dice(300) } as MouseEvent)];
        if (isLarge(editor.document)) break; // whole columns of it take too long to copy a thousand times
        expect([...nowhere(editor.document, editor.document, editor.selection!), ...validate(editor.document)]).toEqual([]);
      } catch (error) { throw new Error(`seed ${seed}, step ${step}: ${done.slice(-6).join('; ')}`, { cause: error }); }
    }
  }
}, 600_000);

test('all that hands do to a workbook can be taken back', async () => {
  for (const seed of sessions(FIRST, RUNS)) {
    const dice = random(seed + 5000), desk = await begin(), start = plain(desk.editor.document), kept = {}, done: string[] = [];
    for (let step = 0; step < 25 && !isLarge(desk.editor.document); step++) done.push(await act(desk, dice, kept));
    if (done.some((what) => what.endsWith('somebody else'))) continue; // which stays
    while (desk.editor.canUndo) desk.editor.undo();
    expect(plain(desk.editor.document), `seed ${seed}: ${done.join('; ')}`).toEqual(start);
  }
}, 600_000);
