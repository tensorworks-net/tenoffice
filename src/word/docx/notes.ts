// Footnotes and endnotes (§17.11), and comments (§17.13.4) with what Word has added to them since: who answers whom, what
// is settled, when it was in Greenwich.
import { entryOf } from '../../core/entries.ts';
import { child, elements, xml, type XmlElement, type XmlNode } from '../../core/package/xml.ts';
import { embedded, paragraph, type RichText } from '../../core/text/text.ts';
import type { Comment, Note, NoteSeparator, NoteSeparators, Separator, WordDocument } from '../model.ts';
import { isOn } from './codec.ts';
import { numbersFor, type ReadContext } from './context.ts';
import { TextReader, type Shared } from './read-text.ts';
import { isDate } from './values.ts';
import type { TextWriter } from './write-text.ts';

type Type = Note['type'];

// ---- notes ----

const SEPARATORS: Readonly<Record<string, keyof NoteSeparator>> = { separator: 'first', continuationSeparator: 'continued', continuationNotice: 'notice' };

// Word matches signed decimal IDs by value. An absent or malformed ID refers to zero.
function noteKey(id: string): string {
  if (!/^[+-]?\d+$/.test(id)) return '0';
  const digits = id.replace(/^[+-]?0*/, '');
  return digits ? (id.startsWith('-') ? '-' + digits : digits) : '0';
}

export class NoteReader {
  readonly separators: NoteSeparator = {};
  readonly #reader: TextReader | undefined;
  readonly #notes = new Map<string, XmlElement[]>();

  constructor(root: XmlElement | undefined, type: Type, context: ReadContext, shared: Shared) {
    if (!root) return;
    this.#reader = new TextReader(root, context, { ...shared, note: () => undefined }, `${type} `);
    const separators: { -readonly [K in keyof NoteSeparator]: NoteSeparator[K] } = this.separators;
    for (const element of elements(root, `w:${type}`)) {
      const { 'w:id': id = '', 'w:type': kind = 'normal' } = element.attributes, separator = entryOf(SEPARATORS, kind);
      if (separator) separators[separator] = this.#reader.text(element);
      const key = noteKey(id), list = this.#notes.get(key);
      if (list) list.push(element);
      else this.#notes.set(key, [element]);
    }
    // Even a separator can have a reference. Each definition is used just once, in XML order.
    for (const list of this.#notes.values()) list.reverse();
  }

  note(id: string): RichText {
    const element = this.#notes.get(noteKey(id))?.pop();
    if (element) return this.#reader!.text(element);
    // Word 2021's Open and Repair fills an unmatched reference with two empty paragraphs.
    // Dropping it renumbers every later note. A different unused ID may belong to another note.
    return { blocks: [paragraph(), paragraph()] };
  }
}

const line = (embed: Separator) => paragraph([embedded(embed)], { spaceAfter: 0, lineSpacing: { multiple: 1 } });

// The part with the notes, which are numbered from 1; before them are the separators.
export function writeNotes(type: Type, notes: readonly Note[], separators: NoteSeparators[Type], writer: (texts: readonly RichText[]) => TextWriter): { readonly root: XmlElement; readonly separators: readonly number[] } {
  const lines = Object.entries(SEPARATORS).flatMap(([kind, key]) => {
    const text = separators?.[key] ?? (key === 'first' ? { blocks: [line({ type: 'separator' })] } : key === 'continued' ? { blocks: [line({ type: 'separator', continued: true })] } : undefined);
    return text ? [{ kind, text }] : [];
  });
  const text = writer([...lines.map((line) => line.text), ...notes.map(({ content }) => content)]);
  const ids = lines.map((_, index) => index - 1);
  return {
    root: xml(`w:${type}s`, null,
      lines.map((line, index) => xml(`w:${type}`, { 'w:type': line.kind, 'w:id': ids[index] }, text.text(line.text))),
      notes.map(({ content }, index) => xml(`w:${type}`, { 'w:id': noteId(index, lines.length) }, text.text(content)))),
    separators: ids,
  };
}
// The first number after the separators, of which there are two or three from -1 on.
const noteId = (index: number, separators: number): number => index + separators - 1;
export const firstNote = (separators: NoteSeparators[Type]): number => (separators?.notice ? 2 : 1);

// ---- comments ----

interface CommentParts { readonly comments: XmlElement | undefined; readonly extended: XmlElement | undefined; readonly ids: XmlElement | undefined; readonly extensible: XmlElement | undefined }

export function readComments({ comments, extended, ids, extensible }: CommentParts, context: ReadContext, shared: Shared): Record<string, Comment> {
  if (!comments) return {};
  const reader = new TextReader(comments, context, { ...shared, note: () => undefined }, 'comment ');
  // The later parts know a comment by its last paragraph.
  const byParagraph = new Map<string, string>();
  for (const comment of elements(comments, 'w:comment')) {
    const last = lastParagraph(comment.children.filter((node): node is XmlElement => typeof node === 'object' && 'name' in node))?.attributes['w14:paraId'];
    if (last !== undefined) byParagraph.set(last.toUpperCase(), comment.attributes['w:id'] ?? '');
  }
  const of = (paragraphId: string | undefined): string | undefined => (paragraphId === undefined ? undefined : byParagraph.get(paragraphId.toUpperCase()));
  const more = new Map<string, { parent?: string; resolved?: true; durableId?: string }>();
  const add = (id: string | undefined, facts: NonNullable<ReturnType<typeof more.get>>): void => { if (id !== undefined) more.set(id, { ...more.get(id), ...facts }); };
  for (const { attributes } of elements(extended, 'w15:commentEx')) {
    const id = of(attributes['w15:paraId']), parent = of(attributes['w15:paraIdParent']), done = attributes['w15:done'];
    add(id, { ...(parent !== undefined && parent !== id && { parent }), ...(done !== undefined && isOn(done) && { resolved: true }) });
  }
  for (const { attributes } of elements(ids, 'w16cid:commentId')) {
    const durableId = attributes['w16cid:durableId'];
    if (durableId) add(of(attributes['w16cid:paraId']), { durableId });
  }
  const times = new Map([...elements(extensible, 'w16cex:commentExtensible')].map(({ attributes }) => [attributes['w16cex:durableId'], attributes['w16cex:dateUtc']]));

  return Object.fromEntries([...elements(comments, 'w:comment')].map((element) => {
    const { 'w:id': id = '', 'w:author': author = '', 'w:initials': initials, 'w:date': date } = element.attributes, facts = more.get(id);
    const utc = facts?.durableId && times.get(facts.durableId);
    return [id, { author, ...(initials && { initials }), ...(isDate(date) && { date }), ...(isDate(utc) && { utc }), content: reader.text(element), ...facts } satisfies Comment];
  }));
}

function lastParagraph(nodes: readonly XmlElement[]): XmlElement | undefined {
  for (const element of nodes.toReversed()) {
    if (element.name === 'w:p') return element;
    const inside = lastParagraph([...elements(element)]);
    if (inside) return inside;
  }
  return undefined;
}

export const commentNumbers = ({ comments }: WordDocument): ReadonlyMap<string, number> => new Map(Object.entries(numbersFor(Object.keys(comments), 0)));

const MARK_STYLE = 'annotation reference';

// Those that have a place in the text, or answer one that has. The text of others is gone, and Word knows none without.
export const commentsAt = (comments: WordDocument['comments'], placed: ReadonlySet<string>): readonly (readonly [string, Comment])[] =>
  Object.entries(comments).filter(([id, { parent }]) => placed.has(id) || (parent !== undefined && placed.has(parent)));

export function writeComments(all: ReturnType<typeof commentsAt>, styles: WordDocument['styles'], numbers: ReadonlyMap<string, number>, writer: TextWriter): Readonly<Record<'comments' | 'commentsExtended' | 'commentsIds' | 'commentsExtensible', XmlElement>> | undefined {
  if (!all.length) return undefined;
  const style = Object.keys(styles).find((id) => entryOf(styles, id)!.name === MARK_STYLE);
  const hex = (value: number): string => value.toString(16).toUpperCase().padStart(8, '0');
  const paragraphs = new Map(all.map(([id], index) => [id, hex(0x10000000 + index * 0x1000 + 1)])); // any number below 80000000 will do
  const durable = new Map(all.flatMap(([id, { durableId, utc }], index) => (durableId || utc ? [[id, durableId ?? hex(0x20000000 + index)] as const] : [])));
  const parentOf = ({ parent }: Comment): string | undefined => (parent === undefined ? undefined : paragraphs.get(parent));
  return {
    comments: xml('w:comments', null, all.map(([id, { author, initials, date, content }]) => {
      // The elements are new, so they may still be changed: the last paragraph gets its id, the first the mark.
      const written = writer.text(content), first = written.find(({ name }) => name === 'w:p');
      const reference = xml('w:r', null, style !== undefined && xml('w:rPr', null, xml('w:rStyle', { 'w:val': style })), xml('w:annotationRef'));
      Object.assign(lastParagraph(written)!.attributes, { 'w14:paraId': paragraphs.get(id) });
      if (first) (first.children as XmlNode[]).splice(child(first, 'w:pPr') ? 1 : 0, 0, reference);
      return xml('w:comment', { 'w:id': numbers.get(id), 'w:author': author, 'w:date': isDate(date) ? date : undefined, 'w:initials': initials ?? '' }, written);
    })),
    commentsExtended: xml('w15:commentsEx', null, all.map(([id, comment]) => xml('w15:commentEx', { 'w15:paraId': paragraphs.get(id), 'w15:paraIdParent': parentOf(comment), 'w15:done': comment.resolved ? 1 : 0 }))),
    commentsIds: xml('w16cid:commentsIds', null, [...durable].map(([id, durableId]) => xml('w16cid:commentId', { 'w16cid:paraId': paragraphs.get(id), 'w16cid:durableId': durableId }))),
    commentsExtensible: xml('w16cex:commentsExtensible', null, all.flatMap(([id, { utc }]) => (utc ? [xml('w16cex:commentExtensible', { 'w16cex:durableId': durable.get(id), 'w16cex:dateUtc': utc })] : []))),
  };
}
