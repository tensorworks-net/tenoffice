// Pasting what has been copied here, or what a reader has made of HTML, RTF or whatever else is on the clipboard.
import { chain, type Op, type Path } from '../../../core/document/op.ts';
import {
  caret, edited, isCaret, lettersOf, omit, propsAt, putWords, rangeOf, textOf, type Insertion, type TextEdit, type TextSelection,
} from '../../../core/text/edit/index.ts';
import { sliceText, toDelta } from '../../../core/text/delta.ts';
import { minOf } from '../../../core/lists.ts';
import type { CharacterProps, ParagraphProps } from '../../../core/text/properties.ts';
import { isEmpty, isParagraph, textLength, type Block, type Inline, type Paragraph, type RichText } from '../../../core/text/text.ts';
import type { Table, TableCell, WordDocument } from '../../model.ts';
import { contentPath, isBlank, selectCells, selectedCells, type SelectedCells } from '../cells.ts';
import { controlsAt } from '../controls.ts';
import { listAt } from '../lists.ts';
import { mayHoldNotes, noteAround } from '../notes.ts';
import { takeRows } from '../tables/join.ts';
import { insertColumns, insertRows } from '../tables/rows.ts';
import { isPlain, nothing, paragraphAt, takePlaceholder, typeText } from '../text.ts';
import { insertFragment, whole } from '../whole.ts';
import { adapt } from './adapt.ts';
import { onlyNeeded, rewrite } from './content.ts';
import type { Fragment } from './copy.ts';

// keepLook     as it looked where it comes from: styles that are others here come along
// useStyles    what has a style of a name that there is here looks like that; other formatting stays
// merge        like the text around it, but for what is bold, italic or underlined, links, lists and tables
// text         nothing but the text
export type PasteMode = 'keepLook' | 'useStyles' | 'merge' | 'text';

// A fragment, or a text without any looks, which is as if it were typed.
export function paste(document: WordDocument, selection: TextSelection, fragment: Fragment | string, mode: PasteMode = 'useStyles'): TextEdit {
  if (typeof fragment === 'string') return typeText(document, selection, fragment);
  if (!fragment.words) return pasteAll(document, selection, fragment, mode);
  const { ops, selection: { focus } } = pasteWords(document, selection, fragment, mode);
  return { ops, selection: { anchor: focus, focus } };
}

// Words with the spaces they need there. They are selected afterwards.
export function pasteWords(document: WordDocument, selection: TextSelection, { words: _, ...fragment }: Fragment, mode: PasteMode): TextEdit {
  const { body } = fragment, [only] = body.blocks;
  // The prompt of a control goes first, for the spaces depend on what is there without it.
  return chain(document, selection, takePlaceholder, (document, selection) =>
    putWords(document, selection, isParagraph(only) ? lettersOf(only) : '', (document, selection, skip, keep) => pasteAll(document, selection, { ...fragment, body: sliceText(body, skip, skip + keep) }, mode)));
}

function pasteAll(document: WordDocument, selection: TextSelection, fragment: WordDocument, mode: PasteMode): TextEdit {
  const held = controlsAt(document, selection).at(-1);
  if (mode === 'text' || (held && isPlain(held))) return typeText(document, selection, plain(fragment.body));
  return chain(document, selection, takePlaceholder,
    (document, selection) => {
      const said = suited(selection.focus.path, fragment), { from, joined } = mode === 'keepLook' ? { from: said } : intoList(document, selection, said), { body, ops } = adapt(document, from, mode === 'keepLook', joined && { joined });
      if (!body.blocks.length) return nothing(selection);
      return chain(document, selection,
        () => ({ ops, selection }),
        (document, selection) => {
          const { path } = selection.focus, blank = isCaret(selection) && !paragraphAt(document, selection)?.paragraph.content.length, fitting = mode === 'merge' ? likeThere(document, selection, body) : body;
          const into = selectedCells(document, selection), cells = asCells(fitting);
          return (into && cells && intoCells(document, selection, into, cells)) ?? chain(document, selection, (document, selection) => insertFragment(document, selection, fitting), (document, selection) => likeLast(document, selection, blank, fitting));
        });
    });
}

// A document that has been read from HTML, RTF or the like, as something to paste: if it is a single paragraph, it joins
// the one that it goes into. So does the last one of several if what has been copied did not go up to its end, and the one that every
// text has after a table. Items of lists do not.
export function asFragment(document: WordDocument, isEnded = true): WordDocument {
  const { blocks } = document.body, last = blocks.at(-1), isAfterTable = blocks.at(-2)?.type === 'table' && isParagraph(last) && !last.content.length;
  return (blocks.length > 1 && isEnded && !isAfterTable) || !isParagraph(last) || last.open || last.props.list ? document : { ...document, body: { blocks: [...blocks.slice(0, -1), { ...last, open: true }] } };
}

// Items that are pasted into a list of their kind become items of that one, from the level that is there on.
function intoList(document: WordDocument, selection: TextSelection, from: WordDocument): { readonly from: WordDocument; readonly joined?: ReadonlyMap<string, string> } {
  const { path, from: offset } = rangeOf(document, selection), at = paragraphAt(document, caret(path, offset)), here = at && listAt(document, at.paragraph.props);
  if (!here) return { from };
  const items = from.body.blocks.flatMap((block) => (isParagraph(block) && block.props.list && listAt(from, block.props)?.kind === here.kind ? [block.props.list] : []));
  if (!items.length) return { from };
  const joined = new Map(items.map(({ id }) => [id, here.id])), by = here.level - minOf(items.map(({ level }) => level));
  const item = (block: Block): Block => {
    if (!isParagraph(block) || !block.props.list || !joined.has(block.props.list.id)) return block;
    const { list: { id, level }, ...props } = block.props as ParagraphProps & { readonly list: NonNullable<ParagraphProps['list']> };
    return { ...block, props: { ...omit(props, 'indentStart', 'indentFirst', 'indentStartChars', 'indentFirstChars'), list: { id, level: Math.min(8, level + by) } } };
  };
  return { from: { ...from, body: { blocks: from.body.blocks.map(item) } }, joined };
}

// An empty paragraph into which one goes that has no end of its own becomes like it: a heading stays one.
function likeLast(document: WordDocument, selection: TextSelection, isBlank: boolean, { blocks }: RichText): TextEdit {
  const last = blocks.at(-1), at = isBlank && isParagraph(last) && last.open && !isEmpty(last.props) ? paragraphAt(document, selection) : undefined;
  return { ops: at ? edited(selection.focus.path, [{ at: at.start, retain: at.end - at.start, paragraph: omit((last as Paragraph).props, 'section') }]) : [], selection };
}

// ---- text only ----

export const plain = ({ blocks }: RichText): string => blocks.flatMap((block, i): string[] => {
  if (isParagraph(block)) return [block.content.map(({ text }) => text ?? '').join('') + (block.open || i === blocks.length - 1 ? '' : '\n')];
  return block.type === 'table' ? (block as Table).rows.map(({ cells }) => `${cells.filter(({ props }) => props.merge !== 'continue').map(({ content }) => plain(content).replace(/\n/g, ' ')).join('\t')}\n`) : [];
}).join('');

// ---- where it goes ----

// Notes stand only in the body, sections only end there, and there are no comments on headers and comments.
export function allowedAt(path: Path, body: RichText): RichText {
  const inBody = path[0] === 'body', inText = inBody && path.length === 1;
  const strip = (within: RichText, top: boolean): RichText => rewrite(within, (value) => {
    const type = typeof value['type'] === 'string' ? value['type'] : '';
    if ((type === 'footnote' || type === 'endnote') && !mayHoldNotes(path)) return undefined;
    if (type.startsWith('comment') && !inBody) return undefined;
    if (type === 'noteMark' && !noteAround(path)) return undefined;
    return value['section'] !== undefined && !top ? omit(value, 'section') : value;
  }) as RichText;
  // Only the paragraphs of the body itself can end a section.
  return { blocks: body.blocks.map((block) => (inText && isParagraph(block) ? block : strip({ blocks: [block] }, false).blocks[0]!)) };
}

// With no more headers and comments than what is allowed there needs.
function suited(path: Path, fragment: WordDocument): WordDocument {
  const allowed = { ...fragment, body: allowedAt(path, fragment.body) };
  return path[0] === 'body' && path.length === 1 ? allowed : onlyNeeded(allowed);
}

// ---- like the text around it ----

const EMPHASIS = ['bold', 'boldComplex', 'italic', 'italicComplex', 'underline', 'strike', 'script', 'link'] as const satisfies readonly (keyof CharacterProps)[];

function likeThere(document: WordDocument, selection: TextSelection, body: RichText): RichText {
  const { path, from } = rangeOf(document, selection), around = propsAt(textOf(document, path), from), props = omit(paragraphAt(document, caret(path, from))?.paragraph.props ?? {}, 'section', 'formatChange', 'list');
  const character = (own: CharacterProps): CharacterProps => {
    const kept = Object.fromEntries(EMPHASIS.flatMap((key) => (own[key] === undefined ? [] : [[key, own[key]]])));
    return isEmpty(around) && isEmpty(kept) ? NONE : { ...around, ...kept };
  };
  const like = (paragraph: Paragraph, inTable: boolean): Paragraph => {
    const { list, indentStart, indentFirst } = paragraph.props, content = paragraph.content.map((inline): Inline => ({ ...inline, props: inline.embed ? inline.props : character(inline.props) }));
    const { mark: _, ...rest } = paragraph;
    return { ...rest, content, props: { ...(inTable ? {} : props), ...(list && { list, ...(indentStart !== undefined && { indentStart }), ...(indentFirst !== undefined && { indentFirst }) }) } };
  };
  const cells = (table: Table): Table => ({ ...table, rows: table.rows.map((row) => ({ ...row, cells: row.cells.map((cell) => ({ ...cell, content: texts(cell.content, true) })) })) });
  const texts = ({ blocks }: RichText, inTable: boolean): RichText => ({ blocks: blocks.map((block): Block => (isParagraph(block) ? like(block, inTable) : block.type === 'table' ? cells(block as Table) as Block : block)) });
  return texts(body, false);
}
const NONE: CharacterProps = Object.freeze({});

// ---- into the cells of a table ----

// If it is nothing but a table without merged cells, its cells.
function asCells({ blocks }: RichText): readonly (readonly TableCell[])[] | undefined {
  const [table, ...others] = blocks;
  if (table?.type !== 'table' || !others.every((block) => isParagraph(block) && !block.content.length) || others.length > 1) return undefined;
  const { rows } = table as Table, width = rows[0]!.cells.length;
  return rows.every(({ cells }) => cells.length === width && cells.every(({ props }) => !props.merge && (props.span ?? 1) === 1)) ? rows.map(({ cells }) => cells) : undefined;
}

// Puts cells over those that are there, from the selected one on, and adds rows and columns if there are not enough. If more
// are selected, it goes on from the start.
function intoCells(document: WordDocument, selection: TextSelection, { several, rect }: SelectedCells, cells: readonly (readonly TableCell[])[]): TextEdit | undefined {
  const height = Math.max(cells.length, several ? rect.bottom - rect.top : 0), width = Math.max(cells[0]!.length, several ? rect.right - rect.left : 0);
  const regular = (at: SelectedCells): boolean => at.grid.every((row) => row.length === at.width && row.every(({ span, rows }) => span === 1 && rows === 1));
  if (!regular(selectedCells(document, selection)!)) return undefined;
  const corner = (document: WordDocument, selection: TextSelection, row: number, column: number): TextSelection =>
    selectCells(document, selectedCells(document, selection)!.path, { top: row, bottom: row + 1, left: column, right: column + 1 }) ?? selection;
  const { path, table, width: columns } = selectedCells(document, selection)!, moreRows = rect.top + height - table.rows.length, moreColumns = rect.left + width - columns;
  return chain(document, selection,
    (document, selection) => (moreRows > 0 ? insertRows(document, corner(document, selection, table.rows.length - 1, 0), 'below', moreRows) : nothing(selection)),
    (document) => (moreColumns > 0 ? insertColumns(document, corner(document, caret(contentPath({ table: path, row: 0, cell: 0 }), 0), 0, columns - 1), 'after', moreColumns) : nothing(selection)),
    (document) => {
      const ops: Op[] = [];
      for (let row = 0; row < height; row++) {
        for (let column = 0; column < width; column++) {
          const { content } = cells[row % cells.length]![column % cells[0]!.length]!, at = contentPath({ table: path, row: rect.top + row, cell: rect.left + column }), old = textOf(document, at);
          if (isBlank(old) && isBlank(content)) continue;
          ops.push(...edited(at, [{ at: 0, delete: textLength(old) }, { at: 0, insert: ended(toDelta(content) as Insertion[]) }]));
        }
      }
      return whole(document, { ops, selection });
    },
    (document) => ({ ops: [], selection: selectCells(document, path, { top: rect.top, bottom: rect.top + height, left: rect.left, right: rect.left + width }) ?? selection }));
}

// The rows of a table that has been copied as new rows of the one with the selection.
export function pasteRows(document: WordDocument, selection: TextSelection, fragment: WordDocument, where: 'above' | 'below' = 'above', mode: Exclude<PasteMode, 'merge' | 'text'> = 'useStyles'): TextEdit {
  const cells = selectedCells(document, selection);
  if (!cells) return nothing(selection);
  const { path, rect } = cells, at = where === 'above' ? rect.top : rect.bottom, { body, ops } = adapt(document, suited(contentPath({ table: path, row: 0, cell: 0 }), fragment), mode === 'keepLook');
  const table = body.blocks.find((block) => block.type === 'table') as Table | undefined;
  // Not into the middle of a merged cell.
  if (!table || cells.grid[at]?.some(({ rows }) => rows === 0)) return nothing(selection);
  return chain(document, selection,
    () => ({ ops, selection }),
    (document) => whole(document, { ops: takeRows(document, path, cells.table, at, table), selection: caret(contentPath({ table: path, row: at, cell: 0 }), 0) }));
}

const ended = (items: Insertion[]): Insertion[] => (items.at(-1)?.insert === '\n' ? items : [...items, { insert: '\n' }]);

