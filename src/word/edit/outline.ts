// The headings of a document and what is under each: to show, to move as a whole, to put on another level. To delete or to copy
// a chapter, select it: `select(['body'], from, to)`. And moving paragraphs up and down.
import type { Op, Path, TextPosition } from '../../core/document/op.ts';
import { entryOf } from '../../core/entries.ts';
import { formatParagraphRanges, mapSelection, moveStretch, paragraphsIn, rangeOf, textOf, type TextEdit, type TextSelection } from '../../core/text/edit/index.ts';
import { blockStarts, isParagraph, textLength, type Paragraph } from '../../core/text/text.ts';
import { textBetween } from '../fields/survey.ts';
import type { WordDocument } from '../model.ts';
import { labelsOf, resolveParagraph } from '../resolve/index.ts';
import { selectedCells } from './cells.ts';
import { builtInStyle } from './context.ts';
import { moveRows } from './tables/rows.ts';
import { nothing } from './text.ts';
import { whole } from './whole.ts';

export interface Chapter {
  readonly level: number;                  // 1 to 9
  readonly text: string;                   // of its heading
  readonly label: string;                  // the number of that, or nothing
  readonly from: number;                   // where it begins in the body
  readonly to: number;                     // where the next one of its level or a higher one begins, or the body ends
}

// In the order of the text. Headings without text are none, nor are those in tables.
export function outlineOf(document: WordDocument): Chapter[] {
  const { body } = document, starts = blockStarts(body), labels = labelsOf(document, body).paragraphs, result: Chapter[] = [], ends: number[] = [];
  for (let index = body.blocks.length - 1; index >= 0; index--) {
    const block = body.blocks[index]!, level = isParagraph(block) ? levelOf(document, block) : undefined, from = starts[index]!;
    const text = level === undefined ? '' : textBetween(body, from, starts[index + 1]!).replace(/\s+/g, ' ').trim();
    if (level === undefined || !text) continue;
    ends.length = Math.max(ends.length, level + 1);
    const to = Math.min(textLength(body), ...ends.slice(1, level + 1).filter((end) => end !== undefined));
    result.push({ level, text, label: labels.get(index)?.text ?? '', from, to });
    ends[level] = from;
    ends.fill(from, level + 1);
  }
  return result.reverse();
}

function levelOf(document: WordDocument, { props }: Paragraph): number | undefined {
  const { outlineLevel = 9 } = resolveParagraph(document, props).props;
  return outlineLevel < 9 ? outlineLevel + 1 : undefined;
}

// The innermost chapter that a selection ends in.
export const chapterAt = (document: WordDocument, { focus: { path, offset } }: TextSelection): Chapter | undefined => {
  const at = path.length > 1 ? (path[1] as number) : offset;
  return path[0] === 'body' ? outlineOf(document).findLast(({ from, to }) => from <= at && (at < to || at === textLength(document.body))) : undefined;
};

// Puts a chapter with all that is in it before another one, or at the end of the body.
export const moveChapter = (document: WordDocument, selection: TextSelection, { from, to }: Chapter, before: Chapter | undefined): TextEdit =>
  move(document, selection, ['body'], from, to, before?.from ?? textLength(document.body));

// Headings a level up or down: those that are selected, or that of the chapter one is in; `within` with all chapters in them.
export function shiftHeadings(document: WordDocument, selection: TextSelection, by: -1 | 1, within = false): TextEdit {
  const all = outlineOf(document), { path, from, to } = rangeOf(document, selection), inside = path.length === 1 && path[0] === 'body';
  const touched = inside ? all.filter((chapter) => chapter.from < to && paragraphsEnd(document, chapter) > from) : [], here = chapterAt(document, selection), chosen = touched.length ? touched : here ? [here] : [];
  const those = all.filter((one) => chosen.some((chapter) => (within ? one.from >= chapter.from && one.from < chapter.to : one === chapter || one.from === chapter.from)));
  const made = new Map<string, Op>(), ops = those.flatMap(({ from, level }) => {
    const next = Math.min(9, Math.max(1, level + by));
    return next === level ? [] : formatParagraphRanges(document, [{ path: ['body'], from, to: from }], ({ paragraph: { props } }) => {
      if (!/^heading [1-9]$/i.test(entryOf(document.styles, props.style ?? '')?.name ?? '')) return { outlineLevel: next - 1 };
      const style = builtInStyle(document, `Heading${next}`);
      for (const op of style.ops) made.set(op.path.join('/'), op);
      return { style: style.id, outlineLevel: null };
    });
  });
  return { ops: ops.length ? [...made.values(), ...ops] : [], selection };
}
const paragraphsEnd = ({ body }: WordDocument, { from }: Chapter): number => [...paragraphsIn(body, from, from)][0]!.end;

// Alt+Shift+Up and Down: the selected paragraphs, or in a table its rows, change places with what is before or after them.
export function moveParagraphs(document: WordDocument, selection: TextSelection, direction: -1 | 1): TextEdit {
  const cells = selectedCells(document, selection);
  if (cells) return moveRows(document, selection, direction < 0 ? cells.rect.top - 1 : cells.rect.bottom + 1);
  const { path, from, to } = rangeOf(document, selection), text = textOf(document, path), starts = blockStarts(text), all = [...paragraphsIn(text, from, to)];
  const first = all[0]?.index, last = all.at(-1)?.index;
  if (first === undefined || last === undefined || (direction < 0 ? !first : last === text.blocks.length - 1)) return nothing(selection);
  return move(document, selection, path, starts[first]!, starts[last + 1]!, direction < 0 ? starts[first - 1]! : starts[last + 2]!);
}

function move(document: WordDocument, selection: TextSelection, path: Path, from: number, to: number, at: number): TextEdit {
  const moved = moveStretch(textOf(document, path), from, to, at);
  if (!moved) return nothing(selection);
  const ops = moved.deltas.map((delta): Op => ({ path, delta })), mapped = mapSelection(selection, ops, document);
  // What was in it goes along.
  const follow = (place: TextPosition, other: TextPosition): TextPosition => {
    const nested = place.path.length > path.length, offset = nested ? (place.path[path.length] as number) : place.offset;
    if (!path.every((key, i) => key === place.path[i]) || offset < from || offset >= to) return other;
    const now = moved.from + Math.min(offset - from, moved.length - 1);
    return nested ? { ...place, path: [...path, now, ...place.path.slice(path.length + 1)] } : { ...place, offset: now };
  };
  return whole(document, { ops, selection: { ...mapped, anchor: follow(selection.anchor, mapped.anchor), focus: follow(selection.focus, mapped.focus) } });
}
