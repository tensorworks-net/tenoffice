// A Word document that is written in as an application has it that draws its text itself: what is typed comes through a
// TextField, what is copied and pasted through the events of the clipboard. test/input.browser.ts presses the keys.
import { fieldOf, TextField, typeOver, type Input } from '@tensorworks-net/tenoffice/core/text/edit/input';
import { createDocument, plainText, type WordDocument } from '@tensorworks-net/tenoffice/word';
import {
  clipboardWriter, copy, deleteSelection, doInput, editDocument, fromClipboard, inputRule, move, paste, select, selectAll, typeText, type Clipboard, type TextEdit, type TextSelection,
} from '@tensorworks-net/tenoffice/word/edit';

const write = await clipboardWriter();
let editor = editDocument(createDocument('')), foreign = false, pasting: Promise<void> = Promise.resolve();
const log: string[] = [];                  // the kinds of the events, for whoever wonders

function run(command: (document: WordDocument, selection: TextSelection) => TextEdit | undefined, join?: string): void {
  const edit = command(editor.document, editor.selection!);
  if (!edit) return;
  if (edit.ops.length) editor.apply(edit.ops, { selection: edit.selection, ...(join !== undefined && { join }) });
  else editor.selection = edit.selection;
  field.refresh();
}

// Where lines of so many letters begin, as if the text were laid out.
let width = Infinity;
function linesOf(_: unknown, from: number, to: number): number[] {
  const found: number[] = [], text = plainText(editor.document.body, () => '\ufffc');
  for (let start = 0; start < text.length;) {
    const end = text.indexOf('\n', start), most = text.lastIndexOf(' ', start + width);
    if (end >= 0 && end <= start + width) start = end + 1;
    else if (start + width >= text.length) break;
    else found.push(start = most > start ? most + 1 : start + width);
  }
  return found.filter((offset) => offset > from && offset < to);
}

const field = new TextField({
  label: 'Document',
  read: () => fieldOf(editor.document, editor.selection!, undefined, linesOf),
  type: (typing, composing) => {
    run((document, selection) => typeOver(document, selection, typing, typeText), 'typing');
    if (!composing && typing.text.length === 1) run((document, selection) => inputRule(document, selection));
  },
  input: (input: Input) => {
    if (input.does === 'undo') editor.undo();
    else if (input.does === 'redo') editor.redo();
    else run((document, selection) => doInput(document, selection, input));
    field.refresh();
  },
});
const { element } = field;
document.body.append(element);
for (const type of ['beforeinput', 'input'] as const) element.addEventListener(type, (event) => { log.push(`${type} ${event.inputType} ${JSON.stringify(event.data)}${event.isComposing ? ' composing' : ''}${event.cancelable ? '' : ' final'}`); }, { capture: true });
for (const type of ['compositionstart', 'compositionupdate', 'compositionend'] as const) element.addEventListener(type, (event) => { log.push(`${type} ${JSON.stringify(event.data)}`); });

const onCopy = (event: ClipboardEvent): void => {
  const fragment = copy(editor.document, editor.selection!);
  if (!fragment) return;
  event.preventDefault();
  for (const [type, text] of Object.entries(write(fragment))) event.clipboardData!.setData(type, text);
  if (event.type === 'cut') run(deleteSelection);
};
element.addEventListener('copy', onCopy);
element.addEventListener('cut', onCopy);
element.addEventListener('paste', (event) => {
  event.preventDefault();
  const data = event.clipboardData!, types = data.types.filter((type) => type !== 'Files' && !(foreign && type !== 'text/html'));
  const clipboard: Clipboard = Object.fromEntries(types.map((type) => [type, data.getData(type)]));
  log.push(`paste ${Object.keys(clipboard).join(' ')}`);
  pasting = (async () => {
    const fragment = await fromClipboard(clipboard);
    if (fragment !== undefined) run((document, selection) => paste(document, selection, fragment));
  })();
});
// The keys that move the caret are the application's own.
element.addEventListener('keydown', (event) => {
  const { key, shiftKey, ctrlKey } = event;
  if (key === 'ArrowLeft' || key === 'ArrowRight') run((document, selection) => ({ ops: [], selection: move(document, selection, ctrlKey ? 'word' : 'letter', key === 'ArrowLeft' ? -1 : 1, shiftKey) }));
  // Firefox does not say that somebody wants this.
  else if (key === 'b' && ctrlKey) run((document, selection) => doInput(document, selection, { does: 'toggle', what: 'bold' }));
  else if (key === 'a' && ctrlKey) run((document, selection) => ({ ops: [], selection: selectAll(document, selection) }));
  else return;
  event.preventDefault();
});

const app = {
  log,
  open(content: Parameters<typeof createDocument>[0], from: number, to = from, letters?: number): void {
    width = letters ?? Infinity;
    editor = editDocument(createDocument(content));
    editor.selection = select(['body'], from, to);
    log.length = 0;
    field.focus();
  },
  select(from: number, to = from): void { editor.selection = select(['body'], from, to); field.refresh(); },
  // The text with the caret in it, or what is selected in brackets.
  said(): string {
    const { anchor, focus } = editor.selection!, text = plainText(editor.document.body, () => '\ufffc'), [from, to] = [Math.min(anchor.offset, focus.offset), Math.max(anchor.offset, focus.offset)];
    return from === to ? `${text.slice(0, from)}|${text.slice(from)}` : `${text.slice(0, from)}[${text.slice(from, to)}]${text.slice(to)}`;
  },
  body: () => editor.document.body,
  field: () => element.textContent,
  lines: () => Array.from(element.childNodes, ({ textContent }) => textContent),
  // Whether the caret is where the element is, which is all that is seen of the text in it.
  caretWithin(): boolean {
    const own = element.getBoundingClientRect(), range = getSelection()!.getRangeAt(0), { left, top, bottom } = range.getClientRects()[0] ?? range.startContainer.parentElement!.getBoundingClientRect();
    return left >= own.left - 2 && left <= own.right + 2 && Math.abs(top + bottom - own.top - own.bottom) < own.height;
  },
  onlyHtml(): void { foreign = true; },
  pasted: () => pasting,
};
export type App = typeof app;
Object.assign(globalThis, { app });
