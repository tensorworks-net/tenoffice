// Somebody at a sheet, for tests of what keys, the pointer and the clipboard do.
import type { Clipboard, Commands, Goal, Input, Pointer, Press } from '../../core/text/edit/input/index.ts';
import type { Painters } from '../../core/drawing/paint/load.ts';
import { editWorkbook } from '../edit/index.ts';
import { select, type SheetCommand, type SheetSelection } from '../edit/selection.ts';
import { Calculation } from '../formula/calculation.ts';
import { cellRect } from '../layout/geometry.ts';
import { fillHandleRect } from '../layout/hit.ts';
import { visibleParts, windowOf } from '../layout/panes.ts';
import { environment as ENVIRONMENT, workbookOf, type SheetInput as SheetProps } from '../layout/testing.ts';
import type { Workbook } from '../model.ts';
import { parseCell, parseRange } from '../refs.ts';
import * as actions from './actions.ts';
import { sheetCommands } from './commands.ts';
import { SheetInput } from './index.ts';
import type { WorkbookSelection } from './selection.ts';
import { SheetState, type SheetInputOptions } from './state.ts';

type SitOptions = Partial<Pick<SheetInputOptions, 'context' | 'hit' | 'completes' | 'canWrite' | 'check' | 'refused'>> & { readonly painters?: Painters };

// Somebody at a sheet: each call does what a key or the button would, and what comes of it is kept.
export function sit(sheets: SheetProps | readonly SheetProps[] = {}, at = 'A1', { context, painters, ...other }: SitOptions = {}) {
  const environment = { ...ENVIRONMENT, ...painters };
  const start = workbookOf(sheets), editor = editWorkbook<WorkbookSelection>(start), calculation = new Calculation(start);
  calculation.calculate();
  editor.on(({ document, ops }) => { calculation.update(document, ops); calculation.calculate(); });
  editor.selection = select(0, at);
  const view = () => {
    const index = writing.sheet(editor.document, editor.selection);
    return { window: windowOf(editor.document, index, { row: 0, column: 0 }, { width: 600, height: 300 }, environment), environment };
  };
  const options = { editor, view, pointAt: ({ clientX, clientY }: MouseEvent) => [clientX, clientY] as const, scale: () => 1, context: { calculation, ...context }, ...other };
  const writing: SheetState = Object.assign(new SheetState(options), { actions }), input = new SheetInput(options, writing);
  editor.on(() => { writing.settle(); });
  const commands = sheetCommands(options, writing, undefined, (command, join) => { input.run(command, join); }) as Required<Commands<Workbook, WorkbookSelection>>;
  const done = (edit: ReturnType<typeof commands.press>): boolean => {
    if (edit) editor.apply(edit.ops, { selection: edit.selection });
    return edit !== undefined;
  };
  const middle = (name: string): readonly [number, number] => {
    const { window } = view(), { row, column } = parseCell(name)!, { x, y, width, height } = cellRect(window.geometry, row, column);
    return [window.cells.x + x + width / 2, window.cells.y + y + height / 2];
  };
  const cells = () => editor.selection as SheetSelection;
  const rectOf = (range: string) => visibleParts(view().window, parseRange(range)!)[0]!.rect;
  return {
    writing, editor, view, input, calculation,
    type: (text: string) => done(commands.type(editor.document, editor.selection!, { from: 0, to: 0, text, select: [0, 0] })),
    press: (press: Press) => done(commands.press(editor.document, editor.selection!, press)),
    // 'ctrl+shift+1', as they are called in keys.ts, on an American keyboard.
    key(name: string): boolean {
      const parts = name.split(/\+(?!$)/), last = parts.at(-1)!, held = (what: string): boolean => parts.slice(0, -1).includes(what);
      const code = /^\d$/.test(last) ? `Digit${last}` : /^[a-z]$/.test(last) ? `Key${last.toUpperCase()}` : '', key = last === 'space' ? ' ' : last;
      return done(commands.key(editor.document, editor.selection!, { key, code, shiftKey: held('shift'), ctrlKey: held('ctrl'), altKey: held('alt'), metaKey: false }));
    },
    move: (to: Goal, extend = false) => done(commands.press(editor.document, editor.selection!, { does: 'move', to, extend })),
    // What is being written, with the caret or what is selected in it.
    text(): string {
      const { text, from, to } = writing.editing ?? { text: '', from: 0, to: 0 };
      return `${text.slice(0, from)}${from === to ? '|' : `[${text.slice(from, to)}]`}${text.slice(to)}`;
    },
    does: (input: Input) => done(commands.input(editor.document, editor.selection!, input)),
    enter: () => done(commands.input(editor.document, editor.selection!, { does: 'enter' })),
    // From one place to others, and let go of at the last. A place is a cell, or a point.
    drag(places: readonly (string | readonly [number, number])[], { clicks = 1, step, touch, ...keys }: { readonly clicks?: number; readonly touch?: Pointer<unknown>['touch']; readonly step?: () => void; readonly shiftKey?: boolean; readonly ctrlKey?: boolean } = {}) {
      const before = editor.selection, eventAt = (place: string | readonly [number, number]): MouseEvent => {
        const [clientX, clientY] = typeof place === 'string' ? middle(place) : place;
        return { shiftKey: false, ctrlKey: false, altKey: false, metaKey: false, clientX, clientY, ...keys } as MouseEvent;
      };
      const down = eventAt(places[0]!), tell = (place: string | readonly [number, number], phase: Pointer<WorkbookSelection>['phase']): void => {
        done(commands.point(editor.document, editor.selection!, { event: eventAt(place), phase, clicks, down, before, ...(touch && { touch }) }));
        step?.();
      };
      tell(places[0]!, 'down');
      for (const place of places.slice(1)) tell(place, 'drag');
      tell(places.at(-1)!, 'up');
    },
    middle,
    over: ([clientX, clientY]: readonly [number, number]) => commands.over(editor.document, editor.selection, { clientX, clientY } as MouseEvent), // with no button held
    grabs: ([clientX, clientY]: readonly [number, number]) => commands.grabs(editor.document, editor.selection, { clientX, clientY } as MouseEvent), // by a finger
    pinch(from: readonly (readonly [number, number])[], to: readonly (readonly [number, number])[]): boolean {
      const pair = (places: typeof from) => places.map(([clientX, clientY]) => ({ clientX, clientY })) as unknown as readonly [MouseEvent, MouseEvent];
      return ([['down', from], ['drag', to], ['up', to]] as const).every(([phase, now]) => done(commands.pinch(editor.document, editor.selection, { phase, from: pair(from), to: pair(now) })));
    },
    leave: () => done(commands.cancel(editor.document, editor.selection)), // something else has come between
    handle: (range: string): readonly [number, number] => { const { x, y, width, height } = fillHandleRect(rectOf(range)); return [x + width / 2, y + height / 2]; },
    edge: (range: string, side: 'left' | 'right' = 'left'): readonly [number, number] => { const { x, y, width, height } = rectOf(range); return [side === 'left' ? x : x + width, y + height / 4]; }, // by the first row
    change: (command: (workbook: Workbook) => SheetCommand) => { // by somebody else
      const other = editWorkbook<WorkbookSelection>(start);
      other.merge(editor.changes(other.version));
      other.apply(command(other.document).ops);
      editor.merge(other.changes(editor.version));
    },
    focus: () => { commands.field(editor.document, editor.selection!); },
    copy: () => commands.copy(editor.document, editor.selection!)!,
    cut: () => { const clipboard = commands.copy(editor.document, editor.selection!)!; commands.input(editor.document, editor.selection!, { does: 'cut' }); return clipboard; },
    paste: async (clipboard: Clipboard, files: readonly File[] = []) => { const command = await commands.paste(clipboard, files); done(command?.(editor.document, editor.selection!)); },
    value: (name: string) => { const { row, column } = parseCell(name)!, cell = editor.document.sheets[0]!.grid.cell(row, column); return cell?.formula === undefined ? cell?.value : `=${cell.formula}`; },
    selected: () => `${cells().ranges} ${cells().active}`,
  };
}
