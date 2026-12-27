// The comments beside the text, in its order, with their answers.
import { plainText } from '../../../core/text/text.ts';
import { selectOf } from '../../../core/text/edit/selection.ts';
import { addComment, commentsAt, commentsIn, removeComment, replyToComment, resolveComment, type CommentAt } from '../../../word/edit/comments.ts';
import type { Comment } from '../../../word/model.ts';
import { h, setAttribute } from '../../kit/dom.ts';
import { addStyles } from '../../kit/styles.ts';
import { THREAD_STYLES, threadOf, writingField, type Said } from '../../text/thread.ts';
import type { WordUi } from '../ui.ts';

let starting = false;                      // somebody has begun a new one

export function newComment(ui: WordUi): void {
  starting = true;
  if (ui.shell.hasSide('comments')) ui.shell.done();
  else showComments(ui);
}

export function showComments(ui: WordUi): void {
  addStyles(ui.shell.root, THREAD_STYLES);
  ui.shell.side('comments', 'Comments', (refreshed) => {
    const list = h('div', {}), begin = h('div', {});
    let shown: readonly unknown[] = [], rows: { readonly id: string; readonly element: HTMLElement }[] = [];
    const show = (): void => {
      const { document } = ui, now = [document.comments, document.body];
      if (starting) {
        starting = false;
        const at = ui.at, field = writingField('Write a comment', (text) => {
          begin.replaceChildren();
          if (text) ui.text((there) => addComment(there, at, { author: ui.author, text }));
          ui.focus();
        });
        begin.replaceChildren(h('div', { style: { padding: '0 14px 12px' } }, field));
        queueMicrotask(() => { field.focus(); }); // it is in the page by then
      }
      if (now.some((part, i) => part !== shown[i])) {
        const typing = list.contains(globalThis.document.activeElement);
        if (!typing || shown[0] !== now[0]) {
          shown = now;
          rows = commentsIn(document).map((one) => ({ id: one.id, element: thread(ui, one) }));
          list.replaceChildren(...(rows.length ? rows.map(({ element }) => element) : [h('p', { style: { margin: '4px 14px', color: 'var(--to-muted)' } }, 'No comments yet')]));
        }
      }
      const here = new Set(ui.takesText ? commentsAt(document, ui.at).map(({ id }) => id) : []);
      for (const { id, element } of rows) setAttribute(element, 'aria-current', here.has(id) ? 'true' : undefined);
    };
    refreshed(show);
    show();
    return { element: h('div', {}, begin, list) };
  });
}

function thread(ui: WordUi, at: CommentAt): HTMLElement {
  const { id, comment, answers } = at;
  // (`date` is the time where it was written)
  const said = ({ author = 'Unknown', utc, date, content }: Comment): Said => ({ author, date: utc ?? date?.replace(/Z$/, ''), text: plainText(content) });
  return threadOf({ ...said(comment), isResolved: comment.resolved ?? false, answers: answers.map(({ comment: answer }) => said(answer)) }, ui.isReadOnly ? undefined : {
    resolve: (isResolved) => { ui.text((document, here) => resolveComment(document, here, id, isResolved)); },
    remove: () => { ui.text((document, here) => removeComment(document, here, id)); },
    reply: (text) => { ui.text((document, here) => replyToComment(document, here, id, { author: ui.author, text })); },
  }, () => { ui.select(selectOf(at)); });
}
