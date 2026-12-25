// Typing: letters, breaks, Enter, objects, and pieces of other texts.
import { chain, type Path } from '../../document/op.ts';
import { equal } from '../../equal.ts';
import { mapOffset, patch, toDelta, type Patch } from '../delta.ts';
import type { CharacterProps, ParagraphProps } from '../properties.ts';
import { blockStarts, isParagraph, locate, textLength, type Block, type Embed, type Paragraph, type RichText } from '../text.ts';
import { deleteSelection, deletion } from './delete.ts';
import { anythingBefore } from './letters.ts';
import { deltaOf, edited, insertedLength, insertion, newMark, newParagraph, newText, omit, piecesIn, type Insertion, type Splice } from './pieces.ts';
import { blockAt, caret, isUnmarkedEnd, paragraphEnd, rangeOf, settle, textOf, type TextEdit, type TextSelection } from './selection.ts';

const NONE: CharacterProps = Object.freeze({});

// ---- which formatting ----

// What text typed at an offset looks like: like the letter before it, at the start of a paragraph like the one after it, in
// an empty paragraph like its mark. Objects do not count: what follows a footnote's number is not raised. A link does not
// go on past its ends; what is typed there looks like the text on the link's other side.
export function propsAt(text: RichText, offset: number): CharacterProps {
  const { index } = blockAt(text, offset), block = text.blocks[index];
  if (!isParagraph(block)) return NONE;
  const start = blockStarts(text)[index]!, end = blockStarts(text)[index + 1]!;
  const before = [...piecesIn(text, start, offset)].filter((piece) => piece.text !== undefined).reverse();
  const after = [...piecesIn(text, offset, end)].filter((piece) => piece.text !== undefined);
  const link = before[0]?.props.link, inside = link !== undefined && equal(link, after[0]?.props.link);
  const model = before[0] && !inside && link ? before.find(({ props }) => !props.link) ?? after.find(({ props }) => !props.link) : before[0] ?? after.find(({ props }) => !props.link);
  if (model) return newText(model.props);
  const beside = before[0] ?? after[0];
  // A link with no other text around it.
  return beside ? omit(newText(beside.props), 'link', 'style', 'underline', 'color') : newText(block.mark ?? NONE);
}

const propsFor = (text: RichText, from: number, to: number, pending: Patch<CharacterProps> | undefined): CharacterProps => {
  // What replaces a selection looks like its beginning.
  let props: CharacterProps | undefined;
  for (const piece of piecesIn(text, from, to)) if (piece.text !== undefined) { props = newText(piece.props); break; }
  return patch(props ?? propsAt(text, from), pending);
};

// ---- where ----

interface Spot {
  readonly path: Path;
  readonly text: RichText;
  readonly from: number;
  readonly to: number;
  readonly paragraph: Paragraph;           // that `from` is in
  readonly start: number;                  // of the paragraph
  readonly end: number;                    // where its mark is
  readonly props: CharacterProps;          // for new text
}

// Does something where the selection begins. If that is not in a paragraph, what is selected is deleted first, and a text
// that has no paragraph gets one.
const inParagraph = (document: unknown, selection: TextSelection, command: (spot: Spot) => TextEdit): TextEdit =>
  chain(document, selection, intoParagraph, (document, selection) => command(spotOf(document, selection)));

function intoParagraph(document: unknown, selection: TextSelection): TextEdit {
  const { path, from, to } = rangeOf(document, selection), text = textOf(document, path);
  if (from < to) return isParagraph(text.blocks[locate(text, from).index]) ? { ops: [], selection } : chain(document, selection, deleteSelection, intoParagraph);
  const at = settle(text, from);
  if (at !== undefined) {
    // Text that others' edits have left without a mark before a table gets one, if this is at its end.
    return { ops: at < textLength(text) && isUnmarkedEnd(text, at) ? edited(path, [{ at, insert: [newMark()] }]) : [], selection: at === selection.focus.offset ? selection : caret(path, at) };
  }
  const end = text.blocks.findLastIndex((block) => !block.type.endsWith('End')) + 1;
  return { ops: edited(path, [{ at: end, insert: [newMark()] }]), selection: caret(path, end) };
}

function spotOf(document: unknown, selection: TextSelection): Spot {
  const { path, from, to } = rangeOf(document, selection), text = textOf(document, path);
  const { index, offset } = locate(text, from);
  return { path, text, from, to, paragraph: text.blocks[index] as Paragraph, start: from - offset, end: paragraphEnd(text, index), props: propsFor(text, from, to, selection.pending) };
}

// `at` is where it goes in, if not where the selection begins but at the paragraph's start. The caret is where the selection
// began, with what has been put in before it.
function write({ path, text, from, to }: Spot, insert: readonly Insertion[], at = from, ...others: readonly Splice[]): TextEdit {
  if (!insert.length && from === to) return { ops: [], selection: caret(path, from) };
  const gone = deletion(text, from, to, insert.length > 0);
  const left = deltaOf(gone), place = mapOffset(left, from, -1)!, last = insert.at(-1);
  // At the end of a text without a last mark, what follows needs one more: that of the paragraph the caret is in then.
  const isLast = place === mapOffset(left, textLength(text), 1) && (isMark(last) || isBlock(last));
  return { ops: edited(path, [...gone, { at, insert: isLast ? [...insert, newMark()] : insert }, ...others]), selection: caret(path, place + insertedLength(insert)) };
}

// ---- commands ----

// Puts in text, in place of what is selected. Each \n begins another paragraph like the present one.
export const typeText = (document: unknown, selection: TextSelection, text: string): TextEdit => inParagraph(document, selection, (spot) => {
  const mark = markLike(spot.paragraph);
  return write(spot, text.replace(/\r\n?/g, '\n').split('\n').flatMap((line, i) => [...(i ? [mark] : []), ...(line ? [insertion(line, spot.props)] : [])]));
});

export const insertEmbed = (document: unknown, selection: TextSelection, embed: Embed, props?: CharacterProps): TextEdit => (embed.block
  ? insertFragment(document, selection, { blocks: [embed as Block] })
  : inParagraph(document, selection, (spot) => write(spot, [insertion(embed, props ?? spot.props)])));

// Enter: divides the paragraph. One that is begun at its end is like `next`, or else like the one before.
export const splitParagraph = (document: unknown, selection: TextSelection, next?: { readonly props: ParagraphProps; readonly mark?: CharacterProps }): TextEdit => inParagraph(document, selection, (spot) => {
  const { path, paragraph, from, to, start, end } = spot;
  const mark = markLike(paragraph);
  if (from === to && !anythingBefore(paragraph, from - start) && from < end) {
    // The paragraph moves down, with the markers at its start.
    return { ops: edited(path, [{ at: start, insert: [mark] }]), selection: caret(path, from + 1) };
  }
  if (from === to && from === end && !paragraph.open && !paragraph.props.section) {
    // A new one after it, which leaves this one as it is.
    const mark = next ? newMark(next.props, next.mark) : newMark(omit(newParagraph(paragraph.props), 'pageBreakBefore'), spot.props);
    return { ops: edited(path, [{ at: end + 1, insert: [mark] }]), selection: caret(path, end + 1) };
  }
  const second: Splice[] = paragraph.props.pageBreakBefore && !paragraph.open && to <= end ? [{ at: end, retain: 1, paragraph: { pageBreakBefore: null } }] : [];
  const { ops, selection: after } = write(spot, [mark], from, ...second);
  return { ops, selection: { ...after, ...(selection.pending && { pending: selection.pending }) } };
});

// Puts a text into another. Its first and last paragraph join the one that it goes into, the last one only if it is open.
export const insertFragment = (document: unknown, selection: TextSelection, fragment: RichText): TextEdit => inParagraph(document, selection, (spot) => {
  const { text, paragraph, from, start } = spot, insert = closed(fragment);
  const end = insert.findIndex((item) => isMark(item) || isBlock(item)); // of what joins the text before
  if (end < 0) return write(spot, insert);
  if (anythingBefore(paragraph, from - start)) {
    // The text before stays in a paragraph like its own.
    insert.splice(end, isMark(insert[end]) ? 1 : 0, markLike(paragraph));
    return write(spot, insert);
  }
  const tables = end === 0 && isBlock(insert[0]) && start > 0 && !isParagraph(text.blocks[locate(text, start - 1).index]);
  return write(spot, tables ? [newMark(), ...insert] : insert, start); // two tables stay two
});

const markLike = ({ props, mark }: Paragraph): Insertion => newMark(newParagraph(props), mark);
const isMark = (item: Insertion | undefined): boolean => item?.insert === '\n';
const isBlock = (item: Insertion | undefined): boolean => typeof item?.insert === 'object' && item.insert.block === true;

// A text as an edit, with no text before a table left without the mark that it needs there.
function closed(fragment: RichText): Insertion[] {
  const items: Insertion[] = [];
  for (const item of toDelta(fragment) as Insertion[]) {
    const last = items.at(-1);
    if (isBlock(item) && last && !isMark(last) && !isBlock(last)) items.push(newMark());
    items.push(item);
  }
  return items;
}
