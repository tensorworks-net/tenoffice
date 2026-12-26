// One text of a document as it is read: the body, a header, a note, a text box. Which table a paragraph is in is known only
// when it ends, for then it says how deep it is: so there is a list of blocks for every depth.
import { equal } from '../../core/equal.ts';
import { append } from '../../core/lists.ts';
import type { ParagraphProps } from '../../core/text/properties.ts';
import { embedded, isParagraph, paragraph, type Block, type Embed, type Inline, type Paragraph, type RichText } from '../../core/text/text.ts';
import type { Note } from '../model.ts';
import type { RawCharacter } from './character.ts';
import type { ReadContext } from './context.ts';
import type { RawParagraph } from './paragraph.ts';
import type { RawRow } from './table-props.ts';
import { buildTable, type ReadRow } from './tables.ts';

interface Level {
  blocks: Block[];                         // of the cell that is open, or of the text itself at the bottom
  cells: (readonly Block[])[];
  rows: ReadRow[];
}
const newLevel = (): Level => ({ blocks: [], cells: [], rows: [] });
// A mark that says nothing has the defaults of the file, not what the style has: that it is there matters.
const rawParagraph = (content: readonly Inline[], props: RawParagraph, mark?: RawCharacter): Paragraph => ({ ...paragraph(content, props as ParagraphProps), ...(mark && { mark }) });
const DEEPEST = 60;                        // tables in tables, beyond which a file is not meant to be read

export class Story {
  readonly #levels: Level[] = [newLevel()];
  readonly #context: ReadContext;
  #content: Inline[] = [];
  #hasText = false;                        // more than markers
  numbered = false;                        // the note that comes next has a number, not a mark of its own
  readonly depth: number;                  // how many texts it is within
  rowOpen = false;                         // a row was begun, so that what follows is in it though it may not say so

  constructor(context: ReadContext, depth = 0) {
    [this.#context, this.depth] = [context, depth];
  }

  get isEmpty(): boolean { return !this.#hasText; }
  get last(): Embed | undefined { return this.#content.at(-1)?.embed; }

  text(text: string, props: RawCharacter): void {
    const content = this.#content, last = content.at(-1);
    const rest = (last?.embed as Note | undefined)?.mark?.length === 1 && equal(last!.props, props) ? /^\S{1,9}(?<![.,:;])(?=[.,:;]?(?:\s|$))/.exec(text)?.[0] : undefined;
    if (rest) {
      const note = last!.embed as Note;
      content[content.length - 1] = embedded({ ...note, mark: note.mark! + rest } as Note, last!.props);
      if (rest.length < text.length) this.text(text.slice(rest.length), props);
      return;
    }
    if (last?.text !== undefined && last.props === props) content[content.length - 1] = { text: last.text + text, props };
    else content.push({ text, props });
    this.#hasText = true;
  }

  embed(embed: Embed, props: RawCharacter): void {
    this.#content.push(embedded(embed, props));
    this.#hasText = true;
  }
  // One that takes up no room.
  marker(embed: Embed, props: RawCharacter = {}): void {
    this.#content.push(embedded(embed, props));
  }

  // The mark of a note, which stands before it: a few characters that are raised, or else one, whatever is before that. For
  // Word it is one always, and the others of a longer mark come after the note, "[{\footnote …}1]": see `text`.
  takeMark(props: RawCharacter): { readonly text: string; readonly props: RawCharacter } {
    const content = this.#content, last = content.at(-1), look = last?.props as RawCharacter | undefined;
    const text = look?.script === 'super' && /^\S{1,10}$/.test(last!.text ?? '') ? last!.text! : equal(look, props) ? /\S$/u.exec(last?.text ?? '')?.[0] : undefined;
    if (!text) return { text: '', props };
    const before = last!.text!.slice(0, -text.length);
    content.splice(-1, 1, ...(before ? [{ text: before, props: look! }] : []));
    return { text, props: look! };
  }

  // Everything since the last paragraph, put before it: the number of a list that is not one.
  prepend(content: readonly Inline[]): void {
    this.#content = [...content, ...this.#content];
    this.#hasText ||= content.length > 0;
  }

  endParagraph(props: RawParagraph, mark: RawCharacter | undefined, depth = props.depth ?? (props.inTable || this.rowOpen ? 1 : 0)): void {
    const wanted = Math.min(DEEPEST, Math.max(0, depth));
    while (this.#levels.length > wanted + 1) this.#close();
    while (this.#levels.length <= wanted) this.#levels.push(newLevel());
    this.#levels.at(-1)!.blocks.push(rawParagraph(this.#content, props, mark));
    this.#content = [];
    this.#hasText = false;
  }

  endCell(props: RawParagraph, mark: RawCharacter, depth: number): void {
    this.endParagraph(props, mark, depth);
    const level = this.#levels.at(-1)!;
    level.cells.push(level.blocks);
    level.blocks = [];
  }

  endRow(definition: RawRow, mark: RawCharacter, depth: number): void {
    this.rowOpen = false;
    while (this.#levels.length > depth + 1) this.#close();
    if (this.#levels.length <= depth) return;
    const level = this.#levels.at(-1)!;
    if (!level.cells.length) return;
    // A row that begins again with number 0 is another table's.
    if (level.rows.at(-1)?.definition.last && definition.index === 0) this.#finishTable(level, this.#levels.at(-2)!);
    level.rows.push({ definition, cells: level.cells, mark });
    level.cells = [];
  }

  #finishTable(level: Level, below: Level): void {
    if (level.rows.length) below.blocks.push(buildTable(level.rows, this.#context));
    level.rows = [];
  }

  // The innermost table ends. Cells without the end of their row still are one; paragraphs without the end of a cell are not.
  #close(): void {
    const level = this.#levels.pop()!, below = this.#levels.at(-1)!;
    if (level.cells.length) level.rows.push({ definition: level.rows.at(-1)?.definition ?? { cells: [], row: {}, table: {} }, cells: level.cells, mark: {} });
    this.#finishTable(level, below);
    append(below.blocks, level.blocks);
  }

  // The text ends with a paragraph, whether or not the file ended it. One that it did not is `open` in a fragment, and so is the
  // one that has to follow a table.
  finish(props: RawParagraph = {}, mark?: RawCharacter, isFragment = false): RichText {
    const hasText = this.#hasText;
    if (hasText) this.endParagraph(props, mark);
    while (this.#levels.length > 1) this.#close();
    const { blocks } = this.#levels[0]!, last = blocks.at(-1), isOpen = isFragment && (hasText || last?.type === 'table');
    if (!isParagraph(last)) {
      blocks.push(rawParagraph(this.#content, props.inTable ? {} : props, mark));
    } else if (this.#content.length) blocks[blocks.length - 1] = { ...last, content: [...last.content, ...this.#content] } as Paragraph;
    if (isOpen) blocks[blocks.length - 1] = { ...blocks.at(-1)!, open: true } as Paragraph;
    return { blocks };
  }

  // A piece of text that need not end with a paragraph mark: a field's code, the text of a phonetic guide.
  piece(): RichText {
    while (this.#levels.length > 1) this.#close();
    const { blocks } = this.#levels[0]!;
    if (this.#content.length || !blocks.length) blocks.push({ ...paragraph(this.#content), open: true });
    return { blocks };
  }
}
