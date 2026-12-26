// What keys, typing, the pointer and the clipboard do to a workbook, as commands without a browser in them: those for cells, and those
// for the drawings that lie on them.
import { chain, type Edit } from '../../core/document/op.ts';
import { isEquationKey, type EquationCommands } from '../../core/math/edit/insert.ts';
import type { Commands, Input, Press } from '../../core/text/edit/input/index.ts';
import { clear } from '../edit/clear.ts';
import { toggleText } from '../edit/formats.ts';
import { select, selected, type SheetCommand, type SheetSelection } from '../edit/selection.ts';
import type { Workbook } from '../model.ts';
import { moveTo, selectMore } from './moving.ts';
import type { Beside } from './pointer.ts';
import { areCells, isDrawn, isText, sheetOf, type WorkbookSelection } from './selection.ts';
import type { Actions, SheetInputOptions, SheetState } from './state.ts';
import type { Run } from './working.ts';
import { stay, writingIn, type Writing } from './writing.ts';

type Drawn = Exclude<WorkbookSelection, SheetSelection>;
const NOTHING = { text: '', from: 0, to: 0, quiet: true } as const; // is being written: the keyboard on the screen stays away
const FONTS: ReadonlySet<string> = new Set(['bold', 'italic', 'underline', 'strike']);

export function sheetCommands(
  options: SheetInputOptions, input: SheetState, writing: Writing = writingIn(options, input),
  later: Run = () => {},                   // does it once all is loaded that the pointer needs
): Commands<Workbook, WorkbookSelection> & EquationCommands<Workbook, WorkbookSelection> & Pick<ReturnType<Actions['sheetPointer']>, 'cursor'> {
  const { editor, view } = options;
  let parts: ReturnType<typeof partsOf> | undefined;
  const partsOf = ({ cellClipboard, sheetKeys, sheetPointer }: Actions) => ({
    clipboard: cellClipboard(options, input, writing), key: sheetKeys(options, input, writing), pointer: sheetPointer(options, input, writing, beside),
  });
  const actions = (): typeof parts => (parts ??= input.actions && partsOf(input.actions)); // undefined for the moment until they are loaded

  // ---- cells ----

  function enter(document: Workbook, selection: SheetSelection, what: Input): SheetCommand | undefined {
    switch (what.does) {
      case 'enter': return writing.goOn(document, selection, 'row', false);
      case 'lineBreak': return writing.goOn(document, selection, 'row', true); // Shift+Enter
      case 'toggle': return FONTS.has(what.what) ? toggleText(document, selection, what.what as 'bold') : undefined;
      case 'cut':
        if (input.editing) return writing.put(selection, ''); // the browser has copied what is selected of the text
        actions()?.clipboard.cut(selection);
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
          const next = moveTo(document, now, how, seen, input.adding?.());
          if (how.extend) input.extended = next;
          return next;
        });
      }
      case 'tab': return writing.goOn(document, selection, 'column', key.back);
      case 'enter':
        if (key.held === 'command') return editing && writing.enter(document, selection, (now) => now, { all: true });
        return editing && writing.put(selection, '\n');
      case 'escape':
        actions()?.clipboard.forget();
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
  let left: unknown;
  const leave = <S extends WorkbookSelection>(cells: WorkbookSelection | undefined, next: S): S => {
    if (cells && areCells(cells)) left = editor.keep(cells);
    return next;
  };
  const cellsOf = (selection: WorkbookSelection): SheetSelection => {
    if (areCells(selection)) return selection;
    const index = sheetOf(selection), old = left === undefined ? undefined : editor.restore(left), { top: row, left: column } = view().window.panes.at(-1)!.cells;
    return old && areCells(old) && old.path[1] === index ? old : select(index, { top: row, bottom: row, left: column, right: column });
  };
  // Beside the drawings that are selected there are cells, once there are none.
  const drawn = (edit: Edit<Drawn> | undefined, before: WorkbookSelection | undefined): Edit<WorkbookSelection> | undefined => edit && {
    ops: edit.ops, selection: isText(edit.selection) || edit.selection.drawings.length || !before ? leave(before, edit.selection) : cellsOf(before),
  };
  const own = (selection: WorkbookSelection | undefined): Drawn | undefined => (selection && !areCells(selection) ? selection : undefined);

  function inputDrawn(document: Workbook, selection: Drawn, what: Input): Edit<WorkbookSelection> | undefined {
    const { drawings } = input;
    if (isText(selection)) return drawings?.text.input(document, selection, what);
    switch (what.does) {
      case 'cut': return drawn(drawings?.remove(document, selection), selection);
      case 'delete': return drawn(drawings?.press(document, selection, { does: 'delete', back: false }), selection);
      case 'enter': return pressDrawn(document, selection, { does: 'edit' });
      default: return drawings?.text.format(document, selection, what);
    }
  }
  function pressDrawn(document: Workbook, selection: Drawn, key: Press): Edit<WorkbookSelection> | undefined {
    const { drawings } = input;
    if (isText(selection)) return drawings?.text.press(document, selection, key);
    const opened = key.does === 'edit' || key.does === 'enter' ? drawings?.open(document, selection) : undefined; // to write in it, or into the group
    return opened ?? drawn(drawings?.press(document, selection, key), selection) ?? (key.does === 'escape' ? { ops: [], selection: cellsOf(selection) } : undefined);
  }

  // Enter ends what is being drawn from click to click, whatever is selected.
  const finish = (document: Workbook, selection: WorkbookSelection): Edit<WorkbookSelection> | undefined =>
    drawn(input.drawings?.finish(document, input.sheet(document, selection), own(selection)), selection);

  const beside: Beside = {
    cellsOf,
    run: later,
    isDrawing: () => input.drawings?.pointer.tool !== undefined,
    isSelected: ({ sheets }, selection, item) => selection !== undefined && isDrawn(selection) && selection.drawings.some(({ path }) =>
      sheets[path[1] as number]?.drawings?.[path[3] as number] === item),
    point: (document, selection, { event, phase, clicks, touch }, at) =>
      drawn(input.drawings?.point(document, input.sheet(document, selection), own(selection), { at, phase, clicks, event, ...(touch && { touch }) }), selection),
    grabs: (document, selection, at) => input.drawings?.grabs(document, input.sheet(document, selection), own(selection), at) ?? false,
    cursor: (document, selection, at) => input.drawings?.cursor(document, input.sheet(document, selection), own(selection), at),
  };

  // In the shape that somebody writes in, or that is selected, or else in a text box of its own at the active cell.
  const newEquation = (document: Workbook, selection: WorkbookSelection): Edit<WorkbookSelection> | undefined => {
    const { drawings } = input;
    if (areCells(selection)) {
      if (input.editing) return undefined;
      if (!drawings) input.load().then(() => { later(newEquation); }).catch(() => {});
      const box = drawings && drawn(drawings.putEquationBox(document, selection), selection);
      return box && chain<Workbook, WorkbookSelection>(document, box.selection, () => box, (document, selection) => newEquation(document, selection) ?? { ops: [], selection });
    }
    const into = isText(selection) ? { ops: [], selection } : isDrawn(selection) ? drawings?.open(document, selection) : undefined;
    return drawings && into && chain<Workbook, WorkbookSelection>(document, into.selection, () => into, (document, selection) => (isText(selection) && drawings.text.newEquation(document, selection)) || { ops: [], selection });
  };

  // While drawings are selected the keys are for them, or for the text in one of them.
  return {
    newEquation,
    onEquation: (...changes) => (document, selection) => (isText(selection) ? input.drawings?.text.onEquation(document, selection, changes) : undefined),
    point(document, selection, pointer) {
      if (input.isReady(document)) return actions()!.pointer.point(document, selection, pointer);
      later((document, selection) => actions()!.pointer.point(document, selection, pointer));
      return undefined;
    },
    cursor: (document, selection, event) => actions()?.pointer.cursor(document, selection, event),
    over(_document, _selection, event) {
      const { drawings } = input, { pointer } = actions() ?? {};
      return drawings !== undefined && pointer !== undefined && drawings.over(pointer.placeAt(event));
    },
    grabs: (document, selection, event) => actions()?.pointer.grabs(document, selection, event) ?? false,
    pinch(document, selection, { phase, from, to }) {
      const { drawings } = input, { pointer } = actions() ?? {}, at = ([a, b]: typeof from) => [pointer!.placeAt(a), pointer!.placeAt(b)] as const;
      return selection && !areCells(selection) && pointer ? drawings?.pinch(document, selection, phase, at(from), at(to)) : undefined;
    },
    cancel(_, selection) {
      const edit = actions()?.pointer.cancel();
      return input.drawings?.leave() && selection ? { ops: [], selection: { ...selection } } : edit;
    },
    field(document, selection) {
      input.prepare(document).then(() => actions()!.clipboard.load()).catch(() => {});
      return (isText(selection) ? input.drawings?.text.field(document, selection) : areCells(selection) ? input.editing : undefined) ?? NOTHING;
    },
    ready: (_, selection) => (isText(selection) ? input.drawings?.text.equations.ready(selection) : undefined),
    type: (document, selection, typing) => (areCells(selection) ? writing.type(document, selection, typing) : input.drawings?.type(document, selection, typing)),
    input: (document, selection, what) => (what.does === 'enter' ? finish(document, selection) : undefined) ?? (areCells(selection) ? enter(document, selection, what) : inputDrawn(document, selection, what)),
    key(document, selection, event) {
      if (areCells(selection)) return actions()?.key(document, selection, event);
      if (event.altKey) input.drawings?.text.equations.prepare(); // for what comes next may be =
      if (isEquationKey(event)) return newEquation(document, selection);
      return isDrawn(selection) ? input.drawings?.turn(document, selection, event) : undefined;
    },
    press(document, selection, key) {
      const calledOff = key.does === 'escape' ? actions()?.pointer.cancel() : undefined;
      if (key.does === 'escape' && input.drawings?.cancel()) return { ops: [], selection: { ...selection } };
      if (calledOff) return calledOff;
      if (!areCells(selection)) return pressDrawn(document, selection, key);
      const first = key.does === 'drawings' ? input.drawings?.first(document, sheetOf(selection)) : undefined;
      if (!first) return press(document, selection, key);
      const { ops, selection: cells } = writing.enter(document, selection, (now) => now);
      return { ops, selection: input.editing ? cells : leave(cells, first) };
    },
    copy(document, selection) {
      if (areCells(selection)) return actions()?.clipboard.copy(document, selection);
      return isText(selection) ? input.drawings?.text.copy(document, selection) : input.drawings?.copy(document, selection);
    },
    async paste(all, files) {
      const picture = files.find(({ type }) => type.startsWith('image/')), page = all['text/html'], clip = await (await import('../../core/edit/clipboard.ts')).drawingsFrom(all);
      if (clip && !input.editing) {
        const drawings = await input.load();
        return (document, selection) => {
          const index = sheetOf(selection), isBeside = !areCells(selection) && drawings.isBeside(clip, index);
          return drawn(drawings.paste(document, index, isBeside ? undefined : selected(document, cellsOf(selection)).active, clip), selection);
        };
      }
      if (picture && (page ? await isPicture(page) : !all['text/plain']) && !input.editing) {
        const drawings = await input.load(), data = new Uint8Array(await picture.arrayBuffer());
        return (document, selection) => drawn(drawings.putPicture(document, cellsOf(selection), data, picture.type, picture.name), selection);
      }
      await input.begin();
      const command = await actions()!.clipboard.paste(all);
      return (document, selection) => (isText(selection) ? input.drawings?.text.paste(document, selection, all) : command(document, cellsOf(selection)));
    },
  };
}

// Beside a picture that is copied in a browser there is a page that only shows it.
const isPicture = async (html: string | undefined): Promise<boolean> => !html || (await import('../../core/html/pictures.ts')).isOnlyPicture(html);
