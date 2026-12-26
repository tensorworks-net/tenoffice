// Where a document is cut into the files of a book. Every one begins on a new page, and only one at a time is in the memory of
// whoever reads: some programs refuse files of more than 300 KB.
import { entryOf } from '../../core/entries.ts';
import { isParagraph, type Block, type RichText } from '../../core/text/text.ts';
import type { Table, WordDocument } from '../model.ts';
import { labelsOf, resolveParagraph, type TextLabels } from '../resolve/index.ts';

export interface Chapter {
  readonly text: RichText;
  readonly labels: TextLabels;             // the numbers of its lists and headings, which go on from the chapter before
}

const LONGEST = 150_000;                   // letters, of what has no headings
const DEEPEST = 2;                         // below that a heading is within a chapter

// At the headings of the highest level that there are at least two of, together with the ones above; or of those down to `level`.
export function chaptersOf(document: WordDocument, level?: number): Chapter[] {
  const { blocks } = document.body, levels = blocks.map((block) => levelOf(document, block)), labels = labelsOf(document, document.body);
  const wanted = level ?? [1, DEEPEST].find((each) => levels.filter((own) => own <= each).length > 1) ?? 0;
  const starts = [0];
  for (let i = 0, letters = 0, hasText = false; i < blocks.length; i++) {
    // A heading right after one that is above it stays with that.
    const isStart = levels[i]! <= wanted && hasText && !(i > starts.at(-1)! && levels[i - 1]! < levels[i]!);
    if (isStart || letters > LONGEST) { starts.push(i); letters = 0; }
    const own = lettersIn(blocks[i]!);
    letters += own;
    hasText ||= own > 0 || !isParagraph(blocks[i]!) || (blocks[i] as { readonly content: readonly unknown[] }).content.length > 0;
  }
  return starts.map((from, i) => { const to = starts[i + 1] ?? blocks.length; return { text: { blocks: blocks.slice(from, to) }, labels: within(labels, from, to) }; });
}

function levelOf(document: WordDocument, block: Block): number {
  if (!isParagraph(block) || (block.props.style === undefined && block.props.outlineLevel === undefined)) return Infinity;
  const { props, style } = resolveParagraph(document, block.props), name = style === undefined ? '' : entryOf(document.styles, style)?.name ?? '';
  if (!block.content.some(({ text }) => text?.trim())) return Infinity;
  const heading = /^heading ([1-6])$/i.exec(name)?.[1];
  return heading ? Number(heading) : props.outlineLevel !== undefined && props.outlineLevel < 9 && !/^toc/i.test(name) ? props.outlineLevel + 1 : Infinity;
}

function lettersIn(block: Block): number {
  if (isParagraph(block)) return block.content.reduce((sum, { text }) => sum + (text?.length ?? 1), 0);
  return block.type !== 'table' ? 0 : (block as unknown as Table).rows.reduce((sum, { cells }) => sum + cells.reduce((sum, { content }) => sum + content.blocks.reduce((sum, inner) => sum + lettersIn(inner), 0), 0), 0);
}

function within(labels: TextLabels, from: number, to: number): TextLabels {
  const moved = <T>(all: ReadonlyMap<number, T>): ReadonlyMap<number, T> => {
    const result = new Map<number, T>();
    for (let i = from; i < to; i++) { const found = all.get(i); if (found !== undefined) result.set(i - from, found); }
    return result;
  };
  return { paragraphs: moved(labels.paragraphs), fields: moved(labels.fields), tables: moved(labels.tables) };
}
