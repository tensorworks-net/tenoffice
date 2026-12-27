// Puts a rich text together from paragraphs, tables and what stands in and between them, in the order they are met.
import { append } from '../../core/lists.ts';
import type { CharacterProps, ParagraphProps } from '../../core/text/properties.ts';
import { embedded, isParagraph, paragraph, type Block, type Embed, type Inline, type Paragraph, type RichText } from '../../core/text/text.ts';

export const NONE: Readonly<Record<string, never>> = Object.freeze({});

// Behind the last paragraph of a text, or of a content control that ends with it, these begin no other (0310-docx.docx).
const ENDS: ReadonlySet<string> = new Set(['controlEnd', 'bookmarkEnd', 'commentEnd', 'permissionEnd', 'moveFromEnd', 'moveToEnd']);
export const lastContent = (blocks: readonly Block[]): number => blocks.findLastIndex(({ type }) => !ENDS.has(type));

export class Flow {
  readonly #blocks: Block[] = [];
  #content: Inline[] | undefined;          // of the paragraph being read
  #waiting: Inline[];                      // markers met between paragraphs: they go into the next one

  constructor(waiting: readonly Inline[] = []) {
    this.#waiting = [...waiting];
  }

  // When a table starts inside a paragraph, Word takes its preceding runs into the first cell (tdf#111550).
  cell(waiting: readonly Inline[]): Flow {
    const cell = new Flow(waiting);
    if (this.#content?.length) {
      cell.#content = this.#content;
      this.#content = undefined;
    }
    return cell;
  }

  begin(): void {
    this.#content ??= [];
    append(this.#content, this.take());
  }

  end(props: ParagraphProps, mark?: CharacterProps): void {
    this.#blocks.push(paragraph(this.#content ?? [], props, mark));
    this.#content = undefined;
  }

  // Runs that look the same become one. Properties are equal if they are the same object: `shared` of the context.
  text(text: string, props: CharacterProps): void {
    if (!text) return;
    if (!this.#content) this.begin();
    const content = this.#content!, last = content.at(-1);
    if (last?.text !== undefined && last.props === props) content[content.length - 1] = { text: last.text + text, props };
    else content.push({ text, props });
  }

  embed(embed: Embed, props: CharacterProps = NONE): void {
    if (!this.#content) this.begin();
    this.#content!.push(embedded(embed, props));
  }

  marker(embed: Embed, props: CharacterProps = NONE): void {
    (this.#content ?? this.#waiting).push(embedded(embed, props));
  }

  block(embed: Embed): void {
    if (this.#content) this.end(NONE);
    for (const waiting of this.take()) this.#blocks.push({ ...waiting.embed!, block: true });
    this.#blocks.push({ ...embed, block: true });
  }

  // The markers that no paragraph has taken, for whoever goes on.
  take(): readonly Inline[] {
    const waiting = this.#waiting;
    this.#waiting = [];
    return waiting;
  }

  // A whole text: it ends with a paragraph, which has the markers after it.
  finish(): RichText {
    if (this.#content) this.end(NONE);
    const blocks = this.#blocks, last = lastContent(blocks);
    if (!isParagraph(blocks[last])) blocks.push(paragraph(this.take(), NONE));
    else if (this.#waiting.length) {
      const block = blocks[last] as Paragraph;
      blocks[last] = { ...block, content: [...block.content, ...this.take()] };
    }
    return { blocks };
  }

  // A piece of text that need not end with a paragraph mark: a field's code, the text of a phonetic guide.
  piece(): RichText {
    const rest = [...(this.#content ?? []), ...this.take()];
    if (rest.length || !this.#blocks.length) this.#blocks.push({ ...paragraph(rest), open: true });
    this.#content = undefined;
    return { blocks: this.#blocks };
  }
}
