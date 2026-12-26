// Writes rich text as characters: the counterpart of read-text.ts. What stands in the text gets a character of its own, and
// is noted down with its position for the tables that the file has for such things.
import { entryOf } from '../../core/entries.ts';
import type { CharacterProps, Hyperlink, ParagraphProps } from '../../core/text/properties.ts';
import { isParagraph, type Block, type Embed, type Inline, type RichText } from '../../core/text/text.ts';
import type { Drawing } from '../../core/drawing/model.ts';
import { forOffice } from '../../core/drawing/object-charts.ts';
import { equal } from '../../core/equal.ts';
import { toLinear } from '../../core/math/linear/write.ts';
import { equationIn } from '../../core/math/omml.ts';
import {
  sectionOf, type BookmarkStart, type ClearingBreak, type ControlStart, type FieldStart, type InlineDrawing, type MathEmbed, type Note, type PermissionStart, type Ruby, type SectionProps,
  type Separator, type Table, type WordDocument,
} from '../model.ts';
import type { Place as Around } from '../resolve/index.ts';
import { Bytes } from './bytes.ts';
import { writeCharacter, type RawCharacter } from './character.ts';
import type { WriteContext } from './context.ts';
import type { Story as StoryName } from './fib.ts';
import { fieldType } from './field-types.ts';
import { linkCode } from '../rtf/fields-write.ts';
import { MOST_ENTRIES, wrapBinary, writeForm } from './forms.ts';
import { LONGEST_CHARACTER, LONGEST_PARAGRAPH } from './pages.ts';
import { firstProps, writeParagraph, type RawParagraph } from './paragraph.ts';
import { asWritten, sayInTable } from './in-tables.ts';
import { writeRuby } from './ruby.ts';
import { Story } from './story.ts';
import { withShortName } from './write-anchored.ts';
import { writeTable } from './write-table.ts';

export interface Place {
  readonly story: StoryName;
  readonly at: number;
}
export interface WrittenRange<T> {
  readonly what: T;
  readonly start: Place;
  end?: Place;
}
export interface WrittenNote {
  readonly at: number;                     // its mark, in the main text
  readonly isNumbered: boolean;
  readonly start: number;                  // its text
}

export interface DrawingsWriter {
  // Where in the Data stream a picture in the line is, or undefined if it can only be drawn at a place of its own.
  inline(drawing: InlineDrawing): number | undefined;
  // Where a picture is that keeps the room for another drawing in the line.
  room(drawing: InlineDrawing): number | undefined;
  // An embedded document is kept under a number.
  object(drawing: Drawing): { readonly number: number; readonly program: string } | undefined;
  // Only the main text and headers can have drawings that are not in a line.
  canFloat(drawing: InlineDrawing, story: StoryName): boolean;
  floating(drawing: InlineDrawing, place: Place): void;
  // The texts of the shapes in it.
  texts(drawing: Drawing): readonly RichText[];
}

const NONE: CharacterProps = {};
const SPECIAL: RawCharacter = { special: true };
const NO_WIDTH = '\u200b';
const SIDES = { left: 1, right: 2, all: 3 } as const;
// Characters that mean something else in the file, and those that it has for them.
const REPLACED: Readonly<Record<string, string>> = { '\u2011': '\x1e', '\u00ad': '\x1f', '\n': '\v', '\r': '\v' };
const TO_REPLACE = /[\u2011\u00ad\x00-\x08\n\r\x0f-\x1f]/g;
const SYMBOLS = /([\uf000-\uf0ff])/;
const DRAWINGS = 'Drawings in notes, comments and text boxes, but for their text,';
const HUGE = 0x6646, TABLE_PROPS = 0x646b, STYLE = 0x4600, NO_PRLS = new Uint8Array();

const plain = (url: string): string => { try { return decodeURIComponent(url); } catch { return url; } };

// The link of a picture in the line is that of its text.
const linkOn = (embed: Embed | undefined): Hyperlink | undefined => (embed?.type === 'drawing' && !(embed as InlineDrawing).anchor ? (embed as InlineDrawing).drawing.link : undefined);

// The field for a document that is only linked: what kind it is, where, and which part of it.
function linkOf(drawing: Drawing): string | undefined {
  if (drawing.type !== 'object' || !drawing.url || drawing.data) return undefined;
  const [file = '', ...part] = plain(drawing.url.replace(/^file:\/\/\//i, '')).split('!');
  return `LINK ${drawing.program ?? 'Package'} ${[file, part.join('!')].filter(Boolean).map((text) => `"${text.replace(/["\x00-\x1f]/g, '').replaceAll('\\', '\\\\')}"`).join(' ')} \\a \\p`;
}

export class TextWriter {
  readonly document: WordDocument;
  readonly context: WriteContext;
  readonly data: Bytes;                    // the Data stream
  readonly stories: Readonly<Record<StoryName, Story>>;
  readonly sections: { readonly end: number; readonly props: SectionProps }[] = [];
  readonly bookmarks = new Map<string, WrittenRange<BookmarkStart>>();
  readonly permissions = new Map<string, WrittenRange<PermissionStart>>();
  readonly tags: WrittenRange<ControlStart>[] = [];
  readonly #controls: (WrittenRange<ControlStart> | undefined)[] = []; // that have begun
  readonly comments = new Map<string, { readonly at: number; start?: Place; end?: Place }>();
  readonly commentStarts = new Map<string, Place>();
  readonly notes: Readonly<Record<Note['type'], WrittenNote[]>> = { footnote: [], endnote: [] };
  readonly drawings: DrawingsWriter;
  room: number;                            // how wide text is here
  readonly #written: WordDocument;
  readonly #looks = new WeakMap<CharacterProps, Uint8Array>();
  readonly #same = new Map<string, Uint8Array>();

  constructor(document: WordDocument, context: WriteContext, data: Bytes, stories: Readonly<Record<StoryName, Story>>, drawings: DrawingsWriter) {
    this.document = document;
    this.#written = asWritten(document);
    this.context = context;
    this.data = data;
    this.stories = stories;
    this.drawings = drawings;
    const { width, marginLeft, marginRight, columns: { count = 1, gap = 0 } = {} } = document.section;
    this.room = (width - marginLeft - marginRight - gap * (count - 1)) / Math.max(1, count);
  }

  // ---- what characters and paragraphs look like ----

  look(props: RawCharacter): Uint8Array {
    let look = this.#looks.get(props);
    if (!look) {
      let to = new Bytes();
      writeCharacter(to, props, this.context);
      if (to.length > LONGEST_CHARACTER) {
        // There is no place for more. What it looked like before is the least.
        const { formatChange: _, ...now } = props;
        to = new Bytes();
        writeCharacter(to, now, this.context);
      }
      const data = to.length > LONGEST_CHARACTER ? NO_PRLS : to.take(), key = String.fromCharCode(...data);
      look = this.#same.get(key) ?? data;
      this.#same.set(key, look);
      this.#looks.set(props, look);
    }
    return look;
  }
  #special(props: CharacterProps, more: RawCharacter = {}): Uint8Array { return this.look({ ...props, ...SPECIAL, ...more }); }

  #float(name: StoryName, drawing: InlineDrawing, props: CharacterProps): void {
    const story = this.stories[name];
    this.drawings.floating(drawing, { story: name, at: story.length });
    story.put('\x08', this.#special(props), true);
  }

  // The style's number and the modifications; `prls` come after those of the paragraph, for rows of tables. Those who know
  // about it read `styled` in their place ([MS-DOC] 2.6.2, sprmPTableProps).
  endParagraph(story: Story, props: ParagraphProps, more: Partial<RawParagraph> = {}, prls: Uint8Array = NO_PRLS, styled?: Uint8Array): void {
    const to = new Bytes(), istd = this.context.styleOf(firstProps(props));
    writeParagraph(to, props, this.context, more);
    const own = to.take(), all = new Bytes();
    if (styled) all.u16(TABLE_PROPS).u32(this.#store(own, styled));
    let data = all.bytes(own).bytes(prls).take();
    // Those that are too long for a page stand in the Data stream.
    if (data.length + 2 > LONGEST_PARAGRAPH) data = new Bytes().u16(0, HUGE).u32(this.#store(new Bytes().u16(STYLE).u16(istd).take(), data)).take();
    else data = new Bytes().u16(istd).bytes(data).take();
    story.endParagraph(data);
  }

  // Where in the Data stream these modifications are.
  #store(...prls: readonly Uint8Array[]): number {
    const at = this.data.length;
    this.data.u16(prls.reduce((sum, { length }) => sum + length, 0));
    for (const part of prls) this.data.bytes(part);
    this.data.align(4);
    return at;
  }

  // ---- blocks ----

  // `depth`: how many tables it is in. `last`: how its last paragraph ends, if it does not as others do. `around`: the cell.
  write(name: StoryName, { blocks }: RichText, depth = 0, last?: () => { readonly mark: string; readonly more: Partial<RawParagraph> }, around?: Around): void {
    const story = this.stories[name], inTable: Partial<RawParagraph> = depth ? { inTable: true, depth } : {};
    const waiting: Inline[] = [], end = blocks.findLastIndex((block) => isParagraph(block)), sectionAt = (block: Block | undefined): SectionProps | undefined => (!depth && name === 'main' && isParagraph(block) ? sectionOf(block.props) : undefined);
    // A text, and a cell, ends with a paragraph, and after the end of a section there is another one.
    const isUnfinished = end < 0 || blocks.slice(end + 1).some(({ type }) => type === 'table') || sectionAt(blocks[end]) !== undefined;
    // Fields that a damaged document leaves open end with the text.
    const closeFields = (): void => { while (!depth && story.openFields) story.endField(this.#special(NONE)); };
    blocks.forEach((block, i) => {
      if (isParagraph(block)) {
        const { props, mark = NONE, content } = around ? sayInTable(this.document, this.#written, block, around) : block, isLast = last !== undefined && i === end && !isUnfinished;
        this.#content(name, [...waiting.splice(0), ...content]);
        if (i === end && !isUnfinished) closeFields();
        const own = isLast ? last!() : undefined, section = sectionAt(block);
        // LibreOffice forgets what a paragraph before a table looks like if its mark is not apart from its text.
        story.put(own?.mark ?? (section ? '\f' : '\r'), this.look(mark), blocks[i + 1]?.type === 'table');
        this.endParagraph(story, props, { ...inTable, ...own?.more });
        if (section) this.sections.push({ end: story.length, props: section });
      } else if (block.type === 'table') {
        this.#content(name, waiting.splice(0));
        writeTable(this, name, block as unknown as Table, depth + 1, around);
      } else waiting.push({ embed: block, props: NONE });
    });
    this.#content(name, waiting.splice(0));
    if (isUnfinished) {
      closeFields();
      const own = last?.();
      story.put(own?.mark ?? '\r');
      this.endParagraph(story, NONE, { ...inTable, ...own?.more });
    }
  }

  // Behind each header and each text of a shape stands one mark more, which is not part of it.
  guard(name: StoryName): void {
    this.stories[name].put('\r');
    this.stories[name].endParagraph(new Uint8Array(2));
  }

  hidePictures(bookmark: string, pictures: readonly InlineDrawing[]): void {
    const story = this.stories.main, start: Place = { story: 'main', at: story.length };
    for (const picture of pictures) {
      const at = this.drawings.inline(picture);
      story.put(at === undefined ? ' ' : '\x01', this.#special({ hidden: true }, at === undefined ? {} : { data: at }));
    }
    this.bookmarks.set(bookmark, { what: { type: 'bookmarkStart', id: bookmark, name: bookmark }, start, end: { story: 'main', at: story.length } });
  }

  // Text that is part of a paragraph, whatever blocks it is made of.
  #piece(name: StoryName, { blocks }: RichText): void {
    blocks.forEach((block, i) => {
      if (!isParagraph(block)) return;
      this.#content(name, block.content);
      if (i < blocks.length - 1 && !block.open) {
        this.stories[name].put('\r', this.look(block.mark ?? NONE));
        this.endParagraph(this.stories[name], block.props);
      }
    });
  }

  // Text that has no other place than within a paragraph, with new lines where its own paragraphs end.
  #inLine(name: StoryName, blocks: readonly Block[]): void {
    for (const block of blocks) {
      if (isParagraph(block) && block.content.length) {
        this.#content(name, block.content);
        this.stories[name].put('\v', this.look(NONE));
      } else if (block.type === 'table') for (const { cells } of (block as unknown as Table).rows) for (const { content } of cells) this.#inLine(name, content.blocks);
    }
  }

  // ---- what is in paragraphs ----

  #content(name: StoryName, content: readonly Inline[]): void {
    const story = this.stories[name];
    let link: Hyperlink | undefined;
    const follow = (next: Hyperlink | undefined): void => {
      if (equal(next, link)) return;
      if (link) story.endField(this.#special(NONE));
      link = next;
      if (!link) return;
      this.#field(name, linkCode(link));
      story.separateField(this.#special(NONE));
    };
    content.forEach(({ text, embed, props }, i) => {
      if (text !== undefined || !/(Start|End)$/.test(embed!.type)) follow(props.link ?? linkOn(embed));
      if (text !== undefined) this.#text(story, text, props);
      else this.#embed(name, embed!, props, content[i + 1]);
    });
    follow(undefined);
  }

  #text(story: Story, text: string, props: CharacterProps): void {
    const clean = text.replace(TO_REPLACE, (character) => entryOf(REPLACED, character) ?? ''), symbol = props.font?.symbol;
    if (symbol === undefined) {
      story.put(clean, this.look(props));
      return;
    }
    for (const part of clean.split(SYMBOLS)) {
      if (SYMBOLS.test(part)) story.put('(', this.#special(props, { symbol: { font: this.context.font(symbol), text: part } }));
      else story.put(part, this.look(props));
    }
  }

  // The code of a field, in which other fields may be.
  #field(name: StoryName, instruction: string, { code, ...flags }: Pick<FieldStart, 'code' | 'locked' | 'dirty'> = {}, props: CharacterProps = NONE): void {
    const story = this.stories[name], look = this.#special(props);
    story.beginField(fieldType(instruction), look, flags);
    if (code) {
      this.#piece(name, code);
      return;
    }
    const parts = ` ${withShortName(instruction)} `.split(/([\x13-\x15])/);
    parts.forEach((part, i) => {
      if (part === '\x13') story.beginField(fieldType(parts[i + 1] ?? ''), look);
      else if (part === '\x14') story.separateField(look);
      else if (part === '\x15') story.endField(look);
      else story.put(part, this.look(props));
    });
  }

  #embed(name: StoryName, embed: Embed, props: CharacterProps, next: Inline | undefined): void {
    const story = this.stories[name], place: Place = { story: name, at: story.length };
    switch (embed.type) {
      case 'fieldStart': {
        const { instruction, form, ...field } = embed as FieldStart;
        // Word 2007 added these. In this format it does not know them, and shows nothing for them; it saves them as text itself.
        if (/^\s*(?:CITATION|BIBLIOGRAPHY)\b/i.test(instruction) && next?.embed?.type !== 'fieldEnd') {
          this.context.lost('What citations and bibliographies are made from; they are text');
          story.beginPlainField();
          return;
        }
        this.#field(name, instruction, field, props);
        if (form) {
          if ((form.entries?.length ?? 0) > MOST_ENTRIES) this.context.lost(`Entries after the ${MOST_ENTRIES}th of a list to choose from`);
          const at = this.#keep(wrapBinary(writeForm(form)));
          story.put('\x01', this.#special(props, { data: at, isForm: true }));
        }
        if (next?.embed?.type !== 'fieldEnd') story.separateField(this.#special(props));
        return;
      }
      case 'fieldEnd':
        story.endField(this.#special(props));
        return;
      case 'footnote': case 'endnote':
        this.#note(name, embed as Note, props, next?.props.font?.symbol !== undefined && !!next.text);
        return;
      case 'noteMark':
        story.put('\x02', this.#special(props));
        return;
      case 'separator':
        story.put((embed as Separator).continued ? '\x04' : '\x03', this.#special(props));
        return;
      case 'clearingBreak':
        story.put('\v', this.look({ ...props, clears: SIDES[(embed as ClearingBreak).side] } as RawCharacter));
        return;
      case 'positionedTab':
        story.put('\t', this.look(props));
        return;
      case 'drawing': {
        // Where nothing can stand beside the text, pictures stand in it.
        const inline = embed as InlineDrawing, drawing = { ...inline, drawing: forOffice(inline.drawing) }, canFloat = this.drawings.canFloat(drawing, name), isInLine = !drawing.anchor || !canFloat;
        const at = isInLine ? this.drawings.inline(drawing) : undefined, object = isInLine ? this.drawings.object(drawing.drawing) : undefined;
        if (object) {
          // An embedded document: its number stands at the separator, its picture after it.
          this.#field(name, `EMBED ${object.program}`, {}, props);
          story.separateField(this.#special(props, { data: object.number, isObject: true }));
          if (at !== undefined) story.put('\x01', this.#special(props, { data: at }));
          else if (canFloat) this.#float(name, drawing, props);
          story.endField(this.#special(props));
        } else if (at !== undefined) {
          const link = linkOf(drawing.drawing);
          if (link) {
            this.#field(name, link, {}, props);
            story.separateField(this.#special(props));
          }
          story.put('\x01', this.#special(props, { data: at }));
          if (link) story.endField(this.#special(props));
        } else if (!canFloat) {
          this.context.lost(DRAWINGS);
          for (const text of this.drawings.texts(drawing.drawing)) this.#inLine(name, text.blocks);
        }
        else if (!isInLine) this.#float(name, drawing, props);
        else {
          // Only pictures can be in a line. Others are in a field that holds them there.
          this.#field(name, 'SHAPE  \\* MERGEFORMAT', {}, props);
          story.separateField(this.#special(props));
          this.#float(name, drawing, props);
          const room = this.drawings.room(drawing);
          if (room !== undefined) story.put('\x01', this.#special(props, { data: room }));
          story.endField(this.#special(props));
        }
        return;
      }
      case 'bookmarkStart': {
        const start = embed as BookmarkStart;
        this.bookmarks.set(start.id, { what: start, start: place });
        return;
      }
      case 'permissionStart': {
        const start = embed as PermissionStart;
        this.permissions.set(start.id, { what: start, start: place });
        return;
      }
      case 'bookmarkEnd': case 'permissionEnd': {
        const range = (embed.type === 'bookmarkEnd' ? this.bookmarks : this.permissions).get((embed as { readonly id?: string }).id!);
        if (range) range.end ??= place;
        return;
      }
      // Of what surrounds text the file has only smart tags.
      case 'controlStart':
        if ((embed as ControlStart).kind === 'smartTag') this.#controls.push({ what: embed as ControlStart, start: place });
        else {
          this.#controls.push(undefined);
          this.context.lost('Content controls and XML around text');
        }
        return;
      case 'controlEnd': {
        const control = this.#controls.pop();
        if (control) this.tags.push({ ...control, end: place });
        return;
      }
      case 'commentStart':
        this.commentStarts.set((embed as { readonly id?: string }).id!, place);
        return;
      case 'commentEnd': {
        // Only comments on the main text have a place in the file.
        const id = (embed as { readonly id?: string }).id!, start = this.commentStarts.get(id);
        if (name !== 'main') this.context.lost('Comments on anything but the main text');
        if (name !== 'main' || this.comments.has(id)) return;
        this.comments.set(id, { at: story.length, ...(start && { start, end: place }) });
        story.put('\x05', this.#special(props));
        return;
      }
      case 'ruby':
        this.#field(name, 'EQ', { code: writeRuby(embed as Ruby) }, props);
        story.endField(this.#special(props));
        return;
      case 'math':
        // Equations came with Word 2007. This is how one types them there: x^2/(a+b).
        this.context.lost('What equations look like, which are written in one line,');
        this.#text(story, toLinear(equationIn(embed as MathEmbed)), props);
        return;
      case 'raw':
        this.context.lost('XML that is not understood');
        return;
      default: // Moves are markers around what is written anyway.
    }
  }

  // Its text is put after those of the others. The note belongs to a character, which may be the symbol after it.
  #note(name: StoryName, { type, content, mark }: Note, props: CharacterProps, isBeforeSymbol: boolean): void {
    const story = this.stories[name], texts = type === 'footnote' ? 'footnotes' : 'endnotes';
    if (name !== 'main') {
      this.context.lost('Notes on anything but the main text');
      return;
    }
    this.notes[type].push({ at: story.length, isNumbered: mark === undefined, start: this.stories[texts].length });
    this.write(texts, content);
    if (mark === undefined) story.put('\x02', this.#special(props));
    else if (mark || !isBeforeSymbol) this.#text(story, mark || NO_WIDTH, props);
  }

  // Puts something into the Data stream.
  #keep(content: Uint8Array): number {
    const at = this.data.length;
    this.data.bytes(content).align(4);
    return at;
  }
}
