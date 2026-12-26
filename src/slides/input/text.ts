// What a browser says that somebody wants (core/text/edit/input), as commands on the text of a slide. In a list, a table and a
// diagram some keys mean something of their own.
import { chain, type Edit } from '../../core/document/op.ts';
import { insertRows } from '../../core/drawing/edit/table.ts';
import {
  anythingBefore, blockAt, caret, deleteBackward, deleteForward, deleteSelection, isCaret, isUnmarkedEnd, rangeOf, selectAll, selectGap, splitParagraph, textOf, typeText,
  type TextContext, type TextEdit, type TextSelection,
} from '../../core/text/edit/index.ts';
import type { Input, Toggled } from '../../core/text/edit/input/index.ts';
import type { Bullet, CharacterProps } from '../../core/text/properties.ts';
import { blockStarts, isParagraph, LINE_BREAK, type Paragraph } from '../../core/text/text.ts';
import { ownerOf, TEXT, textsOfCells } from '../edit/context.ts';
import { clearFormatting, formatParagraphs, formatText, indent, toggleBullets, toggleText } from '../edit/text.ts';
import type { Presentation } from '../model.ts';
import { areCells, cellBeside, cellsOf, textOfCells } from './selection.ts';

export type Diagrams = typeof import('./diagram.ts');
type TextStep = (document: Presentation, selection: TextSelection) => TextEdit;

const TOGGLED: Readonly<Record<Toggled, CharacterProps>> = {
  bold: { bold: true }, italic: { italic: true }, underline: { underline: 'single' }, strike: { strike: 'single' }, superscript: { script: 'super' }, subscript: { script: 'sub' },
};
const LISTS: Readonly<Record<'bullet' | 'number', Bullet | undefined>> = { bullet: undefined, number: { type: 'number', scheme: 'arabicPeriod' } };

// What only formats, for text and, with the `context` of all that is written in them, for drawings. Undefined: it is something else.
export function format(document: Presentation, selection: TextSelection, input: Input, context: TextContext<Presentation>): TextEdit | undefined {
  switch (input.does) {
    case 'toggle': return toggleText(document, selection, TOGGLED[input.what], context);
    case 'align': return formatParagraphs(document, selection, { align: input.to }, context);
    case 'list': return toggleBullets(document, selection, LISTS[input.kind], context);
    case 'indent': return indent(document, selection, input.direction, context);
    case 'clear': return clearFormatting(document, selection, context);
    case 'link': return formatText(document, selection, { link: input.value ? { url: input.value } : null }, context);
    case 'font': return formatText(document, selection, { font: { latin: input.value } }, context);
    default: return undefined;
  }
}

// Undefined for what is not up to this: undo and redo are the editor's, what is pasted comes from the event. Where a line ends is known
// to the layout; without it, deleting up to there takes all of the paragraph.
export function doInput(document: Presentation, selection: TextSelection, input: Input, context = TEXT, diagrams?: Diagrams): TextEdit | undefined {
  switch (input.does) {
    case 'enter': return areCells(selection) ? undefined : enter(document, selection, diagrams);
    case 'lineBreak': return write(document, selection, LINE_BREAK);
    case 'cut': return empty(document, selection);
    case 'delete': {
      if (input.unit === 'selection' || !isCaret(selection)) return empty(document, selection);
      const unit = input.unit === 'line' ? 'paragraph' : input.unit;
      if (input.direction > 0) return deleteForward(document, selection, unit);
      return atStart(document, selection) ? backspaceAtStart(document, selection, context, diagrams) : deleteBackward(document, selection, unit);
    }
    default: return format(document, selection, input, context);
  }
}

// ---- writing ----

// What is selected goes, with the space that would be left over between words. Of several cells only what is in them does.
export function empty(document: Presentation, selection: TextSelection): TextEdit {
  const cells = areCells(selection) ? cellsOf(document, selection) : undefined;
  if (!cells) return deleteSelection(document, selectGap(document, selection));
  const { ops } = chain<Presentation, TextSelection>(document, selection, ...textsOfCells(document, cells).map((path): TextStep => (document) => deleteSelection(document, selectAll(document, caret(path, 0)))));
  return { ops, selection };
}

// With several cells selected, in place of what is in the first of them.
export function write(document: Presentation, selection: TextSelection, text: string): TextEdit {
  const cells = areCells(selection) ? cellsOf(document, selection) : undefined, [first] = cells ? textsOfCells(document, cells) : [];
  return typeText(document, first ? selectAll(document, caret(first, 0)) : selection, text);
}

const isInDiagram = (document: Presentation, { focus: { path } }: TextSelection): boolean => ownerOf(document, path)?.drawing.type === 'diagram';

// In a diagram, what is after the caret becomes a point of its own.
function enter(document: Presentation, selection: TextSelection, diagrams: Diagrams | undefined): TextEdit {
  if (!diagrams || !isInDiagram(document, selection)) return splitParagraph(document, selection);
  return chain<Presentation, TextSelection>(document, selection, deleteSelection, (document, { focus }) => diagrams.splitPoint(document, focus));
}

function paragraphAt(document: Presentation, { focus: { path, offset } }: TextSelection): { readonly paragraph: Paragraph; readonly index: number; readonly start: number } | undefined {
  const text = textOf(document, path), { index } = blockAt(text, offset), paragraph = text.blocks[index];
  return isParagraph(paragraph) ? { paragraph, index, start: blockStarts(text)[index]! } : undefined;
}
function atStart(document: Presentation, selection: TextSelection): boolean {
  const at = paragraphAt(document, selection);
  return at !== undefined && isCaret(selection) && !anythingBefore(at.paragraph, selection.focus.offset - at.start) && !(at.paragraph.content.length && isUnmarkedEnd(textOf(document, selection.focus.path), selection.focus.offset));
}
const bulletAt = (document: Presentation, selection: TextSelection, context: TextContext<Presentation>): Bullet | undefined => {
  const at = paragraphAt(document, selection), { bullet } = at ? context.paragraph(document, selection.focus.path, at.paragraph) : {};
  return bullet?.type && bullet.type !== 'none' ? bullet : undefined;
};

// It takes away the bullet first, and joins the paragraph to the one before then.
function backspaceAtStart(document: Presentation, selection: TextSelection, context: TextContext<Presentation>, diagrams: Diagrams | undefined): TextEdit {
  if (isInDiagram(document, selection)) return diagrams?.joinPoint(document, selection.focus) ?? { ops: [], selection };
  const bullet = bulletAt(document, selection, context);
  return bullet ? toggleBullets(document, selection, bullet, context) : deleteBackward(document, selection);
}

// ---- Tab ----

// In a table to the next cell, with a new row after the last one; in a list, and with several paragraphs selected, deeper or higher;
// elsewhere a tab.
export function tab(document: Presentation, selection: TextSelection, back: boolean, context = TEXT, diagrams?: Diagrams): TextEdit {
  const cells = cellsOf(document, selection), { path } = selection.focus;
  if (cells) {
    const next = cellBeside(document, selection, back ? -1 : 1);
    if (next) return { ops: [], selection: selectAll(document, next) };
    if (back) return { ops: [], selection };
    const { ops, selection: { anchor } } = insertRows(document, { anchor: cells.focus, focus: cells.focus }, 'below');
    return { ops, selection: caret([...anchor.path.slice(0, -1), 0, 'text'], 0) };
  }
  if (diagrams && isInDiagram(document, selection)) {
    const { ops } = (back ? diagrams.promote : diagrams.demote)(document, diagrams.selectPoints(path.slice(0, -4), path.at(-2) as number));
    return { ops, selection };
  }
  const { from, to } = rangeOf(document, selection), text = textOf(document, path), isOver = blockAt(text, from).index !== blockAt(text, to).index;
  const level = paragraphAt(document, selection)?.paragraph.props.level ?? 0, isAtStart = atStart(document, selection);
  if (isOver || (isAtStart && (level > 0 || bulletAt(document, selection, context)))) return indent(document, selection, back ? -1 : 1, context);
  return back ? { ops: [], selection } : typeText(document, selection, '\t');
}
