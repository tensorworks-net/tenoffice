// What the pointer does on a sheet. Where the button goes down decides what is dragged, and that says what each step on the way is and
// what comes of it in the end.
import { chain, type Edit } from '../../core/document/op.ts';
import type { Pointer } from '../../core/text/edit/input/index.ts';
import { toggleBoxes } from '../edit/enter.ts';
import { fillExtent, fillTo } from '../edit/fill.ts';
import { linesOf, wholeLines } from '../edit/lines.ts';
import { moveCells } from '../edit/move.ts';
import { foldGroup, showLevels } from '../edit/outline.ts';
import { setView } from '../edit/page.ts';
import { select, selected, type SheetCommand, type SheetSelection } from '../edit/selection.ts';
import type { CellRange } from '../grid.ts';
import { sheetHit, type SheetHit } from '../layout/hit.ts';
import { cellAtPoint, paneAt, toSheet, type SheetWindow } from '../layout/panes.ts';
import type { SheetDrawing, Workbook } from '../model.ts';
import type { Place } from '../refs.ts';
import { knobAt } from './fingers.ts';
import { pointTo } from './moving.ts';
import { draggedTo, takenAt, writtenPlaces, type Taken } from './places.ts';
import { areCells, sheetOf, type WorkbookSelection } from './selection.ts';
import { fitTo, sizeTo } from './sizing.ts';
import type { Held, SheetInputOptions, SheetState } from './state.ts';
import { working, type Run } from './working.ts';
import { stay, type Writing } from './writing.ts';

type Point = readonly [x: number, y: number];
type Press = Pointer<WorkbookSelection>;
type Hit<T extends SheetHit['type']> = Extract<SheetHit, { readonly type: T }>;
type Dragging = (document: Workbook, pointer: Press) => Edit<WorkbookSelection> | undefined; // undefined: nothing new

// What is drawn on the sheet and what is selected of it: commands.ts. `at` is on the sheet; beside the panes it is as far from the last
// one as the pointer is.
export interface Beside {
  readonly point: (document: Workbook, selection: WorkbookSelection | undefined, pointer: Press, at: Point) => Edit<WorkbookSelection> | undefined;
  readonly grabs: (document: Workbook, selection: WorkbookSelection | undefined, at: Point) => boolean;
  readonly isDrawing: () => boolean;       // something new
  readonly isSelected: (document: Workbook, selection: WorkbookSelection | undefined, item: SheetDrawing) => boolean;
  readonly cellsOf: (selection: WorkbookSelection) => SheetSelection;
  readonly cursor: (document: Workbook, selection: WorkbookSelection | undefined, at: Point) => string | undefined;
  readonly run: Run;                       // for what goes on while the button is held still
}

export function sheetPointer(options: SheetInputOptions, input: SheetState, writing: Writing, beside: Beside) {
  const { view, pointAt, context = {}, hit: ask, editor } = options;
  let dragged: Dragging | undefined, before: Held | undefined; // what is selected again if that is called off
  let stop: (() => void) | undefined;      // what goes on by itself meanwhile
  const end = (): void => {
    stop?.();
    dragged = before = stop = undefined;
  };

  // `touch`: a finger does not hit lines, and takes what is selected by its knobs.
  const hitAt = (document: Workbook, selection: WorkbookSelection | undefined, event: MouseEvent, touch?: Press['touch']): SheetHit | undefined => {
    const point = pointAt(event), { window, environment } = view(), index = input.sheet(document, selection);
    const own = selection && areCells(selection) && index === sheetOf(selection) ? selected(document, selection) : undefined;
    const hit = point && sheetHit(document, index, window, ...point, environment, { ...(own && { selection: touch ? [] : own.ranges, active: own.active }), ...(touch === 'drag' && { tolerance: 10 }) });
    return hit?.type === 'headingEdge' && touch && touch !== 'drag' ? { type: 'heading', kind: hit.kind, index: hit.index } : hit;
  };

  const placeAt = (event: MouseEvent): Point => {
    const [x, y] = pointAt(event) ?? [0, 0], { window } = view();
    return toSheet(paneAt(window, x, y) ?? window.panes.at(-1)!, window.zoom, x, y);
  };

  // The cell that the pointer has been dragged to. Beyond the edge of the window it is one that is not seen yet, so that the sheet goes
  // along: the further away the pointer is, the further.
  const cellAt = (event: MouseEvent): Hit<'cell'> | undefined => {
    const point = pointAt(event), { window } = view(), { cells, geometry, zoom } = window, { rows, columns, rtl } = geometry;
    // Another editor may have hidden every row or column since the drag began.
    if (!point || !rows.total || !columns.total) return undefined;
    const x = within(point[0], cells.x, cells.x + cells.width - 1), y = within(point[1], cells.y, cells.y + cells.height - 1);
    const pane = paneAt(window, x, y) ?? window.panes.at(-1)!, at = cellAtPoint(geometry, ...toSheet(pane, zoom, x, y));
    const next = (axis: typeof rows, line: number, away: number, pace: number): number => {
      const step = Math.sign(away) * Math.ceil(Math.abs(away) / pace);
      return step ? axis.visible(within(line + step, 0, axis.count - 1), step > 0 ? 1 : -1) ?? line : line;
    };
    return {
      type: 'cell', pane: pane.name,
      row: next(rows, at.row, point[1] - y, 15), column: next(columns, at.column, (point[0] - x) * (rtl ? -1 : 1), 60),
    };
  };
  // What is selected by dragging on from a cell or a heading.
  const reached = (hit: SheetHit, event: MouseEvent): SheetHit | undefined => {
    const cell = cellAt(event);
    return hit.type !== 'heading' ? cell : cell && { type: 'heading', kind: hit.kind, index: hit.kind === 'rows' ? cell.row : cell.column };
  };

  // While a formula is written that can take a reference, all cells and headings are for that.
  function pick(document: Workbook, selection: SheetSelection, hit: SheetHit | undefined, { event }: Press): SheetCommand {
    const { picked } = input.editing!, index = input.sheet(document, selection), isMore = event.ctrlKey || event.metaKey;
    const from = event.shiftKey && picked && document.sheets[sheetOf(picked.cells)] ? picked.cells : undefined;
    const cells = hit && pointTo(document, index, hit, from && { from });
    if (!cells) return stay(selection);
    const held = input.hold(cells);
    dragged = (now, { event: at, phase }) => {
      const there = phase === 'drag' ? reached(hit, at) : undefined, begun = held(), cell = editor.selection;
      const next = there && begun && pointTo(now, sheetOf(begun), there, { from: begun });
      return next && cell && areCells(cell) && input.editing ? writing.pick(now, cell, next) : undefined;
    };
    return writing.pick(document, selection, cells, isMore && !from) ?? stay(selection);
  }

  // The places that the formula names which is being written can be dragged by their edges and corners.
  const placeTaken = (document: Workbook, selection: WorkbookSelection | undefined, event: MouseEvent, near?: number): Taken | undefined =>
    (input.editing && pointAt(event) ? takenAt(writtenPlaces(document, selection, input, context), input.sheet(document, selection), view().window, ...placeAt(event), near) : undefined);
  function drag(selection: SheetSelection, taken: Taken, event: MouseEvent): SheetCommand {
    const { place: { at, end }, range } = taken, begun = cellAt(event), from = begun && { row: within(begun.row, range.top, range.bottom), column: within(begun.column, range.left, range.right) };
    let written = input.editing!.text.slice(at, end);
    dragged = (document, pointer) => {
      const cell = cellAt(pointer.event), cells = editor.selection;
      if (!from || !cell || !isAway(pointer) || !cells || !areCells(cells) || !input.editing?.text.startsWith(written, at)) return undefined;
      const { range: next, name } = draggedTo(taken, from, cell), old = [at, at + written.length] as const;
      if (name === written) return undefined;
      written = name;
      return writing.rename(cells, old, name, select(input.sheet(document, cells), next));
    };
    return stay(selection);
  }

  // The edge of a heading goes along with the pointer, and so does the line between two panes.
  const pull = (at: (moved: Point) => NonNullable<SheetState['trying']>): Dragging => (document, pointer) => {
    const { event, phase, down } = pointer, [x, y] = pointAt(event) ?? [0, 0], [fromX, fromY] = pointAt(down) ?? [x, y], { zoom } = view().window;
    const { selection } = editor, trying = isAway(pointer) ? at([(x - fromX) / zoom, (y - fromY) / zoom]) : undefined;
    input.trying = phase === 'drag' ? trying : undefined;
    return selection && { ops: (phase === 'up' && trying?.(document)) || [], selection: { ...selection } };
  };
  function size(document: Workbook, selection: SheetSelection, { kind, index }: Hit<'headingEdge'>, clicks: number): SheetCommand {
    const { window: { geometry }, environment } = view(), { fonts } = environment, edge = { kind, index }, before = geometry[kind].size(index);
    if (clicks === 2) return { ops: fitTo(document, selection, edge, { ...context, fonts }), selection };
    const held = input.hold(selection), line = input.hold(select(sheetOf(selection), wholeLines(kind, index, index)));
    dragged = pull(([x, y]) => (now) => {
      const here = held(), place = line(), range = place && selected(now, place).ranges[0];
      return here && range ? sizeTo(now, here, { kind, index: linesOf(kind, range)[0] }, before + (kind === 'rows' ? y : geometry.rtl ? -x : x), fonts) : [];
    });
    return stay(selection);
  }
  function split(selection: SheetSelection, { x: isX, y: isY }: Hit<'divider'>): SheetCommand {
    const { divider: { x = 0, y = 0 }, cells, zoom } = view().window, before = [(x - cells.x) / zoom, (y - cells.y) / zoom] as const;
    const held = input.hold(selection);
    dragged = pull(([dx, dy]) => (now) => {
      const here = held();
      if (!here) return [];
      const old = now.sheets[sheetOf(here)]!.view?.split, to = { ...(isX && { x: before[0] + dx }), ...(isY && { y: before[1] + dy }) };
      const { x: left, y: top } = { ...old, ...to }, next = { ...(left && left > 0 && { x: left }), ...(top && top > 0 && { y: top }) };
      return setView(now, here, { split: next.x || next.y ? next : null }).ops;
    });
    return stay(selection);
  }

  // On from a cell, a row or a column to where the pointer goes.
  function extending(from: SheetSelection, hit: SheetHit, others?: SheetSelection): Dragging {
    const held = input.hold(from), more = others && input.hold(others);
    return (book, { event: at, phase }) => {
      const there = phase === 'drag' ? reached(hit, at) : undefined, begun = held(), adds = more?.();
      const wider = there && begun && pointTo(book, sheetOf(begun), there, { from: begun, ...(adds && { adds }) });
      return wider && { ops: [], selection: (input.extended = wider) };
    };
  }

  // The handle and the edge do something once they are let go of, and until then what will come of it is what is selected.
  const take = (held: Held, goal: (document: Workbook, before: SheetSelection, cell: Place) => SheetSelection | undefined, done: (document: Workbook, before: SheetSelection, goal: SheetSelection) => SheetCommand): Dragging =>
    (document, pointer) => {
      const before = held(), cell = cellAt(pointer.event);
      if (!before || !cell) return undefined;
      const next = isAway(pointer) ? goal(document, before, cell) : undefined;
      return !next ? stay(before) : pointer.phase === 'up' ? done(document, before, next) : (input.extended = next, stay(next));
    };
  const fills = (selection: SheetSelection): Dragging => take(
    input.hold(selection),
    (document, before, cell) => { const { index, ranges: [range], active } = selected(document, before); return select(index, filled(range!, cell, view().window), active); },
    (document, before, goal) => fillTo(document, before, selected(document, goal).ranges[0]!, context),
  );
  const moves = (document: Workbook, selection: SheetSelection, down: MouseEvent): Dragging | undefined => {
    const { ranges: [range] } = selected(document, selection), at = hitAt(document, undefined, down), { top, bottom, left, right } = range!;
    if (at?.type !== 'cell') return undefined;
    const heldRow = within(at.row, top, bottom) - top, heldColumn = within(at.column, left, right) - left; // the edge is half over the cell beside
    return take(input.hold(selection), (now, before, cell) => {
      const { index, ranges: [from] } = selected(now, before);
      if (!from) return undefined;
      const rows = cell.row - from.top - heldRow, columns = cell.column - from.left - heldColumn;
      if ((!rows && !columns) || from.top + rows < 0 || from.left + columns < 0) return undefined;
      return select(index, { top: from.top + rows, bottom: from.bottom + rows, left: from.left + columns, right: from.right + columns });
    }, (now, before, goal) => moveCells(now, before, goal));
  };

  // Whoever holds Ctrl wants to have a form control itself, and so does who has it already. With a slicer Ctrl chooses more.
  const isWorked = (document: Workbook, selection: WorkbookSelection | undefined, { item, press }: Hit<'drawing'>, isMore: boolean): boolean =>
    press !== undefined && (press.on === 'slicer' || (!isMore && !beside.isSelected(document, selection, item)));

  function down(document: Workbook, all: WorkbookSelection | undefined, pointer: Press): Edit<WorkbookSelection> | undefined {
    const { event, touch } = pointer, clicks = touch === 'hold' ? 1 : pointer.clicks, now = hitAt(document, all, event, touch), selection = all && beside.cellsOf(all), isMore = event.ctrlKey || event.metaKey;
    end();
    input.trying = input.tabbed = undefined;
    input.isFinger = touch !== undefined;
    const knob = touch === 'drag' ? knobAt(input.knobs(document, all), placeAt(event), input.zoom) : undefined;
    if (knob && selection) {
      dragged = extending(knob.from, knob.hit);
      return stay(selection);
    }
    const taken = placeTaken(document, all, event, touch && 9);
    if (taken && selection) return drag(selection, taken, event);
    if (all && areCells(all) && selection && writing.canPick() && now?.type !== 'headingEdge' && now?.type !== 'divider') return pick(document, selection, now, pointer);
    const press = (document: Workbook, all: WorkbookSelection | undefined): Edit<WorkbookSelection> | undefined => {
      const edit = beside.point(document, all, pointer, placeAt(event));
      if (edit) dragged = (next, moved) => beside.point(next, editor.selection, moved, placeAt(moved.event));
      return edit;
    };
    // What was being written goes into its cell first, and if it cannot, it stays with that.
    const first = (next: typeof press): Edit<WorkbookSelection> | undefined => {
      const entered = input.editing && selection ? writing.enter(document, selection, (cells) => cells) : undefined;
      return !entered ? next(document, all) : input.editing ? entered
        : chain<Workbook, WorkbookSelection>(document, entered.selection, () => entered, (now, cells) => next(now, cells) ?? { ops: [], selection: cells });
    };
    const draw = (): Edit<WorkbookSelection> | undefined => first(press);
    const work = (drawing: Hit<'drawing'>): typeof press => (document, all) => {
      const own = all && working(options, input, beside.run, document, all, input.sheet(document, all), drawing, pointer, placeAt(event));
      if (!own) return press(document, all);
      dragged = (now, moved) => own.on(now, moved, placeAt(moved.event));
      ({ stop } = own);
      return own.edit;
    };
    // What a selected drawing is taken by may lie beside it, over the cells.
    const drawn = beside.isDrawing() || (all && !areCells(all) && now?.type !== 'drawing') ? draw() : undefined;
    if (drawn || !now || ask?.(now, pointer)) return drawn;
    if (now.type === 'drawing') return first(touch !== 'hold' && isWorked(document, all, now, isMore) ? work(now) : press);
    const index = input.sheet(document, all);
    if (selection) switch (now.type) {
      case 'outline': return foldGroup(document, selection, now.kind, now.group, !now.group.collapsed);
      case 'level': return showLevels(document, selection, now.kind, now.level);
      case 'headingEdge': return size(document, selection, now, clicks);
      case 'divider': return split(selection, now);
      case 'fillHandle':
        if (clicks === 2) {
          const extent = fillExtent(document, selection, context);
          return extent && fillTo(document, selection, extent, context);
        }
        dragged = fills(selection);
        before = input.hold(selection);
        return stay(selection);
      case 'selectionEdge':
        dragged = moves(document, selection, event);
        before = input.hold(selection);
        return stay(selection);
      default:
    }
    // Who holds a finger down on what is selected wants to do something with it.
    if (touch === 'hold' && selection && now.type === 'cell' && !input.editing && index === sheetOf(selection) && selected(document, selection).ranges.some((range) => holds(range, now))) return stay(selection);
    const others = isMore ? selection : input.adding?.(), old = event.shiftKey || input.extends ? selection : undefined;
    const next = pointTo(document, index, now, { ...(old ? { from: old } : others && { adds: others }) });
    if (!next) return undefined;
    dragged = extending(old ?? pointTo(document, index, now)!, now, old ? undefined : others);
    if (now.type === 'checkbox') return toggleBoxes(document, next);
    if (clicks === 2 && now.type === 'cell' && !input.editing) return writing.open(document, next);
    return input.editing && selection ? writing.enter(document, selection, () => next) : { ops: [], selection: next };
  }

  return {
    placeAt,
    point(document: Workbook, selection: WorkbookSelection | undefined, pointer: Press): Edit<WorkbookSelection> | undefined {
      if (pointer.phase === 'down') return down(document, selection, pointer);
      const edit = dragged?.(document, pointer);
      if (pointer.phase === 'up') end();
      return edit;
    },
    // Whether a finger that goes down there takes something along: a drawing that is selected, a knob, the edge of a heading that is
    // selected, the line between two panes. All else scrolls.
    grabs(document: Workbook, selection: WorkbookSelection | undefined, event: MouseEvent): boolean {
      const at = placeAt(event);
      input.isFinger = true;
      if (!selection || beside.grabs(document, selection, at)) return selection !== undefined;
      if (!areCells(selection)) return false;
      if (placeTaken(document, selection, event, 9)) return true;
      if (knobAt(input.knobs(document, selection), at, input.zoom)) return true;
      const hit = hitAt(document, selection, event, 'drag');
      if (hit?.type === 'drawing') return hit.press !== undefined && 'drags' in hit.press;
      if (hit?.type !== 'headingEdge') return hit?.type === 'divider';
      const [first, last] = [wholeLines(hit.kind, hit.index, hit.index)].flatMap(({ top, left, bottom, right }) => [{ row: top, column: left }, { row: bottom, column: right }]);
      return selected(document, selection).ranges.some((range) => holds(range, first!) && holds(range, last!));
    },
    // What is being dragged goes back to where it was. Undefined: nothing is.
    cancel(): Edit<WorkbookSelection> | undefined {
      const { selection } = editor, back = before?.() ?? selection;
      if (!dragged) return undefined;
      end();
      input.trying = undefined;
      return back && { ops: [], selection: { ...back } };
    },
    // For CSS.
    cursor(document: Workbook, selection: WorkbookSelection | undefined, event: MouseEvent): string | undefined {
      const drawn = selection && !areCells(selection) ? beside.cursor(document, selection, placeAt(event)) : undefined, now = drawn ? undefined : hitAt(document, selection, event);
      const taken = placeTaken(document, selection, event);
      if (taken) return taken.leans ? `${taken.leans}-resize` : 'move';
      if (drawn || !now) return drawn;
      if (now.type === 'drawing' && isWorked(document, selection, now, event.ctrlKey || event.metaKey)) return 'pointer';
      if (now.type === 'drawing') return beside.cursor(document, selection, placeAt(event)) ?? 'move';
      if (now.type === 'headingEdge') return now.kind === 'rows' ? 'row-resize' : 'col-resize';
      if (now.type === 'divider') return now.x && now.y ? 'move' : now.x ? 'col-resize' : 'row-resize';
      if (now.type === 'cell') return now.link && !writing.canPick() ? 'pointer' : 'cell';
      return CURSORS[now.type] ?? 'default';
    },
  };
}

const CURSORS: Readonly<Partial<Record<SheetHit['type'], string>>> = { fillHandle: 'crosshair', selectionEdge: 'move' };

const holds = ({ top, bottom, left, right }: CellRange, { row, column }: Place): boolean => row >= top && row <= bottom && column >= left && column <= right;
const within = (value: number, from: number, to: number): number => Math.min(to, Math.max(from, value));

// A hand that clicks is not quite still.
const isAway = ({ event, down }: Press): boolean => Math.hypot(event.clientX - down.clientX, event.clientY - down.clientY) >= 4;

// What there is to fill when the handle is over a cell: further in one direction, the one in which it is more. Over the range itself
// that is what remains of it.
function filled(range: CellRange, { row, column }: Place, { geometry: { rows, columns } }: SheetWindow): CellRange {
  const { top, bottom, left, right } = range;
  const down = row > bottom ? rows.end(row) - rows.end(bottom) : row < top ? rows.start(top) - rows.start(row) : 0;
  const across = column > right ? columns.end(column) - columns.end(right) : column < left ? columns.start(left) - columns.start(column) : 0;
  if (down || across) {
    return down >= across ? { ...range, top: Math.min(top, row), bottom: Math.max(bottom, row) }
      : { ...range, left: Math.min(left, column), right: Math.max(right, column) };
  }
  return rows.end(bottom) - rows.end(row) >= columns.end(right) - columns.end(column) ? { ...range, bottom: row } : { ...range, right: column };
}
