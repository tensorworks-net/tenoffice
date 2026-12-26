// Texts of Pages, Numbers and Keynote. A text is one string for all of its paragraphs, and beside it are lists that say from which letter
// on something holds: a style, a list, a link. Here it is taken apart into paragraphs and pieces that look the same.
import type { Bullet } from '../text/properties.ts';
import type { IwaPackage } from './archive.ts';
import type { Message } from './message.ts';
import { colorOf, fontOf, type Look, type Styles } from './style.ts';

export const STORAGE = 2001;
const LINK = 2032, DATE = 2034, NUMBER = 2043, COMMENT = 2014;
export const FOOTNOTE = 2008;
export const ATTACHED = 2003;              // a drawing in the line of the text, whose place is the letter U+FFFC

// The lists beside the text, by the fields that they are in.
const LISTS = { paragraphStyle: 5, level: 6, listStyle: 7, characterStyle: 8, attachment: 9, smart: 11, columns: 12, listStart: 14, section: 17, comment: 23 } as const;

export interface StoryPiece {
  readonly text: string;
  readonly style?: number;                 // the numbers of objects
  readonly attachment?: number;
  readonly smart?: number;                 // a link, a date, a field
  readonly comment?: number;
}
export interface StoryParagraph {
  readonly style?: number;
  readonly list?: number;
  readonly level: number;
  readonly start?: number;                 // that the numbers of a list begin with here
  readonly columns?: number;               // how the text stands in columns, where this begins
  readonly section?: number;               // that begins here
  readonly pieces: readonly StoryPiece[];
  readonly end: string;                    // what it ends with: '\n', '\f' if a page ends there, SECTION_END, or '' at the end of the text
}
export const SECTION_END = '\u0004';

// Something that holds from a letter on. To be asked in the order of the text.
class Run {
  readonly #starts: readonly number[];
  readonly #entries: readonly Message[];
  #at = -1;
  constructor(storage: Message, field: number) {
    const entries = (storage.message(field)?.messages(1) ?? []).map((entry) => ({ entry, start: entry.number(1) ?? 0 })).sort((a, b) => a.start - b.start);
    [this.#starts, this.#entries] = [entries.map(({ start }) => start), entries.map(({ entry }) => entry)];
  }
  at(index: number): Message | undefined {
    while (this.#at + 1 < this.#starts.length && this.#starts[this.#at + 1]! <= index) this.#at++;
    return this.#entries[this.#at];
  }
  get next(): number { return this.#starts[this.#at + 1] ?? Infinity; } // where the next one begins, after `at`
  begins(index: number): boolean { return this.#starts[this.#at] === index; }
}

const ENDS = /[\n\f\u0004]/g;

export function* paragraphsOf(storage: Message): Generator<StoryParagraph> {
  const text = storage.texts(3).join(''), run = (name: keyof typeof LISTS): Run => new Run(storage, LISTS[name]);
  const [styles, levels, lists, characters, attachments, smarts, columns, starts, sections, comments] =
    [run('paragraphStyle'), run('level'), run('listStyle'), run('characterStyle'), run('attachment'), run('smart'), run('columns'), run('listStart'), run('section'), run('comment')];
  let style: number | undefined;
  for (let from = 0; from <= text.length;) {
    ENDS.lastIndex = from;
    const line = ENDS.exec(text)?.index ?? -1, end = line < 0 ? text.length : line, pieces: StoryPiece[] = [];
    // Where no style is named, it is that of the paragraph before.
    style = styles.at(from)?.reference(2) ?? style;
    const [list, level, start, look, section] = [lists.at(from)?.reference(2), levels.at(from)?.number(2) ?? 0, starts.at(from), columns.at(from)?.reference(2), sections.at(from)?.reference(2)];
    const number = starts.begins(from) ? start?.number(2) : undefined, isColumns = columns.begins(from), isSection = sections.begins(from);
    for (let at = from; at < end;) {
      const [character, attachment, smart, comment] = [characters.at(at)?.reference(2), attachments.at(at), smarts.at(at)?.reference(2), comments.at(at)?.reference(2)];
      const isAttached = text[at] === '\ufffc' && attachments.begins(at), next = isAttached ? at + 1 : Math.min(end, characters.next, attachments.next, smarts.next, comments.next);
      const attached = isAttached ? attachment?.reference(2) : undefined;
      pieces.push({ text: text.slice(at, next), ...(character !== undefined && { style: character }), ...(attached !== undefined && { attachment: attached }), ...(smart !== undefined && { smart }), ...(comment !== undefined && { comment }) });
      at = next;
    }
    yield {
      ...(style !== undefined && { style }), ...(list !== undefined && { list }), level: Math.min(level, 8), ...(number && { start: number }),
      ...(isColumns && look !== undefined && { columns: look }), ...(isSection && section !== undefined && { section }), pieces, end: text.charAt(end),
    };
    if (line < 0) return;
    from = end + 1;
  }
}

export const plainStory = (storage: Message): string => storage.texts(3).join('').replaceAll('\u2028', '\n').replace(/[\0-\x08\x0b\x0c\x0e-\x1f\ufffc]/g, '');

// ---- what is in a line and is no letter ----

export type Smart = { readonly type: 'link'; readonly url: string } | { readonly type: 'date'; readonly seconds?: number; readonly pattern: string } | { readonly type: 'comment'; readonly comment: number };
export function smartOf(file: IwaPackage, id: number | undefined): Smart | undefined {
  const object = id === undefined ? undefined : file.objects.get(id), message = object?.message;
  if (object?.type === LINK) { const url = message!.text(2); return url ? { type: 'link', url } : undefined; }
  if (object?.type === DATE) return { type: 'date', seconds: message!.message(4)?.float(1), pattern: message!.text(2) ?? '' } as Smart;
  if (object?.type === COMMENT) { const comment = message!.reference(2); return comment === undefined ? undefined : { type: 'comment', comment }; }
  return undefined;
}

const NUMBERS = ['page', 'pages'] as const;
// The number of the page, or how many there are.
export function numberOf(file: IwaPackage, id: number | undefined): typeof NUMBERS[number] | undefined {
  const object = id === undefined ? undefined : file.objects.get(id);
  return object?.type === NUMBER ? NUMBERS[object.message.number(2) ?? 0] ?? 'page' : undefined;
}

// ---- lists ----

const LABELS = { none: 0, image: 1, text: 2, number: 3 } as const;
// The names that DrawingML has for them, in the order that they have in Apple's programs.
const SCHEMES = [
  'arabicPeriod', 'arabicParenBoth', 'arabicParenR', 'romanUcPeriod', 'romanUcParenBoth', 'romanUcParenR', 'romanLcPeriod', 'romanLcParenBoth', 'romanLcParenR',
  'alphaUcPeriod', 'alphaUcParenBoth', 'alphaUcParenR', 'alphaLcPeriod', 'alphaLcParenBoth', 'alphaLcParenR',
] as const;
const OTHER_SCHEMES: ReadonlyMap<number, string> = new Map([[30, 'ea1ChsPeriod'], [39, 'ea1ChtPeriod'], [48, 'circleNumDbPlain']]);

export interface Label {
  readonly bullet: Bullet;
  readonly at: number;                     // points from where the paragraph begins to the label
  readonly width: number;                  // and from there to the text, as a part of its size
  readonly isTiered: boolean;              // '1.2.3'
  readonly media?: number;                 // a picture, by the number that the file has for it
}

// The label of a level. A style says for all nine levels in a row what each is.
export function labelOf(look: Look, level: number): Label | undefined {
  const numbers = look.with(11)?.numbers(11), type = numbers?.[level] ?? LABELS.none, geometry = look.with(14)?.messages(14)[level], size = geometry?.float(1) ?? 1;
  const at = floatAt(look, 13, level) ?? 0, width = floatAt(look, 12, level) ?? 0;
  if (type === LABELS.none) return at || width ? { bullet: { type: 'none' }, at, width, isTiered: false } : undefined;
  const color = colorOf(look.with(21)?.messages(21)[level] ?? look.message(21)), font = look.with(23)?.texts(23)[level];
  const shown: Bullet = { ...(size !== 1 && size > 0 && { size: { relative: size } }), ...(color && { color }), ...(font && { font: fontOf(font).font?.latin ?? font }) };
  if (type === LABELS.number) {
    const kind = look.with(15)?.numbers(15)[level] ?? 0;
    return { bullet: { ...shown, type: 'number', scheme: SCHEMES[kind] ?? OTHER_SCHEMES.get(kind) ?? 'arabicPeriod' }, at, width, isTiered: (look.with(25)?.numbers(25)[level] ?? 0) !== 0 };
  }
  const text = look.with(16)?.texts(16)[level] || '\u2022', media = type === LABELS.image ? look.with(17)?.messages(17)[level]?.reference(3) : undefined;
  return { bullet: { ...shown, type: 'character', text }, at, width, isTiered: false, ...(media !== undefined && { media }) };
}

// The fraction at a place among several of the same field.
function floatAt(look: Look, field: number, index: number): number | undefined {
  let at = 0;
  for (const { field: number, kind, data } of look.with(field)?.raw() ?? []) if (number === field && kind === 5 && at++ === index) return new DataView(data.buffer, data.byteOffset, 4).getFloat32(0, true);
  return undefined;
}

// ---- all that a piece looks like ----

// Styles of characters say only what is different from the paragraph.
export const piecesLook = (styles: Styles, piece: StoryPiece): Look => styles.look(piece.style, 11);
