// The comments of the sheet beside it, by where they are, with their answers.
import { entryOf } from '../../../core/entries.ts';
import { plainText } from '../../../core/text/text.ts';
import { addComment, removeComment, replyToComment, resolveComment } from '../../../sheets/edit/comments.ts';
import { cellRange, type SheetCommand, type SheetSelection } from '../../../sheets/edit/selection.ts';
import type { CellComment, Workbook } from '../../../sheets/model.ts';
import { cellName, parseCell } from '../../../sheets/refs.ts';
import { h, setAttribute } from '../../kit/dom.ts';
import { type Said, THREAD_STYLES, threadOf, writingField } from '../../text/thread.ts';
import { addStyles } from '../../kit/styles.ts';
import type { SheetsUi } from '../ui.ts';

let starting = false;                      // somebody has begun a new one

export function startComment(ui: SheetsUi): void {
  starting = true;
  if (ui.shell.hasSide('comments')) ui.shell.done();
  else showComments(ui);
}
export function toggleComments(ui: SheetsUi): void {
  if (ui.shell.hasSide('comments')) ui.shell.closeSide('comments');
  else showComments(ui);
}

function showComments(ui: SheetsUi): void {
  addStyles(ui.shell.root, THREAD_STYLES);
  ui.shell.side('comments', 'Comments', (refreshed) => {
    const list = h('div', {}), begin = h('div', {});
    let shown: readonly CellComment[] | undefined, sheet = -1, rows: { readonly cell: string; readonly element: HTMLElement }[] = [];
    const show = (): void => {
      const { comments = [] } = ui.sheet, { active } = ui.selected, here = cellName(active.row, active.column);
      if (starting) {
        starting = false;
        const at = ui.cells, field = writingField(`Comment on ${here}`, (text) => {
          begin.replaceChildren();
          if (text) ui.do((document, selection) => ({ ops: addComment(document, { ...at, path: selection.path }, { author: ui.author, text, date: new Date() }, true).ops, selection }));
          ui.focus();
        });
        begin.replaceChildren(h('div', { style: { padding: '0 14px 12px' } }, field));
        queueMicrotask(() => { field.focus(); }); // it is in the page by then
      }
      if (shown !== comments && !(shown?.length === 0 && !comments.length) || sheet !== ui.index) {
        [shown, sheet] = [comments, ui.index];
        const place = ({ cell }: CellComment): number => { const { row, column } = parseCell(cell) ?? { row: 0, column: 0 }; return row * 16384 + column; };
        rows = comments.filter(({ parent }) => parent === undefined).sort((a, b) => place(a) - place(b)).map((one) => ({ cell: one.cell, element: thread(ui, one, comments.filter(({ parent }) => parent === one.id)) }));
        list.replaceChildren(...(rows.length ? rows.map(({ element }) => element) : [h('p', { style: { margin: '4px 14px', color: 'var(--to-muted)' } }, 'No comments in this sheet')]));
      }
      for (const { cell, element } of rows) setAttribute(element, 'aria-current', cell === here ? 'true' : undefined);
    };
    refreshed(show);
    show();
    return { element: h('div', {}, begin, list) };
  });
}

// Notes begin with who wrote them, which is said above already.
export function saidIn({ people = {} }: Workbook, { author, text, date }: CellComment): Said {
  const name = author === undefined ? '' : entryOf(people, author) ?? author, plain = plainText(text).trim(); // of those who answer each other there is a list
  return { author: name || 'Unknown', date, text: name && plain.startsWith(`${name}:`) ? plain.slice(name.length + 1).trim() : plain };
}

function thread(ui: SheetsUi, comment: CellComment, answers: readonly CellComment[]): HTMLElement {
  const { id, cell, resolved = false, threaded } = comment, said = (one: CellComment): Said => saidIn(ui.document, one), own = said(comment);
  const change = (command: (document: Workbook, selection: SheetSelection) => SheetCommand): void => { ui.do((document, selection) => ({ ops: command(document, selection).ops, selection })); };
  return threadOf({ ...own, author: `${cell}  ${own.author}`, isResolved: resolved, answers: answers.map(said) }, ui.isReadOnly ? undefined : {
    remove() { change((document, selection) => removeComment(document, selection, id)); },
    ...(threaded && {
      resolve: (isResolved: boolean) => { change((document, selection) => resolveComment(document, selection, id, isResolved)); },
      reply: (text: string) => { change((document, selection) => replyToComment(document, selection, id, { author: ui.author, text, date: new Date() })); },
    }),
  }, () => { const at = parseCell(cell); if (at) ui.goTo(ui.index, cellRange(at)); });
}
