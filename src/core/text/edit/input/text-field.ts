// The element that gets what is typed, for an application that draws its text itself: out of sight at the caret, with the text
// around that in it, so that every keyboard finds what it needs, and the windows of input methods open where they should.
import { inputOf, isTyping, type Input } from './kinds.ts';
import { isNothing, typingOf, type Field, type Typing } from './typing.ts';

export interface TextFieldOptions {
  readonly read: () => Field | undefined;  // `fieldOf` what is being edited now. Undefined: nothing is
  // `typeOver` does it. While something is being composed it comes again and again, and should be one step for undo.
  readonly type: (typing: Typing, composing: boolean) => void;
  readonly input: (input: Input, event: InputEvent) => void; // anything else that there is a command for
}

export class TextField {
  readonly element: HTMLElement;
  readonly #options: TextFieldOptions;
  readonly #ending = new AbortController();
  #field: Field = { text: '', from: 0, to: 0 };
  #composing = false;

  constructor(options: TextFieldOptions, page: Document = document) {
    this.#options = options;
    const element = (this.element = page.createElement('div')), { signal } = this.#ending;
    element.contentEditable = 'true';
    element.setAttribute('role', 'textbox');
    element.setAttribute('aria-multiline', 'true');
    // As wide as nothing: what is before the caret is scrolled out of it, so that the caret is where the element is.
    Object.assign(element.style, { position: 'absolute', width: '1px', height: '1em', overflow: 'hidden', whiteSpace: 'pre', opacity: '0', outline: 'none', caretColor: 'transparent', pointerEvents: 'none' });
    element.addEventListener('beforeinput', this.#before, { signal });
    element.addEventListener('input', this.#typed, { signal });
    element.addEventListener('compositionstart', () => { this.#composing = true; }, { signal });
    element.addEventListener('compositionend', () => { this.#composing = false; this.#typed(); this.refresh(); }, { signal });
    element.addEventListener('focus', () => { this.refresh(); }, { signal });
    page.addEventListener('selectionchange', this.#moved, { signal });
  }

  get composing(): boolean {
    return this.#composing;
  }

  focus(): void {
    this.element.focus({ preventScroll: true });
    this.refresh();
  }

  // Where the caret is on the page, in the pixels of what the element is in.
  place(x: number, y: number, height: number): void {
    Object.assign(this.element.style, { left: `${x}px`, top: `${y}px`, height: `${height}px`, fontSize: `${height * 0.8}px`, lineHeight: `${height}px` });
  }

  // To be called when the text or the selection has changed. What is being composed must not be touched until that is done.
  refresh(): void {
    if (this.#composing) return;
    this.#field = this.#options.read() ?? { text: '', from: 0, to: 0 };
    const now = this.#read(), { text, from, to } = this.#field;
    if (now.text !== text || this.element.childNodes.length !== 1) this.element.replaceChildren(text);
    else if (now.from === from && now.to === to) return;
    const node = this.element.firstChild, selection = this.element.ownerDocument.getSelection();
    if (node && this.element.ownerDocument.activeElement === this.element) selection?.setBaseAndExtent(node, from, node, to);
  }

  close(): void {
    this.#ending.abort();
    this.element.remove();
  }

  readonly #before = (event: InputEvent): void => {
    if (isTyping(event.inputType)) return;
    const input = inputOf(event);
    // While something is being composed nobody can keep the browser from it, so it shows in the field.
    if (event.isComposing || !event.cancelable) return;
    event.preventDefault();
    if (input) this.#options.input(input, event);
  };

  readonly #typed = (): void => {
    const now = this.#read(), typing = typingOf(this.#field, now);
    this.#field = now;
    if (!isNothing(typing)) this.#options.type(typing, this.#composing);
    this.refresh();
  };

  // Some keyboards have keys to move the caret, and then it moves here first.
  readonly #moved = (): void => {
    const page = this.element.ownerDocument;
    if (this.#composing || page.activeElement !== this.element) return;
    const now = this.#read();
    if (now.text === this.#field.text && (now.from !== this.#field.from || now.to !== this.#field.to)) this.#typed();
  };

  #read(): Field {
    const { element } = this, selection = element.ownerDocument.getSelection(), text = element.textContent ?? '';
    if (!selection?.rangeCount) return { text, from: text.length, to: text.length };
    const range = selection.getRangeAt(0), at = (node: Node, offset: number): number => {
      if (!element.contains(node)) return text.length;
      const before = element.ownerDocument.createRange();
      before.setStart(element, 0);
      before.setEnd(node, offset);
      return before.toString().length;
    };
    return { text, from: at(range.startContainer, range.startOffset), to: at(range.endContainer, range.endOffset) };
  }
}
