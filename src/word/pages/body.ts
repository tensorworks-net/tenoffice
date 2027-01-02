// A text of a Pages document, be it the body, a header or what is in a cell, as paragraphs of Word.
import { setEntry } from '../../core/entries.ts';
import type { Drawing } from '../../core/drawing/model.ts';
import { drawingOf } from '../../core/iwa/drawing.ts';
import { dateText } from '../../core/iwa/format.ts';
import type { Message } from '../../core/iwa/message.ts';
import type { Reading } from '../../core/iwa/reading.ts';
import { visible } from '../../core/iwa/shape-text.ts';
import { ATTACHED, FOOTNOTE, numberOf, paragraphsOf, piecesLook, SECTION_END, smartOf, STORAGE, type StoryParagraph, type StoryPiece } from '../../core/iwa/story.ts';
import { characterOf } from '../../core/iwa/style.ts';
import { TABLE_INFO } from '../../core/iwa/table.ts';
import type { CharacterProps, ParagraphProps } from '../../core/text/properties.ts';
import { embedded, isParagraph, paragraph, run, type Block, type Inline, type RichText } from '../../core/text/text.ts';
import { field } from '../content.ts';
import type { Anchor, Comment, CommentEnd, CommentStart, InlineDrawing, Note, SectionProps } from '../model.ts';
import { difference, withFonts, type PagesStyles, type StyledText } from './styles.ts';
import { tableOf } from './tables.ts';

const DEEPEST = 20, EPOCH = Date.UTC(2001, 0, 1);

export class PagesText {
  readonly reading: Reading;
  readonly styles: PagesStyles;
  readonly comments: Record<string, Comment> = {};
  #depth = 0;

  constructor(reading: Reading, styles: PagesStyles) { [this.reading, this.styles] = [reading, styles]; }

  // `sectionOf` gives what a section is like that ends here, for the body.
  blocks(storage: Message, usual?: number, sectionOf?: (paragraph: StoryParagraph | undefined) => SectionProps | undefined): Block[] {
    if (++this.#depth > DEEPEST) { this.#depth--; return [paragraph()]; }
    const blocks: Block[] = [];
    let newPage = false;
    for (const story of paragraphsOf(storage)) {
      if (!this.reading.paragraphs.take()) break;
      // Columns can begin anywhere, and are a section of their own in Word.
      const before = sectionOf?.(story);
      if (before && blocks.length) endSection(blocks, { ...before });
      this.#paragraph(blocks, story, usual, newPage);
      newPage = story.end === '\f';
      if (story.end === SECTION_END) { const section = sectionOf?.(undefined); if (section) endSection(blocks, section); }
    }
    this.#depth--;
    if (!isParagraph(blocks.at(-1))) blocks.push(paragraph());
    return blocks;
  }
  text(storage: Message, usual?: number): RichText { return { blocks: this.blocks(storage, usual) }; }

  #paragraph(blocks: Block[], story: StoryParagraph, usual: number | undefined, newPage: boolean): void {
    const styled = this.styles.of(story.style ?? usual), list = this.styles.listOf(story.list, story.level, styled, story.start);
    const { indentStart: _, indentFirst: _1, ...plain } = styled.paragraph, props: ParagraphProps = { ...('list' in list ? plain : styled.paragraph), ...list, ...(newPage && { pageBreakBefore: true }) };
    let content: Inline[] = [], hasTable = false;
    const open = new Map<number, string>();
    for (const piece of story.pieces) {
      const table = this.#attachedTable(piece);
      if (table) {
        if (content.length) blocks.push(paragraph(content, props, styled.character));
        blocks.push(...table);
        [content, hasTable] = [[], true];
        continue;
      }
      const smart = smartOf(this.reading.file, piece.smart), comment = piece.comment ?? (smart?.type === 'comment' ? smart.comment : undefined);
      this.#comments(content, open, comment);
      content.push(...this.#inlines(piece, styled, smart));
    }
    this.#comments(content, open, undefined);
    // What is empty and only there for the page that ends with it, or for the table in it, would be a line too many.
    if (!content.length && (hasTable || (story.end === '\f' && !newPage))) return;
    blocks.push(paragraph(content, props, styled.character));
  }

  #inlines(piece: StoryPiece, styled: StyledText, smart: ReturnType<typeof smartOf>): Inline[] {
    const { reading } = this, { file, styles } = reading, size = styled.all.character.size ?? 11, own = withFonts(characterOf(piecesLook(styles, piece), size));
    const props: CharacterProps = { ...styled.character, ...difference(own, {}), ...(smart?.type === 'link' && { link: { url: smart.url } }) }, number = numberOf(file, piece.attachment);
    if (number) return field(number === 'page' ? 'PAGE' : 'NUMPAGES', '1', props);
    if (piece.attachment !== undefined) return this.#attached(piece.attachment, props);
    const text = smart?.type === 'date' && !piece.text ? dateText(smart.seconds, smart.pattern) : visible(piece.text);
    return text ? [run(text, props)] : [];
  }

  #attached(id: number, props: CharacterProps): Inline[] {
    const { file, missing } = this.reading, attachment = file.objects.get(id);
    if (attachment?.type === FOOTNOTE) {
      const storage = file.get(attachment.message.reference(2), STORAGE), note: Note | undefined = storage && { type: 'footnote', content: this.text(storage) };
      return note ? [embedded(note, { ...props, script: 'super' })] : [];
    }
    if (attachment?.type !== ATTACHED) { missing.add('Some of what is attached to the text'); return []; }
    const drawing = drawingOf(this.reading, attachment.message.reference(1)), drawn = drawing && file.get(attachment.message.reference(1));
    return drawing ? [embedded(anchored(drawing, drawn, attachment.message.float(5) ?? 0), props)] : [];
  }

  #attachedTable({ attachment }: StoryPiece): Block[] | undefined {
    const { file } = this.reading, found = file.get(attachment, ATTACHED), info = file.get(found?.reference(1), TABLE_INFO);
    return info && tableOf(this, info);
  }

  // ---- comments ----

  #comments(content: Inline[], open: Map<number, string>, comment: number | undefined): void {
    for (const [each, id] of open) if (each !== comment) { const end: CommentEnd = { type: 'commentEnd', id }; content.push(embedded(end)); open.delete(each); }
    if (comment === undefined || open.has(comment)) return;
    const id = this.#comment(comment);
    if (id === undefined) return;
    open.set(comment, id);
    const start: CommentStart = { type: 'commentStart', id };
    content.push(embedded(start));
  }
  #comment(object: number, parent?: string): string | undefined {
    const { file } = this.reading, comment = file.get(object);
    if (!comment || Object.keys(this.comments).length > 10_000) return undefined;
    const id = String(Object.keys(this.comments).length), date = new Date(EPOCH + (comment.message(2)?.float(1) ?? Number.NaN) * 1000), author = file.get(comment.reference(3))?.text(1) ?? '';
    setEntry(this.comments, id, { author, content: { blocks: (comment.text(1) ?? '').trimEnd().split('\n').map((line) => paragraph(visible(line))) }, ...(!Number.isNaN(date.getTime()) && { date: date.toISOString() }), ...(parent !== undefined && { parent }) });
    if (parent === undefined) for (const reply of comment.references(4)) this.#comment(reply, id);
    return id;
  }
}

function endSection(blocks: Block[], section: SectionProps): void {
  const last = blocks.at(-1), before = blocks.at(-2);
  if (!isParagraph(last)) { blocks.push(paragraph('', { section })); return; }
  // An empty paragraph for the end of a section alone is none in Word.
  const isSpare = !last.content.length && !last.props.pageBreakBefore && isParagraph(before) && before.props.section === undefined;
  if (isSpare) { blocks.pop(); blocks[blocks.length - 1] = { ...before, props: { ...before.props, section } }; }
  else blocks[blocks.length - 1] = { ...last, props: { ...last.props, section } };
}

// ---- drawings ----

const WRAPS = ['inline', 'square', 'topAndBottom', 'tight', 'none'] as const;
const drawable = (drawn: Message | undefined): Message | undefined => { let at = drawn?.message(1); while (at && !at.message(1)?.has(2)) at = at.message(1); return at; };

// One that text goes around, or that has nothing to do with it, has a place of its own: across the page, and down from the line it is in.
export function anchored(drawing: Drawing, drawn: Message | undefined, down: number, onPage = false): InlineDrawing {
  const { x = 0, y = 0, ...size } = drawing.frame ?? { width: 0, height: 0 }, look = drawable(drawn)?.message(3), wrap = WRAPS[look?.number(1) ?? (onPage ? 4 : 0)] ?? 'square', gap = look?.float(4) ?? 0;
  const inner = { ...drawing, frame: { x: 0, y: 0, ...size } } as Drawing;
  if (wrap === 'inline' && !onPage) return { type: 'drawing', drawing: inner };
  const anchor: Anchor = {
    x: { relativeTo: 'page', offset: x }, y: onPage ? { relativeTo: 'page', offset: y } : { relativeTo: 'paragraph', offset: down }, wrap: wrap === 'inline' ? 'none' : wrap, overlap: true,
  };
  return { type: 'drawing', drawing: inner, anchor, ...(gap && anchor.wrap !== 'none' && { margin: { top: gap, right: gap, bottom: gap, left: gap } }) };
}
