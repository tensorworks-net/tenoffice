// The element that gets what is typed, for an application that draws its text itself: out of sight at the caret, with the text
// around that in it, so that every keyboard finds what it needs, and the windows of input methods open where they should.
import { inputOf, isTyping, type Input } from './kinds.ts';
import { isNothing, typingOf, type Field, type Typing } from './typing.ts';

export interface TextFieldOptions {
  readonly read: () => Field | undefined;  // `fieldOf` what is being edited now. Undefined: nothing is
  // `typeOver` does it. While something is being composed it comes again and again, and should be one step for undo.
  readonly type: (typing: Typing, composing: boolean) => void;
  readonly input: (input: Input, event: InputEvent) => void; // anything else that there is a command for
  readonly label?: string;                 // what it is called for those who do not see what they write in: 'Document'
}

const NOTHING: Field = { text: '', from: 0, to: 0 }, NO_LINES: readonly number[] = [];

// No <span>: one with a tab in it Chromium takes for its own, which it types beside and not into.
function lineOf(text: string, page: Document): HTMLElement {
  const line = page.createElement('div');
  line.append(text);
  return line;
}

export class TextField {
  readonly element: HTMLElement;
  readonly #options: TextFieldOptions;
  readonly #ending = new AbortController();
  #field = NOTHING;
  #composing = false;

  constructor(options: TextFieldOptions, page: Document = document) {
    this.#options = options;
    const element = (this.element = page.createElement('div')), { signal } = this.#ending;
    element.contentEditable = 'true';
    element.setAttribute('role', 'textbox');
    element.setAttribute('aria-multiline', 'true');
    if (options.label) element.setAttribute('aria-label', options.label);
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
    const { element } = this, { ownerDocument: page, inputMode } = element;
    this.refresh();
    // The keyboard on a screen only comes and goes with the focus.
    if (inputMode !== element.inputMode && page.activeElement === element && page.defaultView!.navigator.maxTouchPoints > 0) element.blur();
    element.focus({ preventScroll: true });
    this.refresh();
  }

  // Where the caret is on the page, in the pixels of what the element is in.
  place(x: number, y: number, height: number): void {
    Object.assign(this.element.style, { left: `${x}px`, top: `${y}px`, height: `${height}px`, fontSize: `${height * 0.8}px`, lineHeight: `${height}px` });
  }

  // To be called when the text or the selection has changed. What is being composed must not be touched until that is done.
  refresh(): void {
    if (this.#composing) return;
    this.#field = this.#options.read() ?? NOTHING;
    const { element } = this, { text, from, to, lines = NO_LINES, quiet } = this.#field, mode = quiet ? 'none' : 'text';
    if (element.inputMode !== mode) element.inputMode = mode;
    const now = this.#read(), page = element.ownerDocument;
    const starts = [0, ...lines], said = starts.map((start, i) => text.slice(start, starts[i + 1]));
    // What is as it should be is left alone, for keyboards and those who read aloud notice every other node.
    const isSame = element.childNodes.length === said.length && said.every((line, i) => {
      const node = element.childNodes[i]!;
      return node.textContent === line && node.nodeType === (lines.length ? Node.ELEMENT_NODE : Node.TEXT_NODE);
    });
    if (!isSame) element.replaceChildren(...(lines.length ? said.map((line) => lineOf(line, page)) : [text]));
    if (page.activeElement !== element || !element.firstChild) return;
    // Between two lines it is at the start of the second.
    const at = (offset: number): [Node, number] => {
      const i = starts.findLastIndex((start) => start <= offset), node = element.childNodes[i]!;
      return [node.firstChild ?? node, offset - starts[i]!];
    };
    // The focus alone does not bring the selection here, and without it nothing that is typed arrives.
    const selection = page.getSelection(), isHere = [selection?.anchorNode, selection?.focusNode].every((node) => node && element.contains(node));
    if (!isSame || !isHere || now.from !== from || now.to !== to) selection?.setBaseAndExtent(...at(from), ...at(to));
    this.#reveal(...at(to));
  }

  // Browsers scroll to what is typed on a keyboard, but not to all else that moves the caret, and then the windows of input methods
  // open elsewhere.
  #reveal(node: Node, offset: number): void {
    const { element } = this, range = element.ownerDocument.createRange();
    range.setStart(node, offset);
    const own = element.getBoundingClientRect(), { left, top } = range.getClientRects()[0] ?? (node.parentElement ?? element).getBoundingClientRect(), scale = own.height / element.offsetHeight || 1;
    element.scrollLeft += (left - own.left) / scale;
    element.scrollTop += (top - own.top) / scale;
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
