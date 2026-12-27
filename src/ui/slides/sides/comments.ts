// The comments on all slides, in their order, with their answers.
import { entryOf } from '../../../core/entries.ts';
import { plainText } from '../../../core/text/text.ts';
import { addComment, removeComment, replyToComment, resolveComment } from '../../../slides/edit/comments.ts';
import type { SlideComment } from '../../../slides/model.ts';
import { h, setAttribute } from '../../kit/dom.ts';
import { addStyles } from '../../kit/styles.ts';
import { THREAD_STYLES, threadOf, writingField, type Said } from '../../text/thread.ts';
import type { SlidesUi } from '../ui.ts';

let starting = false;                      // somebody has begun a new one

export function newComment(ui: SlidesUi): void {
  starting = true;
  if (ui.shell.hasSide('comments')) ui.shell.done();
  else showComments(ui);
}

export function showComments(ui: SlidesUi): void {
  addStyles(ui.shell.root, THREAD_STYLES);
  ui.shell.side('comments', 'Comments', (refreshed) => {
    const list = h('div', {}), begin = h('div', {});
    let shown: readonly unknown[] = [], rows: { readonly slide: string; readonly shape: string | undefined; readonly element: HTMLElement }[] = [];
    const show = (): void => {
      const { document: { slides, commentAuthors }, slide } = ui, now = [...slides.flatMap(({ id, comments }) => (comments?.length ? [id, comments] : [])), commentAuthors];
      if (starting) {
        starting = false;
        const about = 'slides' in ui.selection ? ui.chosen : ui.drawn.length || ui.isWriting ? ui.selection : ui.chosen, field = writingField('Write a comment', (text) => {
          begin.replaceChildren();
          if (text) ui.change((document) => addComment(document, about as never, { author: ui.author, text, date: new Date() }));
          ui.focus();
        });
        begin.replaceChildren(h('div', { style: { padding: '0 14px 12px' } }, field));
        queueMicrotask(() => { field.focus(); }); // it is in the page by then
      }
      if (now.length !== shown.length || now.some((part, i) => part !== shown[i])) {
        shown = now;
        rows = slides.flatMap(({ id, comments = [] }, index) => comments.filter(({ parent }) => parent === undefined).map((one) => ({ slide: id, shape: one.shape, element: thread(ui, index, one, comments) })));
        const isFew = rows.every((row) => row.slide === slide?.id);
        list.replaceChildren(...(rows.length ? rows.flatMap(({ slide: of, element }, i) => [...(isFew || rows[i - 1]?.slide === of ? [] : [h('div', { class: 'to-heading', style: { padding: '12px 14px 6px' } }, `Slide ${slides.findIndex(({ id }) => id === of) + 1}`)]), element]) : [h('p', { style: { margin: '4px 14px', color: 'var(--to-muted)' } }, 'No comments yet')]));
      }
      const chosen = new Set(ui.drawn.map(({ id }) => id));
      for (const { shape, element } of rows) setAttribute(element, 'aria-current', shape !== undefined && chosen.has(shape) ? 'true' : undefined);
    };
    refreshed(show);
    show();
    return { element: h('div', {}, begin, list) };
  });
}

function thread(ui: SlidesUi, index: number, comment: SlideComment, all: readonly SlideComment[]): HTMLElement {
  const { id, resolved, shape } = comment, said = ({ author, date, text }: SlideComment): Said => ({ author: entryOf(ui.document.commentAuthors ?? {}, author)?.name ?? 'Unknown', date, text: plainText(text) });
  return threadOf({ ...said(comment), isResolved: resolved ?? false, answers: all.filter(({ parent }) => parent === id).map(said) }, ui.isReadOnly ? undefined : {
    resolve: (isResolved) => { ui.change((document) => resolveComment(document, undefined, id, isResolved)); },
    remove: () => { ui.change((document) => removeComment(document, undefined, id)); },
    reply: (text) => { ui.change((document) => replyToComment(document, undefined, id, { author: ui.author, text, date: new Date() })); },
  }, () => {
    ui.go(index);
    const at = shape === undefined ? -1 : ui.document.slides[index]?.shapes.findIndex((one) => one.id === shape) ?? -1;
    if (at >= 0) ui.input.select({ drawings: [{ path: ['slides', index, 'shapes', at] }] });
  });
}
