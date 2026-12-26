// What keys, typing, the pointer and the clipboard do to a workbook, as commands without a browser in them: those for cells, and those
// for the drawings that lie on them.
import type { Edit } from '../../core/document/op.ts';
import type { DrawingSelection } from '../../core/drawing/edit/places.ts';
import type { Commands, Input, Press } from '../../core/text/edit/input/index.ts';
import { clear } from '../edit/clear.ts';
import { toggleFont } from '../edit/formats.ts';
import { select, type SheetCommand, type SheetSelection } from '../edit/selection.ts';
import { paneAt, toSheet } from '../layout/panes.ts';
import type { Workbook } from '../model.ts';
import { cellClipboard } from './clipboard.ts';
import type { CopiedDrawings } from './drawings.ts';
import { sheetKeys } from './keys.ts';
import { moveTo, selectMore } from './moving.ts';
import { sheetPointer } from './pointer.ts';
import { isDrawn, sheetOf, type WorkbookSelection } from './selection.ts';
import type { SheetInputOptions, SheetState } from './state.ts';
import { stay, writingIn, type Writing } from './writing.ts';

const NO_TEXT = { text: '', from: 0, to: 0 };
const FONTS: ReadonlySet<string> = new Set(['bold', 'italic', 'underline', 'strike']);

export function sheetCommands(
  options: SheetInputOptions, input: SheetState, writing: Writing = writingIn(options, input),
): Commands<Workbook, WorkbookSelection> & Pick<ReturnType<typeof sheetPointer>, 'cursor'> {
  const { editor, view, pointAt } = options, clipboard = cellClipboard(options, input, writing), keyed = sheetKeys(options, input, writing);

  // ---- cells ----

  function enter(document: Workbook, selection: SheetSelection, what: Input): SheetCommand | undefined {
    switch (what.does) {
      case 'enter': return writing.goOn(document, selection, 'row', false);
      case 'lineBreak': return writing.goOn(document, selection, 'row', true); // Shift+Enter
      case 'toggle': return FONTS.has(what.what) ? toggleFont(document, selection, what.what as 'bold') : undefined;
      case 'cut':
        if (input.editing) return writing.put(selection, ''); // the browser has copied what is selected of the text
        clipboard.cut(selection);
        return undefined;
      default: return undefined;
    }
  }
  function press(document: Workbook, selection: SheetSelection, key: Press): SheetCommand | undefined {
    const { editing } = input;
    switch (key.does) {
      case 'move': {
        if (editing) {
          const picked = writing.pickBy(document, selection, key);
          if (picked) return picked;
          if (!editing.isNew || key.extend) return undefined; // within the text, which the field does
        }
        const how = input.extends ? { ...key, extend: true } : key;
        return writing.enter(document, selection, (now, seen) => {
          const next = moveTo(document, now, how, seen, input.adding);
          if (how.extend) input.extended = next;
          return next;
        });
      }
      case 'tab': return writing.goOn(document, selection, 'column', key.back);
      case 'enter':
        if (key.held === 'command') return editing && writing.enter(document, selection, (now) => now, { all: true });
        return editing && writing.put(selection, '\n');
      case 'escape':
        clipboard.forget();
        input.extends = false;
        input.adding = undefined;
        return writing.write(undefined, selection);
      case 'edit': return editing ? writing.write({ ...editing, isNew: !editing.isNew }, selection) : writing.open(document, selection);
      case 'delete': return editing ? undefined : key.back ? writing.begin('', selection) : clear(document, selection);
      case 'all': return editing ? writing.write({ ...editing, from: 0, to: editing.text.length }, selection) : stay(selectMore(document, selection, view()));
      default: return undefined;
    }
  }

  // ---- drawings ----

  // The cells to go back to from the drawings, kept through what others change meanwhile.
  let left: unknown, copied: { readonly html: string; readonly drawings: CopiedDrawings } | undefined;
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
  // Where the pointer is on the sheet. Beside the panes, as far from the last one as it is.
  const placeAt = (event: MouseEvent): readonly [x: number, y: number] => {
    const [x, y] = pointAt(event) ?? [0, 0], { window } = view();
    return toSheet(paneAt(window, x, y) ?? window.panes.at(-1)!, window.zoom, x, y);
  };
  const own = (selection: WorkbookSelection | undefined): DrawingSelection | undefined => (selection && isDrawn(selection) ? selection : undefined);

  const pointer = sheetPointer(options, input, writing, {
    cellsOf,
    isDrawing: () => input.drawings?.pointer.tool !== undefined,
    point: (document, selection, { event, phase }) =>
      drawn(input.drawings?.point(document, input.sheet(document, selection), own(selection), { at: placeAt(event), phase, event }), selection),
    cursor: (document, selection, event) => input.drawings?.cursor(document, input.sheet(document, selection), own(selection), placeAt(event)),
  });

  // While drawings are selected nothing is written: the keys are for them.
  return {
    ...pointer,
    field(document, selection) {
      if (document.sheets.some(({ drawings }) => drawings?.length)) input.load().catch(() => {});
      void clipboard.load();
      return (isDrawn(selection) ? undefined : input.editing) ?? NO_TEXT;
    },
    type: (document, selection, typing) => (isDrawn(selection) ? undefined : writing.type(document, selection, typing)),
    input(document, selection, what) {
      if (!isDrawn(selection)) return enter(document, selection, what);
      if (what.does === 'cut' || what.does === 'delete') return drawn(input.drawings?.press(document, selection, { does: 'delete', back: false }), selection);
      return what.does === 'enter' ? drawn(input.drawings?.press(document, selection, { does: 'edit' }), selection) : undefined;
    },
    key: (document, selection, event) => (isDrawn(selection) ? input.drawings?.turn(document, selection, event) : keyed(document, selection, event)),
    press(document, selection, key) {
      if (key.does === 'escape' && input.drawings?.pointer.cancel()) return { ops: [], selection: { ...selection } };
      if (isDrawn(selection)) {
        return drawn(input.drawings?.press(document, selection, key), selection) ?? (key.does === 'escape' ? { ops: [], selection: cellsOf(selection) } : undefined);
      }
      const first = key.does === 'drawings' ? input.drawings?.first(document, sheetOf(selection)) : undefined;
      return first ? { ops: [], selection: leave(selection, first) } : press(document, selection, key);
    },
    copy(document, selection) {
      if (!isDrawn(selection)) return clipboard.copy(document, selection);
      if (!input.drawings) return undefined;
      // Others can make nothing of this.
      copied = { html: `<meta name="tenoffice-drawings" content="${crypto.randomUUID()}">`, drawings: input.drawings.copy(document, selection) };
      return { 'text/html': copied.html };
    },
    async paste(all, files) {
      const picture = files.find(({ type }) => type.startsWith('image/')), page = all['text/html'], again = copied && page?.includes(copied.html) ? copied.drawings : undefined;
      if (again) return (document, selection) => drawn(input.drawings!.paste(document, sheetOf(selection), again), selection);
      if (picture && !page && !all['text/plain']) {
        const drawings = await input.load(), data = new Uint8Array(await picture.arrayBuffer());
        return (document, selection) => drawn(drawings.putPicture(document, cellsOf(selection), data, picture.type, picture.name), selection);
      }
      const command = await clipboard.paste(all);
      return (document, selection) => command(document, cellsOf(selection));
    },
  };
}
