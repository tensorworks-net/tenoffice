// The comments on this page, with their answers.
import { addComment, answerComment, commentsOn, deleteComment, pathTo, setDone, type CommentThread } from '../../../visio/edit/index.ts';
import type { DrawingComment } from '../../../visio/model.ts';
import { h, setAttribute } from '../../kit/dom.ts';
import { addStyles } from '../../kit/styles.ts';
import { THREAD_STYLES, threadOf, writingField, type Said } from '../../text/thread.ts';
import { nameOf } from '../tabs.ts';
import type { ChartUi } from '../ui.ts';

let starting = false;                      // somebody has begun a new one

export function newComment(ui: ChartUi): void {
  starting = true;
  if (ui.shell.hasSide('comments')) ui.shell.done();
  else showComments(ui);
}

export function showComments(ui: ChartUi): void {
  addStyles(ui.shell.root, THREAD_STYLES);
  ui.shell.side('comments', 'Comments', (refreshed) => {
    const list = h('div', {}), begin = h('div', {});
    let shown: unknown, rows: { readonly page: string; readonly shape: string | undefined; readonly element: HTMLElement }[] = [];
    const show = (): void => {
      const { document, picked: [first], sheet } = ui;
      if (starting) {
        starting = false;
        const about = first?.path ?? ui.path, field = writingField('Write a comment', (text) => {
          begin.replaceChildren();
          if (text) ui.change((now, selection) => addComment(now, selection, about, { author: ui.author, text }));
          ui.focus();
        });
        begin.replaceChildren(h('div', { style: { padding: '0 14px 12px' } }, field));
        queueMicrotask(() => { field.focus(); }); // it is in the page by then
      }
      if (document.comments !== shown || !list.firstChild) {
        shown = document.comments;
        const all = document.pages.map((page, index) => ({ page, index, threads: commentsOn(document, page.id) })).filter(({ threads }) => threads.length), isFew = all.every(({ page }) => page.id === sheet?.id);
        rows = all.flatMap(({ page, index, threads }) => threads.map((one) => ({ page: page.id, shape: one.comment.shape, element: thread(ui, index, one) })));
        list.replaceChildren(...(rows.length ? all.flatMap(({ page, index }) => [...(isFew ? [] : [h('div', { class: 'to-heading', style: { padding: '12px 14px 6px', color: 'var(--to-muted)' } }, nameOf(page, index))]), ...rows.filter((row) => row.page === page.id).map(({ element }) => element)]) : [h('p', { class: 'to-nothing' }, 'No comments')]));
      }
      const chosen = new Set(ui.picked.map(({ shape }) => shape.id));
      for (const { page, shape, element } of rows) setAttribute(element, 'aria-current', page === sheet?.id && shape !== undefined && chosen.has(shape) ? 'true' : undefined);
    };
    refreshed(show);
    show();
    return { element: h('div', {}, begin, list) };
  });
}

function thread(ui: ChartUi, index: number, { comment, answers }: CommentThread): HTMLElement {
  const said = ({ author, date, text }: DrawingComment): Said => ({ author, date, text }), { id, done, shape } = comment;
  return threadOf({ ...said(comment), isResolved: done ?? false, answers: answers.map(said) }, ui.isReadOnly ? undefined : {
    resolve: (isResolved) => { ui.change((document, selection) => setDone(document, selection, id, isResolved)); },
    remove: () => { ui.change((document, selection) => deleteComment(document, selection, id)); },
    reply: (text) => { ui.change((document, selection) => answerComment(document, selection, id, { author: ui.author, text })); },
  }, () => {
    ui.go(index);
    const path = shape === undefined ? undefined : pathTo(ui.document, ['pages', index], shape);
    if (path) ui.input.select({ shapes: [{ path }] });
  });
}
