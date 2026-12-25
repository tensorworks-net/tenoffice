// What keys, typing, the pointer and the clipboard do to a workbook, as commands without a browser in them.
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
import type { SheetWindow } from '../layout/panes.ts';
import type { Workbook } from '../model.ts';
import { moveOn, moveTo, pointTo, selectMore, type SheetView } from './moving.ts';

export interface Editing {
  readonly text: string;
  readonly from: number;                   // what is selected in it
  readonly to: number;
  readonly isNew: boolean;                 // it began with typing over the cell, so that the arrows lead out of it
}

export interface SheetInputOptions extends EditorInputOptions<Workbook, SheetSelection> {
  readonly view: () => SheetView;
  readonly pointAt: (event: MouseEvent) => readonly [x: number, y: number] | undefined;
  readonly context?: EditContext;
  // What the sheet cannot do by itself: open the menu of a filter, follow a link, size a column, select a drawing. True: it was that.
  readonly hit?: (hit: SheetHit, pointer: Pointer<SheetSelection>) => boolean | void;
}

// What is being written now, which is not in the workbook and so is kept beside it.
export interface Writing { editing: Editing | undefined }

export function sheetCommands({ view, pointAt, context = {}, hit: ask }: Omit<SheetInputOptions, 'editor'>, input: Writing): Commands<Workbook, SheetSelection> {
  const nothing = (selection: SheetSelection): SheetCommand => ({ ops: [], selection: { ...selection } }), to = (selection: SheetSelection): SheetCommand => ({ ops: [], selection });
  let own: { readonly text: string; readonly clip: CellClip; readonly cut?: { readonly document: Workbook; readonly selection: SheetSelection } } | undefined; // what was copied here, which is more than others can say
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

  const commands: Commands<Workbook, SheetSelection> = {
    field() {
      void load();
      return input.editing ?? { text: '', from: 0, to: 0 };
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
        case 'cut': if (own) own = { ...own, cut: { document, selection } }; return undefined; // it goes when it is put in elsewhere
        default: return undefined;
      }
    },
    press(document, selection, press) { return pressed(document, selection, press); },
    point(document, selection, pointer) { return pointed(document, selection, pointer); },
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
        const { cut, clip } = own!;
        if (cut?.document !== document) return paste(document, selection, clip); // where the cut cells are is only known as long as nothing has changed
        own = undefined;
        return moveCells(document, cut.selection, selection);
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

  function pointed(document: Workbook, selection: SheetSelection | undefined, pointer: Pointer<SheetSelection>): SheetCommand | undefined {
    const { event, phase, clicks, before } = pointer;
    if (phase !== 'down' && !dragged) return undefined;
    const now = hitAt(document, phase === 'down' ? selection : undefined, event), index = (selection?.path[1] as number | undefined) ?? 0;
    if (phase === 'down') {
      dragged = undefined;
      if (!now || ask?.(now, pointer)) return undefined;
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

  return commands;
}

const within = (value: number, from: number, to: number): number => Math.min(to, Math.max(from, value));

// A hand that clicks is not quite still.
const isAway = ({ event, down }: Pointer<SheetSelection>): boolean => Math.hypot(event.clientX - down.clientX, event.clientY - down.clientY) >= 4;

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
