// What is worked on a sheet instead of being taken: form controls.
import type { Edit, Path } from '../../core/document/op.ts';
import type { Command, Pointer } from '../../core/text/edit/input/index.ts';
import { setControl } from '../edit/controls.ts';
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

// Undefined if a click there does nothing by itself.
export function working(
  { view }: SheetInputOptions, input: SheetState, run: Run,
  document: Workbook, selection: WorkbookSelection, index: number, { item, press }: Worked, at: Point,
): Working | undefined {
  const { id } = item.drawing, sheet = document.sheets[index]!.id;
  // Others may have put something before it meanwhile.
  const placeIn = ({ sheets }: Workbook): Path | undefined => {
    const own = sheets.findIndex((one) => one.id === sheet), place = sheets[own]?.drawings?.findIndex(({ drawing }) => drawing.id === id) ?? -1;
    return place < 0 ? undefined : ['sheets', own, 'drawings', place];
  };
  const does = (book: Workbook, now: WorkbookSelection, asked: (index: number) => DrawingPress | undefined): Edit<WorkbookSelection> => {
    const path = placeIn(book), what = path && asked(path[1] as number);
    return path && what?.on === 'control' ? setControl(book, now, path, what) : { ops: [], selection: now };
  };
  const { window: { geometry }, environment } = view();
  if (press?.on !== 'control') return undefined;

  if (press.drags !== undefined) {
    const { drags } = press;
    return {
      edit: { ops: [], selection }, stop: () => {},
      // As it would be if the thumb were let go of there.
      on: (book, { phase }, at) => {
        const ops = (now: Workbook) => does(now, selection, (index) => draggedTo(now, index, geometry, item, drags, ...at, environment)).ops;
        input.trying = phase === 'drag' ? ops : undefined;
        return { ops: phase === 'up' ? ops(book) : [], selection: { ...selection } };
      },
    };
  }
  let timer: ReturnType<typeof setTimeout> | undefined, last = at;
  if (isHeld(item, press)) {
    const next = (): void => {
      run((book, now) => {
        const edit = does(book, now, (index) => {
          const hit = drawingAt(book, index, view().window.geometry, ...last, environment); // nothing while the pointer is beside it
          return hit?.item.drawing.id === id && hit.press && isHeld(hit.item, hit.press) ? hit.press : undefined;
        });
        return edit.ops.length ? edit : undefined;
      }, `control ${id}`);
      timer = setTimeout(next, AGAIN);
    };
    timer = setTimeout(next, SOON);
  }
  return { edit: does(document, selection, () => press), on: (_book, _pointer, at) => { last = at; return undefined; }, stop: () => { clearTimeout(timer); } };
}
