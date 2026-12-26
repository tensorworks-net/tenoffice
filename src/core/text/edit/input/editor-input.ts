// What people do to the element that shows a document, typing, pressing keys, clicking, dragging, copying and pasting, as
// edits of an editor. What an application makes of each is in its `Commands`: word/input and slides/input have them. This
// is the part with the browser in it, which is the same for all.
//
//   const input = wordInput({ editor, layout: () => layout, pointAt, changed });
//   const stop = input.listen(element);     // which has the pages in it, and scrolls along with them
//   input.run((document, selection) => toggleText(document, selection, 'bold'));      // a button
//
// The element is only needed for listening, so all else can be made where there is no browser.
import type { Editing } from '../../../edit/editing.ts';
import type { Edit } from '../../../document/op.ts';
import { listenToClipboard, type Clipboard } from './clipboard.ts';
import { pressOf, type KeyPress, type Press } from './keys.ts';
import type { Input } from './kinds.ts';
import { TextField } from './text-field.ts';
import type { Field, Typing } from './typing.ts';

export type Command<D, S> = (document: D, selection: S) => Edit<S> | undefined; // undefined: it is not up to this

export interface Pointer<S> {
  readonly event: MouseEvent;
  readonly phase: 'down' | 'drag' | 'up';  // 'drag' again and again while the button is held beyond the edge of what is seen
  readonly clicks: number;                 // 2 for a double click, also while it is dragged on from there
  readonly down: MouseEvent;               // where the button was pressed
  readonly before: S | undefined;          // what was selected before that
}

// All but `field` and `type` may be left to nobody.
export interface Commands<D, S> {
  readonly field: (document: D, selection: S) => Field | undefined; // `fieldOf`. Undefined: no text is being written in
  readonly type: (document: D, selection: S, typing: Typing) => Edit<S> | undefined;
  readonly typed?: Command<D, S>;          // what follows by itself from a letter or Enter, as a step of its own: corrections, lists
  readonly input?: (document: D, selection: S, input: Input) => Edit<S> | undefined;
  readonly key?: (document: D, selection: S, event: KeyPress) => Edit<S> | undefined; // asked before `press`, for what a key means only here
  readonly press?: (document: D, selection: S, press: Press) => Edit<S> | undefined;
  readonly point?: (document: D, selection: S | undefined, pointer: Pointer<S>) => Edit<S> | undefined;
  readonly copy?: (document: D, selection: S) => Clipboard | undefined;
  readonly paste?: (clipboard: Clipboard, files: readonly File[]) => Promise<Command<D, S> | undefined>;
}

export interface EditorInputOptions<D, S> {
  readonly editor: Editing<D, S>;          // an `Editor`, or what is enough for somebody alone
  // The document is another, or what is selected, by whomever. Not told of what the browser does by itself.
  readonly changed?: () => void;
  readonly label?: string;                 // what the text is called for those who do not see it: 'Document'
  // What every edit goes through before it is done: `tracked` in Word, `settled` on slides.
  readonly through?: (document: D, selection: S, edit: Edit<S>) => Edit<S>;
}

export class EditorInput<D, S> {
  readonly #options: EditorInputOptions<D, S>;
  readonly #commands: Commands<D, S>;
  #field: TextField | undefined;
  #isOwn = false;                          // the last change came from here, so the caret is to be seen
  #held = 0;                               // counts the keys that went down

  constructor(options: EditorInputOptions<D, S>, commands: Commands<D, S>) {
    this.#options = options;
    this.#commands = commands;
  }

  // Does what a command says, for buttons and menus as well. `join`: one step for undo with the one before if that has the
  // same. False if there was nothing to do.
  run(command: Command<D, S>, join?: string): boolean {
    const { editor, through } = this.#options, { document, selection } = editor;
    if (selection === undefined) return false;
    let edit = command(document, selection);
    if (!edit || (!edit.ops.length && edit.selection === selection)) return false;
    if (through && edit.ops.length) edit = through(document, selection, edit);
    this.#isOwn = true;
    if (edit.ops.length) editor.apply(edit.ops, { selection: edit.selection, ...(join !== undefined && { join }) }); // which tells everybody
    if (editor.document === document) {
      editor.selection = edit.selection;
      this.#tell();
    }
    return true;
  }

  undo(): void { this.#isOwn = this.#options.editor.canUndo; this.#options.editor.undo(); }
  redo(): void { this.#isOwn = this.#options.editor.canRedo; this.#options.editor.redo(); }
  focus(): void { this.#field?.focus(); }
  // What has the focus while one works here, for `AccessLayer.follow`. Undefined while nobody listens.
  get field(): HTMLElement | undefined { return this.#field?.element; }

  // Selects something, a found word for instance, and shows it.
  select(selection: S): void {
    const { editor } = this.#options;
    this.#isOwn = true;
    editor.selection = selection;
    this.#tell();
  }

  // The application first, for the field has to know where the lines end that it lays out.
  #tell(): void {
    this.#options.changed?.();
    this.#field?.refresh();
  }

  // Where the caret is, in pixels from the corner of the element: windows of input methods open there, and if it was moved by
  // the one who is writing the element is scrolled so far that it is seen, with some room around it. To be called when
  // `changed` has been.
  place(x: number, y: number, height: number, { top = 20, right = 20, bottom = 20, left = 20 }: Partial<Record<'top' | 'right' | 'bottom' | 'left', number>> = {}): void {
    this.#field?.place(x, y, height);
    if (this.#field) this.#field.element.style.scrollMargin = `${top}px ${right}px ${bottom}px ${left}px`;
    if (this.#isOwn) this.#field?.element.scrollIntoView({ block: 'nearest', inline: 'nearest' });
    this.#isOwn = false;
  }

  // What to call for it to end is what comes back.
  readonly listen = (element: HTMLElement): (() => void) => {
    const { editor, label } = this.#options, commands = this.#commands, ending = new AbortController(), { signal } = ending;
    const field = this.#field = new TextField({
      ...(label && { label }),
      read: () => (editor.selection === undefined ? undefined : commands.field(editor.document, editor.selection)),
      type: (typing, composing) => {
        this.run((document, selection) => commands.type(document, selection, typing), 'typing');
        if (!composing && typing.text.length === 1 && commands.typed) this.run(commands.typed);
      },
      input: (input) => {
        this.#do(input);
        if (input.does === 'enter' && commands.typed) this.run(commands.typed);
      },
    }, element.ownerDocument);
    element.append(field.element);

    field.element.addEventListener('keydown', (event) => {
      if (event.isComposing) return;
      if (!event.repeat) this.#held++;
      const press = pressOf(event);
      if (this.#ask((document, selection) => commands.key?.(document, selection, event)) || (press && this.#press(press))) event.preventDefault();
    }, { signal });
    element.addEventListener('mousedown', (event) => { this.#point(event, element, signal); }, { signal });
    listenToClipboard(field.element, {
      copy: () => (editor.selection === undefined ? undefined : commands.copy?.(editor.document, editor.selection)),
      cut: () => { this.#do({ does: 'cut' }); },
      paste: (clipboard, files) => void commands.paste?.(clipboard, files).then((command) => command && this.run(command)),
    }, signal);
    const stop = editor.on(() => { this.#tell(); });
    return () => {
      ending.abort();
      stop();
      field.close();
      if (this.#field === field) this.#field = undefined;
    };
  };

  #do(input: Input): boolean {
    if (input.does === 'undo' || input.does === 'redo') this[input.does]();
    else return this.run((document, selection) => this.#commands.input?.(document, selection, input));
    return true;
  }

  // A key that does nothing here is still not the browser's, or it would leave the page with Tab at the end of a table. But
  // what no command knows is, so that there is a way out.
  #press(press: Press): boolean {
    if (press.does === 'undo' || press.does === 'redo') {
      this[press.does]();
      return true;
    }
    return this.#ask((document, selection) => (press.does === 'toggle' ? this.#commands.input?.(document, selection, press) : this.#commands.press?.(document, selection, press)));
  }

  // What a key does again and again while it is held down is one step for undo.
  #ask(command: Command<D, S>): boolean {
    let isKnown = false;
    this.run((document, selection) => {
      const edit = command(document, selection);
      isKnown = edit !== undefined;
      return edit;
    }, `key ${this.#held}`);
    return isKnown;
  }

  #point(down: MouseEvent, element: HTMLElement, signal: AbortSignal): void {
    const { point } = this.#commands, { editor } = this.#options;
    if (!point || down.button !== 0) return;
    down.preventDefault();                 // or the browser takes the focus away, and selects something itself
    const before = editor.selection, clicks = Math.max(1, down.detail);
    const tell = (event: MouseEvent, phase: Pointer<S>['phase']): void => {
      const edit = point(editor.document, editor.selection, { event, phase, clicks, down, before });
      if (!edit) return;
      if (edit.ops.length) this.run(() => edit);
      else this.select(edit.selection);
    };
    tell(down, 'down');
    this.focus();
    const released = new AbortController(), over = AbortSignal.any([signal, released.signal]), options = { signal: over }, page = element.ownerDocument;
    let last = down, timer: ReturnType<typeof setTimeout> | undefined;
    const drag = (event: MouseEvent): void => {
      last = event;
      clearTimeout(timer);
      tell(event, 'drag');
      // What it selected there has scrolled the element, so that something else is under the pointer now.
      if (!over.aborted && isBeyond(element, event)) timer = setTimeout(drag, 50, event);
    };
    over.addEventListener('abort', () => { clearTimeout(timer); });
    page.addEventListener('mousemove', (event) => {
      if (event.buttons & 1) return drag(event);
      released.abort();                    // it was let go of where nobody told us
      tell(last, 'up');
    }, options);
    page.addEventListener('mouseup', (event) => {
      if (event.button !== 0) return;
      released.abort();
      tell(event, 'up');
    }, options);
  }
}

// Whether a point is outside of what is seen of an element, which others around it may scroll.
function isBeyond(element: HTMLElement, { clientX: x, clientY: y }: MouseEvent): boolean {
  const { innerWidth, innerHeight } = element.ownerDocument.defaultView!;
  if (x <= 0 || y <= 0 || x >= innerWidth - 1 || y >= innerHeight - 1) return true; // where the window ends the pointer may not get any further
  for (let around: HTMLElement | null = element; around; around = around.parentElement) {
    if (getComputedStyle(around).overflow === 'visible') continue;
    const { left, right, top, bottom } = around.getBoundingClientRect();
    if (x < left || x > right || y < top || y > bottom) return true;
  }
  return false;
}
