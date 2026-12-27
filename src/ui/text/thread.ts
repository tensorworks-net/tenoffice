// A comment with its answers, as it is seen beside the document, and the field in which one is written.
import { h, icon, onPress } from '../kit/dom.ts';
import { check, trash } from '../kit/icons/base.ts';

export const THREAD_STYLES = `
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

export interface Said { readonly author: string; readonly date?: string | undefined; readonly text: string }
export interface Thread extends Said {
  readonly answers: readonly Said[];
  readonly isResolved: boolean;
}
export interface ThreadActions {           // none of them where nothing may be changed
  resolve?(isResolved: boolean): void;     // absent, as `reply`: a note, which is only there or not
  remove(): void;
  reply?(text: string): void;
}

const when = (date: string | undefined): string => {
  const time = date ? new Date(date) : undefined;
  if (!time || Number.isNaN(time.getTime())) return '';
  return new Intl.DateTimeFormat(undefined, time.toDateString() === new Date().toDateString() ? { timeStyle: 'short' } : { dateStyle: 'medium' }).format(time);
};

export function writingField(label: string, done: (text: string) => void): HTMLTextAreaElement {
  const field = h('textarea', { class: 'to-write', rows: 1, placeholder: label, 'aria-label': label }), finish = (): string => { const text = field.value.trim(); field.value = ''; return text; };
  field.addEventListener('keydown', (event) => {
    event.stopPropagation();
    if (event.key === 'Escape') { field.value = ''; field.blur(); }
    if (event.key !== 'Enter' || event.shiftKey) return;
    event.preventDefault();
    done(finish());
  });
  field.addEventListener('blur', () => { const text = finish(); if (text) done(text); });
  return field;
}

export function threadOf({ isResolved, answers, ...said }: Thread, actions: ThreadActions | undefined, go: () => void): HTMLElement {
  const small = (label: string, path: string, act: () => void): HTMLElement => {
    const button = h('button', { class: 'to-b', type: 'button', 'aria-label': label, title: label }, icon(path, 15));
    onPress(button, (event) => { event.stopPropagation(); act(); });
    return button;
  };
  const element = h('article', { class: 'to-comment', 'data-done': isResolved },
    h('header', {}, h('b', {}, said.author), h('time', {}, when(said.date)), actions?.resolve && small(isResolved ? 'Open again' : 'Resolve', check, () => { actions.resolve!(!isResolved); }), actions && small('Delete', trash, () => { actions.remove(); })),
    h('p', {}, said.text), ...answers.map(({ author, date, text }) => h('div', {}, h('header', {}, h('b', {}, author), h('time', {}, when(date))), h('p', {}, text))),
    actions?.reply && !isResolved && writingField('Reply', (text) => { if (text) actions.reply!(text); }));
  element.addEventListener('mousedown', ({ target }) => { if (!(target instanceof HTMLTextAreaElement)) go(); });
  return element;
}
