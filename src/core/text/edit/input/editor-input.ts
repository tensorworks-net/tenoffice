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
import { equal } from '../../../equal.ts';
import type { LoadPicture } from '../../../html/pictures.ts';
import { listenToClipboard, writeClipboard, type Clipboard } from './clipboard.ts';
import { pressOf, type KeyPress, type Press } from './keys.ts';
import type { Input } from './kinds.ts';
import { Order } from './order.ts';
import { TextField } from './text-field.ts';
import type { Pair, Phase, Touch, TouchUser } from './touch.ts';
import { asMouse, listenToTouch } from './touching.ts';
import type { Field, Typing } from './typing.ts';

export type Command<D, S> = (document: D, selection: S) => Edit<S> | undefined; // undefined: it is not up to this

export interface Pointer<S> {
  readonly event: MouseEvent;
  readonly phase: Phase;                   // 'drag' again and again while the button is held beyond the edge of what is seen
  readonly clicks: number;                 // 2 for a double click, also while it is dragged on from there
  readonly down: MouseEvent;               // where the button was pressed
  readonly before: S | undefined;          // what was selected before that
  readonly touch?: Exclude<Touch, 'pen'>;  // it is a finger. A pen is as good as a mouse
}

// Two fingers, where each came down and where it is now. `pinchOf` says what that comes to.
export interface Pinching {
  readonly phase: Phase;
  readonly from: readonly [MouseEvent, MouseEvent];
  readonly to: readonly [MouseEvent, MouseEvent];
}

// All but `field` and `type` may be left to nobody.
export interface Commands<D, S> {
  readonly field: (document: D, selection: S) => Field | undefined; // `fieldOf`. Undefined: no text is being written in
  readonly type: (document: D, selection: S, typing: Typing) => Edit<S> | undefined;
  // What has to be loaded before somebody can write there. What is typed meanwhile waits for it.
  readonly ready?: (document: D, selection: S) => Promise<unknown> | undefined;
  readonly typed?: Command<D, S>;          // what follows by itself from a letter or Enter, as a step of its own: corrections, lists
  readonly input?: (document: D, selection: S, input: Input) => Edit<S> | undefined;
  readonly key?: (document: D, selection: S, event: KeyPress) => Edit<S> | undefined; // asked before `press`, for what a key means only here
  readonly press?: (document: D, selection: S, press: Press) => Edit<S> | undefined;
  readonly point?: (document: D, selection: S | undefined, pointer: Pointer<S>) => Edit<S> | undefined;
  // Where the mouse is while no button is held, for tools that go from click to click. True: what is shown is another now.
  readonly over?: (document: D, selection: S | undefined, at: MouseEvent) => boolean;
  // Whether a finger that goes down there takes something along as soon as it moves. Absent, or false: it scrolls.
  readonly grabs?: (document: D, selection: S | undefined, at: MouseEvent) => boolean;
  readonly pinch?: (document: D, selection: S | undefined, pinching: Pinching) => Edit<S> | undefined; // undefined for 'down': two fingers there are not for what is selected
  readonly cancel?: (document: D, selection: S | undefined) => Edit<S> | undefined; // of `point` or `pinch`: something else has come between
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
  // Whether nothing may be changed now. What is there can be selected and copied then; `through` is asked all the same, and lets nothing pass.
  readonly isReadOnly?: () => boolean;
  readonly menu?: (at: MouseEvent) => void; // a finger or a pen was held down there, and what is there is selected now
  // Fetches a picture that a page only has the address of, when that is pasted. Absent: such pictures are not fetched, and nobody hears of it.
  readonly picture?: LoadPicture;
  readonly scroll?: (dx: number, dy: number) => void; // moves what is seen by so many pixels, where no element scrolls but the application does that
  readonly pinched?: (pinching: Pinching) => void; // by two fingers that no command wants: the page is to be zoomed. Absent: the browser does that
}

export class EditorInput<D, S> {
  readonly #options: EditorInputOptions<D, S>;
  readonly #commands: Commands<D, S>;
  #field: TextField | undefined;
  #isOwn = false;                          // the last change came from here, so the caret is to be seen
  #held = 0;                               // counts the keys that went down
  readonly #order = new Order();
  #late: { readonly copied: Promise<Clipboard | undefined>; isWritten: boolean } | undefined; // the last that was copied, if it had to wait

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

  get #isReadOnly(): boolean { return this.#options.isReadOnly?.() ?? false; }
  undo(): void { this.#step('undo', this.#options.editor.canUndo); }
  redo(): void { this.#step('redo', this.#options.editor.canRedo); }
  #step(way: 'undo' | 'redo', isOwn: boolean): void {
    if (this.#isReadOnly) return;
    this.#isOwn = isOwn;
    this.#options.editor[way]();
  }
  focus(): void { this.#field?.focus(); }
  // For `changed`: it is the one who works here who has changed something, or selected it, and wants to see the caret.
  get isOwn(): boolean { return this.#isOwn; }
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
      read: () => {
        const field = editor.selection === undefined ? undefined : commands.field(editor.document, editor.selection);
        return this.#isReadOnly ? { text: '', from: 0, to: 0, ...field, quiet: true } : field; // no keyboard comes up on the screen
      },
      type: (typing, composing) => {
        this.#inOrder(() => {
          this.run((document, selection) => commands.type(document, selection, typing), 'typing');
          if (!composing && typing.text.length === 1 && commands.typed) this.run(commands.typed);
        });
      },
      input: (input) => {
        this.#inOrder(() => {
          this.#do(input);
          if (input.does === 'enter' && commands.typed) this.run(commands.typed);
        });
      },
    }, element.ownerDocument);
    element.append(field.element);

    field.element.addEventListener('keydown', (event) => {
      if (event.isComposing) return;
      if (!event.repeat) this.#held++;
      const press = pressOf(event), before = editor.selection;
      if (press && this.#isWaiting) {      // whether anybody knows the key is only seen when it is its turn
        event.preventDefault();
        this.#inOrder(() => this.#ask((document, selection) => commands.key?.(document, selection, event)) || this.#press(press) || (press.does === 'delete' && this.#do({ does: 'delete', unit: 'letter', direction: press.back ? -1 : 1 })));
      } else if (this.#ask((document, selection) => commands.key?.(document, selection, event)) || (press && this.#press(press))) {
        // (Escape, for who only reads and has selected nothing, is for what is around the document)
        if (press?.does !== 'escape' || !this.#isReadOnly || !equal(before, editor.selection)) event.preventDefault();
      }
    }, { signal });
    element.addEventListener('mousedown', (event) => { this.#point(event, element, signal); }, { signal });
    if (commands.over) {
      element.addEventListener('mousemove', (event) => { if (!event.buttons && commands.over!(editor.document, editor.selection, event)) this.#tell(); }, { signal });
    }
    if (commands.point) listenToTouch(element, this.#touched(element, signal), signal);
    listenToClipboard(field.element, {
      copy: () => {
        if (this.#isWaiting) return this.#copyInTurn();
        this.#late = undefined;
        return this.#copy();
      },
      cut: () => { this.#inOrder(() => this.#do({ does: 'cut' })); },
      paste: (clipboard, files) => {
        const { copied, isWritten } = this.#late ?? {}, isOwn = (own: Clipboard): boolean => !isWritten || own['text/plain'] === clipboard['text/plain'];
        const pasting = copied ? copied.then((own) => (own && isOwn(own) ? this.#paste(own, []) : this.#paste(clipboard, files))) : this.#paste(clipboard, files); // which has to look at the files at once
        this.#order.do(() => pasting?.then((command) => command && this.run(command)));
      },
    }, signal);
    keepInSight(field.element, signal);
    const stop = editor.on(() => { this.#tell(); });
    return () => {
      ending.abort();
      stop();
      field.close();
      if (this.#field === field) this.#field = undefined;
    };
  };

  // Before changing the selection or saving programmatically, wait for input such as
  // a paste whose contents had to be read asynchronously.
  settled(): Promise<void> { return this.#order.settled(); }

  #loading(): Promise<unknown> | undefined {
    const { document, selection } = this.#options.editor;
    return selection === undefined ? undefined : this.#commands.ready?.(document, selection);
  }
  get #isWaiting(): boolean { return this.#order.isWaiting || this.#loading() !== undefined; }
  #inOrder(work: () => void): void {
    this.#order.do(() => this.#loading());
    this.#order.do(() => { work(); });
  }

  #copy(): Clipboard | undefined {
    const { document, selection } = this.#options.editor;
    return selection === undefined ? undefined : this.#commands.copy?.(document, selection);
  }
  // Somebody types, selects it and copies it, all before the first letter could be done: what is copied is what is selected then. The
  // browser's own clipboard has it a little later, and WebKit's without what says that it is from here: so it is also remembered.
  #copyInTurn(): Promise<unknown> {
    const copied = new Promise<Clipboard | undefined>((done) => { this.#inOrder(() => { done(new Promise((now) => { now(this.#copy()); })); }); });
    const late = { copied, isWritten: false };
    this.#late = late;
    return copied.then((clipboard) => clipboard && writeClipboard(clipboard)).finally(() => { late.isWritten = true; });
  }
  #paste(clipboard: Clipboard, files: readonly File[]): Promise<Command<D, S> | undefined> | undefined {
    const { picture } = this.#options, { paste } = this.#commands, html = clipboard['text/html'];
    if (!picture || !html || !paste) return paste?.(clipboard, files);
    return import('../../../html/pictures.ts').then(async ({ withPictures }) => paste({ ...clipboard, 'text/html': await withPictures(html, picture) }, files));
  }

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

  #done(edit: Edit<S> | undefined): boolean {
    if (edit?.ops.length) this.run(() => edit);
    else if (edit) this.select(edit.selection);
    return edit !== undefined;
  }

  // What is to be told of a button or a finger that has gone down there. `tell` answers whether the document is another now.
  #taken(down: MouseEvent, element: HTMLElement, clicks: number, touch?: Pointer<S>['touch']): { readonly tell: (event: MouseEvent, phase: Phase) => boolean; readonly stop: () => void } {
    const { editor, scroll } = this.#options, before = editor.selection, scroller = scrollerOf(element);
    let timer: ReturnType<typeof setTimeout> | undefined, isOver = false;
    const tell = (event: MouseEvent, phase: Phase): boolean => {
      clearTimeout(timer);
      const { scrollLeft, scrollTop } = scroller, old = editor.document;
      this.#done(this.#commands.point!(old, editor.selection, { event, phase, clicks, down, before, ...(touch && { touch }) }));
      const [x, y] = phase === 'drag' && !isOver ? beyond(element, event) : [0, 0];
      // What is selected there scrolls the element, so that something else is under the pointer then. But in the margin of a page it is
      // the same line all the time.
      if (x || y) {
        timer = setTimeout(() => {
          if (scroll) scroll(x * STEP, y * STEP);
          else if (scroller.scrollLeft === scrollLeft && scroller.scrollTop === scrollTop) scroller.scrollBy(x * STEP, y * STEP);
          tell(event, phase);
        }, 50);
      }
      return editor.document !== old;
    };
    return { tell, stop: () => { isOver = true; clearTimeout(timer); } };
  }

  #point(down: MouseEvent, element: HTMLElement, signal: AbortSignal): void {
    if (!this.#commands.point || down.button !== 0) return;
    down.preventDefault();                 // or the browser takes the focus away, and selects something itself
    const { tell, stop } = this.#taken(down, element, Math.max(1, down.detail));
    tell(down, 'down');
    this.focus();
    const released = new AbortController(), over = AbortSignal.any([signal, released.signal]), options = { signal: over }, page = element.ownerDocument;
    let last = down;
    over.addEventListener('abort', stop);
    page.addEventListener('mousemove', (event) => {
      if (event.buttons & 1) {
        last = event;
        tell(event, 'drag');
        return;
      }
      released.abort();                    // it was let go of where nobody told us
      tell(last, 'up');
    }, options);
    page.addEventListener('mouseup', (event) => {
      if (event.button !== 0) return;
      released.abort();
      tell(event, 'up');
    }, options);
  }

  // Fingers and pens. The focus, and with it the keyboard on the screen, waits until something was done.
  #touched(element: HTMLElement, signal: AbortSignal): TouchUser {
    const { editor, menu, pinched } = this.#options, { grabs, pinch, cancel } = this.#commands, page = element.ownerDocument;
    let taken: { readonly tell: (event: MouseEvent, phase: Phase) => boolean; readonly stop: () => void } | undefined, hasChanged = false, isOurs = false;
    const leave = (): void => { taken?.stop(); taken = undefined; };
    signal.addEventListener('abort', leave);
    return {
      grabs: (at) => !this.#isReadOnly && (grabs?.(editor.document, editor.selection, asMouse(at, page)) ?? false),
      press: (at, phase, clicks, touch) => {
        const event = asMouse(at, page, clicks);
        if (phase === 'down') taken = this.#taken(event, element, clicks, touch === 'pen' ? undefined : touch);
        const { tell } = taken!;
        if (phase === 'up') leave();
        hasChanged = tell(event, phase);
        if (phase === 'up') this.focus();
      },
      held: (at) => { if (!hasChanged) menu?.(asMouse(at, page)); },
      cancel: () => {
        leave();
        this.#done(cancel?.(editor.document, editor.selection));
      },
      pinch: (phase, from, to) => {
        const mouse = ([a, b]: Pair): Pinching['from'] => [asMouse(a, page), asMouse(b, page)], pinching = { phase, from: mouse(from), to: mouse(to) };
        const isWanted = (phase === 'down' || isOurs) && this.#done(pinch?.(editor.document, editor.selection, pinching));
        if (phase === 'down') isOurs = isWanted;
        if (!isOurs) pinched?.(pinching);
        return isOurs || pinched !== undefined;
      },
    };
  }
}

const STEP = 40;

// The keyboard on a screen takes the room for itself from what is seen of the page, and if the caret was seen before it is to be seen still.
function keepInSight(field: HTMLElement, signal: AbortSignal): void {
  const page = field.ownerDocument, window = page.defaultView!, view = window.visualViewport;
  if (!view) return;
  const roomOf = (): number => view.height * view.scale; // which zooming with two fingers does not change
  let room = roomOf();
  view.addEventListener('resize', () => {
    const before = room, { top, bottom } = field.getBoundingClientRect();
    room = roomOf();
    if (room < before - 1 && page.activeElement === field && bottom > 0 && top < before) window.requestAnimationFrame(() => { field.scrollIntoView({ block: 'nearest', inline: 'nearest' }); }); // after the application has made room
  }, { signal });
}

// On which sides a point is outside of what is seen of an element, which others around it may scroll: -1 to the left or above, 1 to the
// right or below.
function beyond(element: HTMLElement, { clientX, clientY }: MouseEvent): readonly [x: number, y: number] {
  const { innerWidth, innerHeight } = element.ownerDocument.defaultView!;
  let left = 1, top = 1, right = innerWidth - 1, bottom = innerHeight - 1; // where the window ends the pointer may not get any further
  for (let around: HTMLElement | null = element; around; around = around.parentElement) {
    if (getComputedStyle(around).overflow === 'visible') continue;
    const box = around.getBoundingClientRect();
    [left, top, right, bottom] = [Math.max(left, box.left), Math.max(top, box.top), Math.min(right, box.right), Math.min(bottom, box.bottom)];
  }
  return [clientX < left ? -1 : clientX >= right ? 1 : 0, clientY < top ? -1 : clientY >= bottom ? 1 : 0];
}

function scrollerOf(element: HTMLElement): Element {
  for (let around: HTMLElement | null = element; around; around = around.parentElement) {
    if (/auto|scroll/.test(getComputedStyle(around).overflow) && (around.scrollHeight > around.clientHeight || around.scrollWidth > around.clientWidth)) return around;
  }
  return element.ownerDocument.scrollingElement ?? element;
}
