// What keys, typing, the pointer and the clipboard do to a workbook, as commands without a browser in them.
import type { Edit } from '../../core/document/op.ts';
import type { DrawingSelection } from '../../core/drawing/edit/places.ts';
import { PIXELS_PER_POINT } from '../../core/paint/show.ts';
import type { Clipboard, Commands, EditorInputOptions, Pointer, Press } from '../../core/text/edit/input/index.ts';
import { clear } from '../edit/clear.ts';
import { copy, type CellClip } from '../edit/clip.ts';
import { editableText, enterText, toggleBoxes } from '../edit/enter.ts';
import { clipText, pasteText } from '../edit/exchange.ts';
import { fillExtent, fillTo } from '../edit/fill.ts';
import { toggleFont } from '../edit/formats.ts';
import { moveCells } from '../edit/move.ts';
import { foldGroup } from '../edit/outline.ts';
import { paste } from '../edit/paste.ts';
import { select, selected, type EditContext, type Place, type SheetCommand, type SheetSelection } from '../edit/selection.ts';
import type { CellRange } from '../grid.ts';
import { sheetHit, type SheetHit } from '../layout/hit.ts';
import { paneAt, toSheet, type SheetWindow } from '../layout/panes.ts';
import type { Workbook } from '../model.ts';
import type { CopiedDrawings, SheetDrawings } from './drawings.ts';
import { moveOn, moveTo, pointTo, selectMore, type SheetView } from './moving.ts';
import { isDrawn, sheetOf, type WorkbookSelection } from './selection.ts';

export interface Editing {
  readonly text: string;
  readonly from: number;                   // what is selected in it
  readonly to: number;
  readonly isNew: boolean;                 // it began with typing over the cell, so that the arrows lead out of it
}

export interface SheetInputOptions extends EditorInputOptions<Workbook, WorkbookSelection> {
  readonly view: () => SheetView;
  readonly pointAt: (event: MouseEvent) => readonly [x: number, y: number] | undefined;
  readonly context?: EditContext;
  // What the sheet cannot do by itself: open the menu of a filter, follow a link, size a column, press a button that is drawn on it.
  // True: it was that.
  readonly hit?: (hit: SheetHit, pointer: Pointer<WorkbookSelection>) => boolean | void;
  readonly scale?: () => number;           // CSS pixels for a point of the window: what drawings are taken by is as large at any. Default: 96 / 72
}

// What is being written now, which is not in the workbook and so is kept beside it, and what is done to drawings, loaded when there are
// some, or somebody wants to draw one.
export class SheetState {
  readonly #options: Pick<SheetInputOptions, 'view' | 'scale'>;
  #loading: Promise<SheetDrawings> | undefined;
  editing: Editing | undefined;
  drawings: SheetDrawings | undefined;

  constructor(options: Pick<SheetInputOptions, 'view' | 'scale'>) { this.#options = options; }

  load(): Promise<SheetDrawings> {
    const { view, scale = () => PIXELS_PER_POINT } = this.#options;
    return (this.#loading ??= import('./drawings.ts').then(({ SheetDrawings }) => (this.drawings = new SheetDrawings(view, () => view().window.zoom * scale()))).catch((problem: unknown) => {
      this.#loading = undefined;           // without a network the next time tries again
      throw problem;
    }));
  }
}

const NO_TEXT = { text: '', from: 0, to: 0 };

export function sheetCommands({ editor, view, pointAt, context = {}, hit: ask }: SheetInputOptions, input: SheetState): Commands<Workbook, WorkbookSelection> {
  const nothing = (selection: SheetSelection): SheetCommand => ({ ops: [], selection: { ...selection } }), to = (selection: SheetSelection): SheetCommand => ({ ops: [], selection });
  let own: { readonly text: string; readonly clip: CellClip; readonly cut?: unknown } | undefined; // what was copied here, which is more than others can say, and where it was cut
  let dragged: { readonly hit: SheetHit; readonly from: SheetSelection; readonly adds?: SheetSelection } | undefined;

  // What makes HTML of cells is loaded when somebody begins to work here, for a copy event does not wait.
  let html: typeof import('../edit/clipboard/index.ts') | undefined, loading: Promise<unknown> | undefined;
  const load = (): Promise<unknown> => (loading ??= import('../edit/clipboard/index.ts').then((all) => { html = all; }));

  const write = (editing: Editing | undefined, selection: SheetSelection): SheetCommand => {
    input.editing = editing;
    return nothing(selection);
  };
  const open = (document: Workbook, selection: SheetSelection): SheetCommand => {
    const text = editableText(document, selection, context);
    return write({ text, from: text.length, to: text.length, isNew: false }, selection);
  };
  // Enters what has been written, if anything, and goes on from there.
  const enter = (document: Workbook, selection: SheetSelection, next: (selection: SheetSelection) => SheetSelection, how: { readonly all?: boolean } = {}): SheetCommand => {
    const { editing } = input, { ops } = editing ? enterText(document, selection, editing.text, { ...context, ...how }) : { ops: [] };
    // It was refused, being a formula that nobody can read, say. Then it stays as it was written, to be put right.
    if (editing && !ops.length && editing.text !== editableText(document, selection, context)) return write(editing, selection);
    input.editing = undefined;
    return { ops, selection: next(selection) };
  };
  const hitAt = (document: Workbook, selection: SheetSelection | undefined, event: MouseEvent): SheetHit | undefined => {
    const point = pointAt(event), { window, environment } = view(), index = (selection?.path[1] as number | undefined) ?? 0;
    const { ranges, active } = selection ? selected(document, selection) : {};
    return point && sheetHit(document, index, window, ...point, environment, { ...(ranges && { selection: ranges }), ...(active && { active }) });
  };

  // The cells to go back to from the drawings, kept through what others change meanwhile.
  let left: unknown, isDrawing = false, copied: { readonly html: string; readonly drawings: CopiedDrawings } | undefined;
  const leave = <S extends WorkbookSelection>(cells: WorkbookSelection | undefined, next: S): S => {
    if (cells && !isDrawn(cells)) left = editor.keep(cells);
    return next;
  };
  const cellsOf = (selection: WorkbookSelection): SheetSelection => {
    if (!isDrawn(selection)) return selection;
    const index = sheetOf(selection), old = left === undefined ? undefined : editor.restore(left), { top: row, left: column } = view().window.panes.at(-1)!.cells;
    return old && !isDrawn(old) && old.path[1] === index ? old : select(index, { top: row, bottom: row, left: column, right: column });
  };
  // Beside the drawings that are selected there are cells, once there are none.
  const drawn = (edit: Edit<DrawingSelection> | undefined, before: WorkbookSelection | undefined): Edit<WorkbookSelection> | undefined => edit && {
    ops: edit.ops, selection: edit.selection.drawings.length || !before ? leave(before, edit.selection) : cellsOf(before),
  };

  const commands: Commands<Workbook, SheetSelection> = {
    field() {
      void load();
      return input.editing ?? NO_TEXT;
    },
    type(_, selection, { from, to, text, select: [begin, end] }) {
      const old = input.editing ?? { text: '', from: 0, to: 0, isNew: true }, start = Math.max(0, old.from + from), at = start + text.length;
      return write({ ...old, text: old.text.slice(0, start) + text + old.text.slice(old.to + to), from: at + begin, to: at + end }, selection);
    },
    input(document, selection, input) {
      switch (input.does) {
        case 'enter': return enter(document, selection, (now) => moveOn(document, now, 'row', false, view()));
        case 'lineBreak': return enter(document, selection, (now) => moveOn(document, now, 'row', true, view())); // Shift+Enter
        case 'toggle': return ['bold', 'italic', 'underline', 'strike'].includes(input.what) ? toggleFont(document, selection, input.what as 'bold') : undefined;
        case 'cut': if (own) own = { ...own, cut: editor.keep(selection) }; return undefined; // it goes when it is put in elsewhere
        default: return undefined;
      }
    },
    press(document, selection, press) { return pressed(document, selection, press); },
    copy(document, selection) {
      const clip = input.editing ? undefined : copy(document, selection, context);
      if (!clip) return undefined;
      own = { clip, text: clipText(clip, context) };
      return { 'text/plain': own.text, ...(html && { 'text/html': html.clipHtml(clip, context) }) };
    },
    paste: async (clipboard: Clipboard) => {
      const text = clipboard['text/plain'] ?? '', isOwn = own && same(own.text, text), page = clipboard['text/html'];
      if (page && !isOwn) await load();
      return (document, selection) => {
        if (input.editing) return undefined;
        if (!isOwn) return page ? html!.pasteHtml(document, selection, page, context) : pasteText(document, selection, text, context);
        const { cut, clip } = own!, from = cut === undefined ? undefined : editor.restore(cut); // which others may have moved meanwhile, or deleted
        if (!from || isDrawn(from)) return paste(document, selection, clip);
        own = undefined;
        return moveCells(document, from, selection);
      };
    },
  };

  function pressed(document: Workbook, selection: SheetSelection, press: Press): SheetCommand | undefined {
    const { editing } = input;
    switch (press.does) {
      case 'move':
        if (editing && (!editing.isNew || press.extend)) return undefined; // within the text, which the field does
        return enter(document, selection, (now) => moveTo(document, now, press, view()));
      case 'tab': return enter(document, selection, (now) => moveOn(document, now, 'column', press.back, view()));
      case 'enter':
        if (press.held === 'command') return editing && enter(document, selection, (now) => now, { all: true });
        return editing && write({ ...editing, text: `${editing.text.slice(0, editing.from)}\n${editing.text.slice(editing.to)}`, from: editing.from + 1, to: editing.from + 1 }, selection);
      case 'escape': own = own && { text: own.text, clip: own.clip }; return write(undefined, selection);
      case 'edit': return editing ? write({ ...editing, isNew: !editing.isNew }, selection) : open(document, selection);
      case 'delete': return editing ? undefined : press.back ? write({ text: '', from: 0, to: 0, isNew: true }, selection) : clear(document, selection);
      case 'all': return editing ? write({ ...editing, from: 0, to: editing.text.length }, selection) : to(selectMore(document, selection, view()));
      default: return undefined;
    }
  }

  // Where the pointer is on the sheet. Beside the panes, as far from the last one as it is.
  const placeAt = (event: MouseEvent): readonly [x: number, y: number] => {
    const [x, y] = pointAt(event) ?? [0, 0], { window } = view();
    return toSheet(paneAt(window, x, y) ?? window.panes.at(-1)!, window.zoom, x, y);
  };
  const pointDrawing = (document: Workbook, selection: WorkbookSelection | undefined, { event, phase }: Pointer<WorkbookSelection>): Edit<WorkbookSelection> | undefined =>
    drawn(input.drawings?.point(document, selection ? sheetOf(selection) : 0, selection && isDrawn(selection) ? selection : undefined, { at: placeAt(event), phase, event }), selection);

  function pointed(document: Workbook, all: WorkbookSelection | undefined, pointer: Pointer<WorkbookSelection>): Edit<WorkbookSelection> | undefined {
    const { event, phase, clicks } = pointer;
    if (phase !== 'down' && isDrawing) return pointDrawing(document, all, pointer);
    if (phase !== 'down' && !dragged) return undefined;
    const selection = all && cellsOf(all), before = pointer.before && cellsOf(pointer.before);
    const now = hitAt(document, phase === 'down' && all && !isDrawn(all) ? all : undefined, event), index = (selection?.path[1] as number | undefined) ?? 0;
    if (phase === 'down') {
      dragged = undefined;
      // What a selected drawing is taken by may lie beside it, over the cells.
      const hasGrips = all && isDrawn(all) && now?.type !== 'drawing', taken = hasGrips ? pointDrawing(document, all, pointer) : undefined;
      isDrawing = taken !== undefined;
      if (taken) return taken;
      if (!now || ask?.(now, pointer)) return undefined;
      if (now.type === 'drawing') {
        const next = pointDrawing(document, all, pointer);
        isDrawing = next !== undefined;
        return next && input.editing && selection ? { ...enter(document, selection, (cells) => cells), selection: next.selection } : next;
      }
      if (selection && now.type === 'outline') return foldGroup(document, selection, now.kind, now.group, !now.group.collapsed);
      if (selection && now.type === 'fillHandle' && clicks === 2) { const extent = fillExtent(document, selection, context); return extent && fillTo(document, selection, extent); }
      const adds = event.ctrlKey || event.metaKey ? selection : undefined, next = now.type === 'fillHandle' || now.type === 'selectionEdge' ? selection
        : pointTo(document, index, now, { ...(event.shiftKey && selection && { from: selection }), ...(adds && !event.shiftKey && { adds }) });
      if (!next) return undefined;
      dragged = { hit: now, from: event.shiftKey ? selection! : adds ? pointTo(document, index, now)! : next, ...(adds && { adds }) };
      if (now.type === 'checkbox') return toggleBoxes(document, next);
      if (clicks === 2 && now.type === 'cell') return open(document, next);
      return input.editing && selection ? enter(document, selection, () => next) : to(next);
    }
    const { hit, from, adds } = dragged!;
    if (phase === 'up') dragged = undefined;
    if (!now) return undefined;
    if (hit.type !== 'fillHandle' && hit.type !== 'selectionEdge') {
      const next = phase === 'drag' ? pointTo(document, index, now.type === hit.type || hit.type === 'cell' ? now : hit, { from, ...(adds && { adds }) }) : undefined;
      return next && to(next);
    }
    // These do something once they are let go of, and until then what will come of it is what is selected.
    if (!before) return undefined;
    if (!isAway(pointer)) return to(before); // a click, or back where it was
    if (now.type !== 'cell') return undefined;
    const { ranges: [range], active } = selected(document, before);
    if (hit.type === 'selectionEdge') {
      // By which cell of it they are held: the edge is half over the one beside.
      const { top, bottom, left, right } = range!, held = hitAt(document, undefined, pointer.down);
      if (held?.type !== 'cell') return undefined;
      const rows = now.row - within(held.row, top, bottom), columns = now.column - within(held.column, left, right);
      if ((!rows && !columns) || top + rows < 0 || left + columns < 0) return to(before);
      const goal = select(index, { top: top + rows, bottom: bottom + rows, left: left + columns, right: right + columns });
      return phase === 'up' ? moveCells(document, before, goal) : to(goal);
    }
    const extent = filled(range!, now, view().window);
    return phase === 'up' ? fillTo(document, before, extent) : to(select(index, extent, active));
  }

  // While drawings are selected nothing is written: the keys are for them.
  return {
    field(document, selection) {
      if (document.sheets.some(({ drawings }) => drawings?.length)) input.load().catch(() => {});
      return isDrawn(selection) ? NO_TEXT : commands.field(document, selection);
    },
    type: (document, selection, typing) => (isDrawn(selection) ? undefined : commands.type(document, selection, typing)),
    input(document, selection, what) {
      if (!isDrawn(selection)) return commands.input!(document, selection, what);
      if (what.does === 'cut' || what.does === 'delete') return drawn(input.drawings?.press(document, selection, { does: 'delete', back: false }), selection);
      return what.does === 'enter' ? drawn(input.drawings?.press(document, selection, { does: 'edit' }), selection) : undefined;
    },
    key: (document, selection, event) => (isDrawn(selection) ? input.drawings?.turn(document, selection, event) : undefined),
    press(document, selection, press) {
      if (press.does === 'escape' && input.drawings?.pointer.cancel()) return { ops: [], selection: { ...selection } };
      if (isDrawn(selection)) return drawn(input.drawings?.press(document, selection, press), selection) ?? (press.does === 'escape' ? { ops: [], selection: cellsOf(selection) } : undefined);
      const first = press.does === 'drawings' ? input.drawings?.first(document, sheetOf(selection)) : undefined;
      return first ? { ops: [], selection: leave(selection, first) } : commands.press!(document, selection, press);
    },
    point: pointed,
    copy(document, selection) {
      if (!isDrawn(selection)) return commands.copy!(document, selection);
      if (!input.drawings) return undefined;
      copied = { html: `<meta name="tenoffice-drawings" content="${crypto.randomUUID()}">`, drawings: input.drawings.copy(document, selection) }; // which others can make nothing of
      return { 'text/html': copied.html };
    },
    async paste(clipboard, files) {
      const picture = files.find(({ type }) => type.startsWith('image/')), own = clipboard['text/html'], again = copied && own?.includes(copied.html) ? copied.drawings : undefined;
      if (again) return (document, selection) => drawn(input.drawings!.paste(document, sheetOf(selection), again), selection);
      if (picture && !own && !clipboard['text/plain']) {
        const drawings = await input.load(), data = new Uint8Array(await picture.arrayBuffer());
        return (document, selection) => drawn(drawings.putPicture(document, cellsOf(selection), data, picture.type, picture.name), selection);
      }
      const command = await commands.paste!(clipboard, files);
      return command && ((document, selection) => command(document, cellsOf(selection)));
    },
  };
}

const within = (value: number, from: number, to: number): number => Math.min(to, Math.max(from, value));

// A hand that clicks is not quite still.
const isAway = ({ event, down }: Pointer<WorkbookSelection>): boolean => Math.hypot(event.clientX - down.clientX, event.clientY - down.clientY) >= 4;

// What there is to fill when the handle is over a cell: further in one direction, the one in which it is more. Over the range itself
// that is what remains of it.
function filled(range: CellRange, { row, column }: Place, { geometry: { rows, columns } }: SheetWindow): CellRange {
  const { top, bottom, left, right } = range;
  const down = row > bottom ? rows.end(row) - rows.end(bottom) : row < top ? rows.start(top) - rows.start(row) : 0;
  const across = column > right ? columns.end(column) - columns.end(right) : column < left ? columns.start(left) - columns.start(column) : 0;
  if (down || across) return down >= across ? { ...range, top: Math.min(top, row), bottom: Math.max(bottom, row) } : { ...range, left: Math.min(left, column), right: Math.max(right, column) };
  return rows.end(bottom) - rows.end(row) >= columns.end(right) - columns.end(column) ? { ...range, bottom: row } : { ...range, right: column };
}

const same = (a: string, b: string): boolean => a.replace(/\r\n?/g, '\n').trimEnd() === b.replace(/\r\n?/g, '\n').trimEnd();
