// One of the texts of a document while it is written: the main one, all notes, all headers… Each is a row of characters
// with what they look like, and in the file they follow each other.
import { Bytes } from './bytes.ts';

export interface Stretch {
  readonly end: number;                    // a character
  readonly data: Uint8Array;
}

const NO_DATA = new Uint8Array();
const BEGIN = 0x13, SEPARATE = 0x14, END = 0x15, NO_TYPE = 0xff;
// sprmCFFldVanish: not to be seen, since it belongs to a field that marks something (XE, TC). Word marks them so, and programs
// that go by it, such as LibreOffice, show the code of the others.
const OF_MARK = [0x02, 0x08, 0x81];
const LOCKED = 0x10, DIRTY = 0x04, NESTED = 0x40, HAS_RESULT = 0x80;

export class Story {
  readonly #texts: string[] = [];
  readonly characters: Stretch[] = [];     // one after the other, without gaps
  readonly paragraphs: Stretch[] = [];
  readonly fields: { readonly at: number; readonly data: Uint8Array }[] = [];
  readonly #open: { readonly flags: number; readonly isListed: boolean; readonly isPlain?: boolean; hasResult: boolean }[] = [];
  readonly #marks = new Map<Uint8Array, Uint8Array>(); // looks, and the same within a field that marks something
  length = 0;

  get text(): string { return this.#texts.join(''); }

  // `data`: the modifications of these characters. The same ones are the same object. `isApart`: it does not go on with what
  // is before it, though it looks the same.
  put(text: string, data: Uint8Array = NO_DATA, isApart = false): void {
    if (!text) return;
    if (this.#open.some(({ isListed, isPlain }) => !isListed && !isPlain)) data = this.#ofMark(data);
    this.#texts.push(text);
    this.length += text.length;
    if (!isApart && this.characters.at(-1)?.data === data) this.characters.pop();
    this.characters.push({ end: this.length, data });
  }

  #ofMark(data: Uint8Array): Uint8Array {
    let made = this.#marks.get(data);
    if (!made) this.#marks.set(data, made = Uint8Array.of(...data, ...OF_MARK));
    return made;
  }

  // What was put last ends a paragraph.
  endParagraph(data: Uint8Array): void {
    this.paragraphs.push({ end: this.length, data });
  }

  // ---- fields ----

  // Only its result is written, as text.
  beginPlainField(): void {
    this.#open.push({ flags: 0, isListed: false, hasResult: true, isPlain: true });
  }
  // `type`: undefined for a field that is not to be listed.
  beginField(type: number | undefined, data: Uint8Array, { locked, dirty }: { readonly locked?: boolean; readonly dirty?: boolean } = {}): void {
    this.#open.push({ flags: (locked ? LOCKED : 0) | (dirty ? DIRTY : 0) | (this.#open.some(({ isListed }) => isListed) ? NESTED : 0), isListed: type !== undefined, hasResult: false });
    this.#border(BEGIN, type, data);
  }
  separateField(data: Uint8Array): void {
    const field = this.#open.at(-1);
    if (!field || field.hasResult) return;
    field.hasResult = true;
    this.#border(SEPARATE, field.isListed ? NO_TYPE : undefined, data);
  }
  endField(data: Uint8Array): void {
    const field = this.#open.at(-1);
    if (field && !field.isPlain) this.#border(END, field.isListed ? field.flags | (field.hasResult ? HAS_RESULT : 0) : undefined, data);
    this.#open.pop();
  }
  get openFields(): number { return this.#open.length; }

  #border(character: number, more: number | undefined, data: Uint8Array): void {
    if (more !== undefined) this.fields.push({ at: this.length, data: new Bytes().u8(character, more).take() });
    this.put(String.fromCharCode(character), data);
  }
}
