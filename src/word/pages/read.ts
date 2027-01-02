// Reads documents of Apple Pages: a text with sections, as Word has it, and drawings that lie on its pages. A document can also be a number
// of pages that only drawings are on.
import type { ReadOptions } from '../../core/document/document.ts';
import { setEntry } from '../../core/entries.ts';
import { DocumentError } from '../../core/error.ts';
import type { Drawing } from '../../core/drawing/model.ts';
import { drawingOf } from '../../core/iwa/drawing.ts';
import type { Message } from '../../core/iwa/message.ts';
import { Reading } from '../../core/iwa/reading.ts';
import { plainStory, STORAGE, type StoryParagraph } from '../../core/iwa/story.ts';
import { embedded, isParagraph, paragraph, type Block, type Paragraph, type RichText } from '../../core/text/text.ts';
import { createDocument } from '../create.ts';
import type { InlineDrawing, PageVariants, SectionProps, WordDocument } from '../model.ts';
import { anchored, PagesText } from './body.ts';
import { pageStarts } from './places.ts';
import { PagesStyles } from './styles.ts';

const DOCUMENT = 10000, SECTION = 10011, FLOATING = 10010, TEMPLATE = 10143, MOST_PAGES = 5000;

export function read(data: Uint8Array, options: ReadOptions = {}): WordDocument {
  const reading = new Reading(data, options), { file } = reading, root = file.get(1, DOCUMENT);
  if (!root) throw new DocumentError('damaged', 'There is no text in this Pages document');
  const styles = new PagesStyles(reading), text = new PagesText(reading, styles), headers: Record<string, RichText> = {}, page = pageOf(root), sections = new Sections(reading, text, page, headers);

  const body = file.get(root.reference(4), STORAGE), blocks = body ? text.blocks(body, undefined, (story) => sections.next(story)) : [paragraph()];
  const last = sections.last();
  putOnPages(blocks, page, floating(reading, root));
  for (const what of reading.missing) options.onWarning?.({ message: `Not read: ${what.charAt(0).toLowerCase()}${what.slice(1)}` });
  const language = file.get(root.reference(7))?.text(23)?.replace('_', '-');
  return createDocument({ blocks }, {
    section: last, headers, styles: styles.styles, lists: styles.lists, listDefinitions: styles.listDefinitions, comments: text.comments, media: reading.media, defaults: { character: { size: 11 }, paragraph: {} },
    settings: { evenAndOddHeaders: sections.evenAndOdd, compatibility: { compatibilityMode: '15' } }, ...(language && /^[a-z]{2,3}(?:-[A-Za-z\d]+)*$/.test(language) && { properties: { language } }),
  });
}

function pageOf(root: Message): SectionProps {
  const at = (field: number, usual: number): number => { const value = root.float(field); return value !== undefined && value >= 0 && value < 20_000 ? value : usual; }, [width, height] = [at(30, 612) || 612, at(31, 792) || 792];
  return {
    width, height, ...(width > height && { landscape: true }), marginLeft: at(32, 72), marginRight: at(33, 72), marginTop: at(34, 72), marginBottom: at(35, 72), headerDistance: at(36, 36), footerDistance: at(37, 36), columns: { count: 1, gap: 36 },
  };
}

// ---- sections ----

class Sections {
  readonly #reading: Reading;
  readonly #text: PagesText;
  readonly #page: SectionProps;
  readonly #headers: Record<string, RichText>;
  readonly #made = new Map<string, string>();
  #section: number | undefined;
  #columns: SectionProps['columns'];
  #start: SectionProps['start'];
  #hadHeaders = false;
  evenAndOdd = false;

  constructor(reading: Reading, text: PagesText, page: SectionProps, headers: Record<string, RichText>) {
    [this.#reading, this.#text, this.#page, this.#headers, this.#columns] = [reading, text, page, headers, page.columns];
  }

  // Given a paragraph, the section that ends before it because there are other columns from there on. Without, the one that ends.
  next(story: StoryParagraph | undefined): SectionProps | undefined {
    if (!story) { const ended = this.last(); this.#start = 'nextPage'; return ended; }
    const columns = story.columns === undefined ? this.#columns : this.#columnsOf(story.columns), isOther = JSON.stringify(columns) !== JSON.stringify(this.#columns);
    const ended = isOther && story.section === undefined ? this.last() : undefined;
    if (story.section !== undefined) this.#section = story.section;
    this.#columns = columns;
    if (ended) this.#start = 'continuous';
    return ended;
  }

  last(): SectionProps {
    const { file } = this.#reading, section = file.get(this.#section, SECTION), first = section?.flag(18) ?? false, evenAndOdd = section?.flag(19) ?? false;
    if (evenAndOdd) this.evenAndOdd = true;
    const variants = (part: 1 | 2): PageVariants | undefined => {
      const found: PageVariants = { ...this.#variant('default', section?.reference(25), part), ...(first && this.#variant('first', section?.reference(23), part)), ...(evenAndOdd && this.#variant('even', section?.reference(24), part)) };
      return Object.keys(found).length ? found : undefined;
    };
    const [headers, footers] = [variants(1), variants(2)];
    if (headers || footers) this.#hadHeaders = true;
    return { ...this.#page, ...(this.#start && this.#start !== 'nextPage' && { start: this.#start }), columns: this.#columns, ...(headers && { headers }), ...(footers && { footers }), ...(first && { firstPageDiffers: true }) };
  }

  // An empty header is only said to be there if it is not to have what the one before has.
  #variant(kind: keyof PageVariants, template: number | undefined, part: 1 | 2): PageVariants {
    const storages = this.#reading.file.get(template, TEMPLATE)?.references(part).flatMap((id) => this.#reading.file.get(id, STORAGE) ?? []) ?? [], isEmpty = storages.every((storage) => !plainStory(storage).trim() && !storage.message(9)?.has(1));
    if (isEmpty && !this.#hadHeaders) return {};
    const key = isEmpty ? 'empty' : `${template} ${part}`;
    let id = this.#made.get(key);
    if (id === undefined) {
      id = `${part === 1 ? 'header' : 'footer'}${this.#made.size + 1}`;
      this.#made.set(key, id);
      setEntry(this.#headers, id, isEmpty ? { blocks: [paragraph()] } : this.#line(storages));
    }
    return { [kind]: id };
  }

  // Three texts beside each other: at the left, in the middle and at the right.
  #line(storages: readonly Message[]): RichText {
    const { width, marginLeft, marginRight } = this.#page, across = width - marginLeft - marginRight, texts = storages.slice(0, 3).map((storage) => (plainStory(storage).trim() || storage.message(9)?.has(1) ? this.#text.blocks(storage).filter(isParagraph) : []));
    const used = texts.flatMap((text, i) => (text.length ? [i] : [])), aligns = ['left', 'center', 'right'] as const;
    if (used.length === 1) return { blocks: texts[used[0]!]!.map((block): Paragraph => ({ ...block, props: { ...block.props, align: aligns[used[0]!] } })) };
    const lines = Math.max(1, ...texts.map((text) => text.length));
    return {
      blocks: Array.from({ length: lines }, (_, i): Paragraph => {
        const [left, middle, right] = texts.map((text) => text[i]), like = left ?? middle ?? right;
        const content = [...(left?.content ?? []), { text: '\t', props: {} }, ...(middle?.content ?? []), { text: '\t', props: {} }, ...(right?.content ?? [])];
        return paragraph(content, { ...like?.props, align: 'left', tabs: [{ at: across / 2, align: 'center' }, { at: across, align: 'end' }] }, like?.mark);
      }),
    };
  }

  #columnsOf(id: number): SectionProps['columns'] {
    const columns = this.#reading.styles.look(id, 11).message(7), equal = columns?.message(1), widths = columns?.message(2)?.messages(1), across = this.#page.width - this.#page.marginLeft - this.#page.marginRight;
    const count = Math.min(16, equal?.number(1) ?? widths?.length ?? 1), points = (gap: number): number => (gap > 0 && gap < 1 ? gap * across : gap);
    if (widths && widths.length > 1) return { count, gap: 0, widths: widths.slice(0, 16).map((column) => ({ width: points(column.float(1) ?? 0), gap: points(column.float(2) ?? 0) })) };
    return { count, gap: count > 1 ? points(equal?.float(2) ?? 0) : 36 };
  }
}

// ---- drawings on pages ----

// By the page that they lie on, those at the back first.
function floating(reading: Reading, root: Message): Map<number, InlineDrawing[]> {
  const found = new Map<number, InlineDrawing[]>();
  for (const group of reading.file.get(root.reference(3), FLOATING)?.messages(1) ?? []) {
    const page = Math.min(MOST_PAGES, group.number(1) ?? 0), drawings = [2, 3, 4].flatMap((field) => group.messages(field)).flatMap((entry): InlineDrawing[] => {
      const id = entry.reference(1), drawing: Drawing | undefined = drawingOf(reading, id);
      return drawing ? [anchored(drawing, reading.file.get(id), 0, true)] : [];
    });
    found.set(page, [...(found.get(page) ?? []), ...drawings]);
  }
  return found;
}

// Which paragraph a page begins with is not said, so it is reckoned about. Pages without text are made.
function putOnPages(blocks: Block[], page: SectionProps, drawings: ReadonlyMap<number, readonly InlineDrawing[]>): void {
  if (!drawings.size) return;
  const starts = pageStarts(blocks, page), added = Math.max(...drawings.keys()) + 1 - starts.length, isEmpty = blocks.every((block) => isParagraph(block) && !block.content.length);
  if (isEmpty) for (let i = 0; i < added; i++) { starts.push(blocks.length); blocks.push(paragraph('', { pageBreakBefore: true })); }
  for (const [number, list] of drawings) {
    let at = starts[Math.min(number, starts.length - 1)] ?? 0;
    while (at < blocks.length - 1 && !isParagraph(blocks[at])) at++;
    const block = blocks[at];
    if (isParagraph(block)) blocks[at] = { ...block, content: [...list.map((drawing) => embedded(drawing)), ...block.content] };
  }
}
