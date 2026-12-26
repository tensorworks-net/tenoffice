// What is worked on a sheet instead of being taken: form controls, slicers and timelines.
import { chain, type Edit, type Op, type Path } from '../../core/document/op.ts';
import { equal } from '../../core/equal.ts';
import type { Command, Pointer } from '../../core/text/edit/input/index.ts';
import { setControl } from '../edit/controls.ts';
import type { SlicerEdit, SlicerProblem } from '../edit/slicers.ts';
import { settingsOf } from '../layout/controls/settings.ts';
import { drawingAt, draggedTo, type DrawingPress, type SheetHit } from '../layout/hit.ts';
import type { SheetDrawing, Workbook } from '../model.ts';
import type { WorkbookSelection } from './selection.ts';
import type { SheetInputOptions, SheetState } from './state.ts';

type Point = readonly [x: number, y: number];             // of the sheet
type Worked = Extract<SheetHit, { readonly type: 'drawing' }>;
export type Run = (command: Command<Workbook, WorkbookSelection>, join?: string) => void;

interface Working {
  readonly edit: Edit<WorkbookSelection>;
  readonly on: (document: Workbook, pointer: Pointer<WorkbookSelection>, at: Point) => Edit<WorkbookSelection> | undefined;
  readonly stop: () => void;
}

const SOON = 400, AGAIN = 60;              // milliseconds until an arrow that is held goes on, and between its steps

// Whether it goes on for as long as the button is held: arrows, and a bar beside its thumb.
const isHeld = (item: SheetDrawing, press: DrawingPress): boolean => press.on === 'control' && press.drags === undefined &&
  (press.first !== undefined || (press.value !== undefined && ['Scroll', 'Spin'].includes(settingsOf(item)['objectType'] ?? '')));

type Making = (document: Workbook) => readonly Op[];
// It is asked for by what is shown, and once more when it is done.
function kept(make: Making): Making {
  let last: { readonly of: Workbook; readonly ops: readonly Op[] } | undefined;
  return (document) => (last = last?.of === document ? last : { of: document, ops: make(document) }).ops;
}

// Undefined if a click there does nothing by itself.
export function working(
  { view, context, refused }: SheetInputOptions, input: SheetState, run: Run,
  document: Workbook, selection: WorkbookSelection, index: number, { item, press }: Worked, { event }: Pointer<WorkbookSelection>, at: Point,
): Working | undefined {
  const { id } = item.drawing, sheet = document.sheets[index]!.id;
  // Others may have put something before it meanwhile.
  const placeIn = ({ sheets }: Workbook): Path | undefined => {
    const own = sheets.findIndex((one) => one.id === sheet), place = sheets[own]?.drawings?.findIndex(({ drawing }) => drawing.id === id) ?? -1;
    return place < 0 ? undefined : ['sheets', own, 'drawings', place];
  };
  let problem: SlicerProblem | undefined;
  const does = (
    book: Workbook, now: WorkbookSelection, asked: (index: number) => DrawingPress | undefined, how?: 'also' | 'upTo',
  ): Edit<WorkbookSelection> => {
    const path = placeIn(book), what = path && asked(path[1] as number);
    const edit: SlicerEdit<WorkbookSelection> | undefined = !path || !what ? undefined
      : what.on === 'control' ? setControl(book, now, path, what) : input.slicers?.setSlicer(book, now, path, { ...what, ...(how && { how }) }, context);
    problem = edit?.problem;
    return edit ?? { ops: [], selection: now };
  };
  const done = (): void => { if (problem) refused?.(problem); };
  const { window: { geometry }, environment } = view(); // as it was when the button went down, for a filter may move what filters
  if (!press || (press.on === 'slicer' && press.does === 'level')) return undefined;

  if ('drags' in press && press.drags !== undefined) {
    const { drags } = press;
    // As it would be if the thumb were let go of there.
    return dragging((at) => (now) => does(now, selection, (index) => draggedTo(now, index, geometry, item, drags, ...at, environment)).ops);
  }
  if (press.on === 'slicer') {
    if (press.does === 'clear') return click();
    const how = event.ctrlKey || event.metaKey ? 'also' : event.shiftKey ? 'upTo' : undefined;
    // From one button to another it is all between them.
    const upTo = (last: DrawingPress): Making => kept((book) => chain<Workbook, WorkbookSelection>(
      book, selection, (now) => does(now, selection, () => press, how), (now) => (last === press ? { ops: [], selection } : does(now, selection, () => last, 'upTo')),
    ).ops);
    let last: DrawingPress = press, choice = input.trying = upTo(press);
    return dragging((at) => {
      const now = how === 'also' ? undefined : drawingAt(document, index, geometry, ...at, environment);
      if (now?.item.drawing.id !== id || now.press?.on !== press.on || now.press.does !== press.does || equal(now.press, last)) return choice;
      last = equal(now.press, press) ? press : now.press;
      return (choice = upTo(last));
    });
  }
  if (!isHeld(item, press)) return click();
  let last = at, timer = setTimeout(function next(): void {
    run((book, now) => {
      const edit = does(book, now, (index) => {
        const hit = drawingAt(book, index, view().window.geometry, ...last, environment); // nothing while the pointer is beside it
        return hit?.item.drawing.id === id && hit.press && isHeld(hit.item, hit.press) ? hit.press : undefined;
      });
      return edit.ops.length ? edit : undefined;
    }, `control ${id}`);
    timer = setTimeout(next, AGAIN);
  }, SOON);
  return { ...click(), on: (_book, _pointer, at) => { last = at; return undefined; }, stop: () => { clearTimeout(timer); } };

  // Done at once.
  function click(): Working {
    const edit = does(document, selection, () => press);
    done();
    return { edit, on: () => undefined, stop: () => {} };
  }
  // Shown until the button is let go of, and done then.
  function dragging(asked: (at: Point) => Making): Working {
    return {
      edit: { ops: [], selection: { ...selection } }, stop: () => {},
      on: (book, { phase }, at) => {
        const ops = asked(at);
        input.trying = phase === 'drag' ? ops : undefined;
        const edit = { ops: phase === 'up' ? ops(book) : [], selection: { ...selection } };
        if (phase === 'up') done();
        return edit;
      },
    };
  }
}
