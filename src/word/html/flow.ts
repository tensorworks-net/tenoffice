// Text as it comes from a page, put into paragraphs: white space that only shapes the source goes, and so does the break at
// the end of a line that ends anyway.
import { equal } from '../../core/equal.ts';
import type { CharacterProps, ParagraphProps, Spacing } from '../../core/text/properties.ts';
import { isParagraph, type Block, type Embed, type Inline, type Paragraph } from '../../core/text/text.ts';
import type { Table } from '../model.ts';
import type { Mutable } from './look.ts';

// What the element that text is in says about its paragraphs.
export interface Around {
  readonly props: ParagraphProps;          // with what is taken over from further out
  readonly space: 'collapse' | 'lines' | 'keep'; // CSS's normal, pre-line and pre
  readonly splits?: boolean;               // lines of preformatted text are paragraphs
  readonly item?: Item;
  readonly character?: CharacterProps;     // of the element itself: what the number of an item looks like, and how high an empty line is
}
export interface Item {
  readonly id: string;
  readonly level: number;
  readonly indent: number;                 // of its text
  used: boolean;                           // its first paragraph has the number
  lists?: boolean;                         // there was a list in it
}

export class Flow {
  readonly blocks: Block[] = [];
  around: Around;
  #content: Mutable<Inline>[] = [];
  #isAfterSpace = true;                    // so that another one is not seen
  #hasText = false;                        // or a picture, or a break: something that makes a line
  #keepsEnd = false;                       // the spaces it ends with are seen
  readonly breaks = new Set<number>();     // the blocks that begin a page

  constructor(around: Around) {
    this.around = around;
  }

  get isEmpty(): boolean { return !this.#hasText; }

  text(text: string, props: CharacterProps, space = this.around.space): void {
    const { splits } = this.around;
    this.#keepsEnd = space === 'keep';
    if (space === 'collapse') { this.#collapsed(text.replace(/[ \t\n\r\f]+/g, ' '), props); return; }
    text.replace(/\r\n?/g, '\n').split('\n').forEach((line, i) => {
      if (i && splits) this.end(true);
      else if (i) this.lineBreak(props);
      if (space === 'lines') this.#collapsed(line.replace(/[ \t\f]+/g, ' '), props);
      else if (line) this.#add(line.replace(/\f/g, ''), props);
    });
  }

  #collapsed(text: string, props: CharacterProps): void {
    const shown = this.#isAfterSpace && text.startsWith(' ') ? text.slice(1) : text;
    if (!shown) return;
    this.#add(shown, props);
    this.#isAfterSpace = shown.endsWith(' ');
  }

  // As it is.
  #add(text: string, props: CharacterProps): void {
    const last = this.#content.at(-1);
    if (last?.text !== undefined && (last.props === props || equal(last.props, props))) last.text += text;
    else this.#content.push({ text, props });
    this.#hasText = true;
    this.#isAfterSpace = false;
  }
  characters(text: string, props: CharacterProps): void { this.#add(text, props); }

  lineBreak(props: CharacterProps): void {
    this.#trim();
    this.#add('\v', props);
    this.#isAfterSpace = true;
  }

  embed(embed: Embed, props: CharacterProps = {}): void {
    this.#content.push({ embed, props });
    this.#hasText = true;
    this.#isAfterSpace = false;
  }
  // There is a line, though nothing is in it.
  touch(): void { this.#hasText = true; }

  // One that takes up no room.
  marker(embed: Embed): void { this.#content.push({ embed, props: {} }); }

  // Spaces at the end of a line are not seen.
  #trim(): void {
    const last = this.#content.findLast(({ text, embed }) => text !== undefined || !isMarker(embed!));
    if (this.#keepsEnd || !last?.text?.endsWith(' ')) return;
    last.text = last.text.slice(0, -1);
    if (!last.text) this.#content.splice(this.#content.lastIndexOf(last), 1);
  }

  // The paragraph is over, if there is one: without any text only if it `isLine`.
  end(isLine = false): void {
    if (this.#hasText || isLine) {
      this.#trim();
      const last = this.#content.at(-1);
      // A blank after the last word is how pages keep one that nobody sees.
      if (/[^\s\u00a0]\u00a0$/.test(last?.text ?? '') && !last!.props.underline) last!.text = last!.text!.slice(0, -1);
      if (last?.text?.endsWith('\v')) {
        last.text = last.text.slice(0, -1);
        if (!last.text) this.#content.pop();
      }
      this.blocks.push(this.#paragraph());
    } else if (this.#content.length) { // markers wait for the next one
      this.#isAfterSpace = true;
      return;
    }
    this.#content = [];
    [this.#isAfterSpace, this.#hasText] = [true, false];
  }

  #paragraph(): Paragraph {
    const { props, item } = this.around, [only, ...others] = this.#content, isBlank = only?.text === '\u00a0' && !others.length; // how pages write an empty line
    const content = isBlank ? [] : this.#content as Inline[], { link: _, ...look } = (isBlank ? only.props : this.around.character) ?? {}, mark = (!content.length || props.list || item?.used === false) && { mark: look };
    if (!item) return { type: 'paragraph', props, content, ...mark };
    const { id, level, indent, used } = item, { indentStart = 0, indentFirst: _1, ...rest } = props;
    item.used = true;
    // Where the list has it is where the text of an item is anyway.
    return used ? { type: 'paragraph', props: { ...rest, indentStart: indentStart + indent }, content, ...mark }
      : { type: 'paragraph', props: { ...rest, ...(indentStart && { indentStart: indentStart + indent }), list: { id, level } }, content, ...mark };
  }

  block(block: Block): void {
    this.end();
    this.blocks.push(block);
  }

  // What is left over, at the end of a text, which ends with a paragraph.
  finish(): readonly Block[] {
    this.end();
    const last = this.blocks.at(-1);
    if (!isParagraph(last)) this.blocks.push(this.#content.length || !last ? this.#paragraph() : { type: 'paragraph', props: {}, content: [] });
    else if (this.#content.length) this.blocks[this.blocks.length - 1] = { ...last, content: [...last.content, ...this.#content as Inline[]] };
    this.#content = [];
    for (const at of this.breaks) onFirst(this.blocks, at, (props) => ({ ...props, pageBreakBefore: true }));
    return this.blocks;
  }
}

// Changes the paragraph that a block begins with, which may be in a table.
export function onFirst(blocks: Block[], at: number, change: (props: ParagraphProps) => ParagraphProps): void {
  const block = blocks[at];
  if (isParagraph(block)) blocks[at] = { ...block, props: change(block.props) };
  else if (block?.type === 'table') {
    const table = block as unknown as Table, [row, ...rows] = table.rows, [cell, ...cells] = row?.cells ?? [];
    if (!row || !cell) return;
    const inner = [...cell.content.blocks];
    onFirst(inner, 0, change);
    blocks[at] = { ...table, rows: [{ ...row, cells: [{ ...cell, content: { blocks: inner } }, ...cells] }, ...rows] } as Table as Block;
  }
}
const isMarker = ({ type }: Embed): boolean => /(?:Start|End)$/.test(type);

// ---- space above and below ----

// To what an element has made, from the block `from` on, comes the space around the element itself. Margins fall together,
// so the larger one counts; padding does not.
export function spaced(blocks: Block[], from: number, [before, after]: readonly [Spacing | undefined, Spacing | undefined], padding: readonly [number, number] = [0, 0]): void {
  const change = (at: number, key: 'spaceBefore' | 'spaceAfter', margin: Spacing | undefined, inside: number): void => {
    const block = blocks[at];
    if (!isParagraph(block) || (margin === undefined && !inside)) return;
    const own = block.props[key], larger = largest(own, margin), value = inside && typeof larger !== 'object' && larger !== 'auto' ? (larger ?? 0) + inside : larger;
    if (value !== own) blocks[at] = { ...block, props: { ...block.props, [key]: value } };
  };
  if (from >= blocks.length) return;
  change(from, 'spaceBefore', before, padding[0]);
  change(blocks.length - 1, 'spaceAfter', after, padding[1]);
}
const AUTO = 14;                           // about what a browser leaves
function largest(one: Spacing | undefined, other: Spacing | undefined): Spacing | undefined {
  if (one === undefined || other === undefined) return one ?? other;
  const points = (space: Spacing): number => (typeof space === 'number' ? space : AUTO);
  return points(other) > points(one) ? other : one;
}

// Margins that meet fall together in a browser, and are added up in a document.
export function collapse(blocks: readonly Block[]): Block[] {
  return blocks.map((block, i) => {
    const above = blocks[i - 1];
    if (!isParagraph(block) || !isParagraph(above)) return block;
    const { spaceBefore } = block.props, { spaceAfter } = above.props;
    return typeof spaceBefore === 'number' && typeof spaceAfter === 'number' && spaceBefore && spaceAfter
      ? { ...block, props: { ...block.props, spaceBefore: Math.max(0, Math.round((spaceBefore - spaceAfter) * 20) / 20) } } : block;
  });
}
