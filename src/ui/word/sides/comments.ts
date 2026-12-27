// The comments beside the text, in its order, with their answers.
import { plainText } from '../../../core/text/text.ts';
import { selectOf } from '../../../core/text/edit/selection.ts';
import { addComment, commentsAt, commentsIn, removeComment, replyToComment, resolveComment, type CommentAt } from '../../../word/edit/comments.ts';
import type { Comment } from '../../../word/model.ts';
import { h, icon, onPress, setAttribute } from '../../kit/dom.ts';
import { check, trash } from '../../kit/icons/base.ts';
import { addStyles } from '../../kit/styles.ts';
import type { WordUi } from '../ui.ts';

const STYLES = `
.to-comment { padding: 10px 14px; border-top: 1px solid var(--to-line); cursor: pointer; }
.to-comment[aria-current=true] { background: var(--to-hover); }
.to-comment[data-done] > :not(header) { opacity: 0.55; }
.to-comment header { display: flex; align-items: center; gap: 6px; min-height: 28px; }
.to-comment b { flex: 1; min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; font-weight: 600; }
.to-comment time { color: var(--to-muted); font-size: 12px; white-space: nowrap; }
.to-comment p { margin: 2px 0 0; white-space: pre-wrap; overflow-wrap: anywhere; }
.to-comment .to-b { min-width: 28px; height: 28px; padding: 0; border-radius: 4px; }
.to-comment > div { margin-top: 8px; padding-left: 10px; border-left: 2px solid var(--to-line); }
.to-write { width: 100%; min-height: 34px; margin-top: 8px !important; padding: 7px 9px; border: 1px solid var(--to-line); border-radius: 6px; background: var(--to-canvas); resize: vertical; outline: none; field-sizing: content; }
.to-write:focus { border-color: var(--to-accent); }
`;

const when = ({ utc, date }: Comment): string => {
  const said = utc ?? date?.replace(/Z$/, ''), time = said ? new Date(said) : undefined; // `date` is the time where it was written
  if (!time || Number.isNaN(time.getTime())) return '';
  const isToday = time.toDateString() === new Date().toDateString();
  return new Intl.DateTimeFormat(undefined, isToday ? { timeStyle: 'short' } : { dateStyle: 'medium' }).format(time);
};

let starting = false;                      // somebody has begun a new one

export function newComment(ui: WordUi): void {
  starting = true;
  if (ui.shell.hasSide('comments')) ui.shell.done();
  else showComments(ui);
}

export function showComments(ui: WordUi): void {
  addStyles(ui.shell.root, STYLES);
  ui.shell.side('comments', 'Comments', (refreshed) => {
    const list = h('div', {}), begin = h('div', {});
    let shown: readonly unknown[] = [], rows: { readonly id: string; readonly element: HTMLElement }[] = [];
    const show = (): void => {
      const { document } = ui, now = [document.comments, document.body];
      if (starting) {
        starting = false;
        const at = ui.at, field = writing('Write a comment', (text) => {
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

function writing(label: string, done: (text: string) => void): HTMLTextAreaElement {
  const field = h('textarea', { class: 'to-write', rows: 1, placeholder: label, 'aria-label': label });
  field.addEventListener('keydown', (event) => {
    event.stopPropagation();
    if (event.key === 'Escape') { field.value = ''; field.blur(); }
    if (event.key !== 'Enter' || event.shiftKey) return;
    event.preventDefault();
    const text = field.value.trim();
    field.value = '';
    done(text);
  });
  field.addEventListener('blur', () => {
    const text = field.value.trim();
    field.value = '';
    if (text) done(text);
  });
  return field;
}

function thread(ui: WordUi, at: CommentAt): HTMLElement {
  const { id, comment, answers } = at, small = (label: string, path: string, act: () => void): HTMLElement => {
    const button = h('button', { class: 'to-b', type: 'button', 'aria-label': label, title: label }, icon(path, 15));
    onPress(button, (event) => { event.stopPropagation(); act(); });
    return button;
  };
  const words = ({ content }: Comment): Node => h('p', {}, plainText(content));
  const isDone = comment.resolved ?? false;
  const element = h('article', { class: 'to-comment', 'data-done': isDone },
    h('header', {}, h('b', {}, comment.author ?? 'Unknown'), h('time', {}, when(comment)), !ui.isReadOnly && small(isDone ? 'Open again' : 'Resolve', check, () => { ui.text((document, here) => resolveComment(document, here, id, !isDone)); }), !ui.isReadOnly && small('Delete', trash, () => { ui.text((document, here) => removeComment(document, here, id)); })),
    words(comment), ...answers.map(({ comment: answer }) => h('div', {}, h('header', {}, h('b', {}, answer.author ?? 'Unknown'), h('time', {}, when(answer))), words(answer))),
    !ui.isReadOnly && !isDone && writing('Reply', (text) => { if (text) ui.text((document, here) => replyToComment(document, here, id, { author: ui.author, text })); }));
  element.addEventListener('mousedown', ({ target }) => { if (!(target instanceof HTMLTextAreaElement)) ui.select(selectOf(at)); });
  return element;
}
