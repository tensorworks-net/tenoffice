// For the tests of editing: small documents, places in them by what stands there, and what became of them in words.
import { applyAll, get, type Path, type TextPosition } from '../../core/document/op.ts';
import { Editor } from '../../core/edit/editor.ts';
import { equal } from '../../core/equal.ts';
import { textsIn, type TextEdit, type TextSelection } from '../../core/text/edit/index.ts';
import { isParagraph, paragraph, plainText, richText, type Block, type Embed, type RichText } from '../../core/text/text.ts';
import { createDocument } from '../create.ts';
import type { CellProps, RowProps, Table, TableProps, WordDocument } from '../model.ts';
import { fits } from './fits.ts';

export const document = (content: string | readonly Block[], parts: Partial<Omit<WordDocument, 'kind' | 'body'>> = {}): WordDocument =>
  createDocument(typeof content === 'string' ? content : [...content, ...(isParagraph(content.at(-1)) ? [] : [paragraph('')])], parts);

type CellSource = string | { readonly text?: string; readonly blocks?: readonly Block[]; readonly props?: CellProps };
type RowSource = readonly CellSource[] | { readonly cells: readonly CellSource[]; readonly props: RowProps };

// A table of what its cells say.
export function table(rows: readonly RowSource[], props: TableProps = {}, columns?: readonly number[]): Table {
  const made = rows.map((row) => {
    const { cells, props = {} } = 'cells' in row ? row : { cells: row };
    return { props, cells: cells.map((cell) => (typeof cell === 'string' ? { props: {}, content: richText(cell) } : { props: cell.props ?? {}, content: richText(cell.blocks ?? cell.text ?? '') })) };
  });
  const width = Math.max(...made.map(({ cells }) => cells.reduce((sum, { props }) => sum + (props.span ?? 1), 0)));
  return { type: 'table', block: true, props, columns: columns ?? Array<number>(width).fill(100), rows: made };
}

// ---- where ----

const SIGNS = /[[\]|]/g;

// The place of a sign in a piece of text that occurs in the document: 'b|c' is between b and c.
function placeOf(document: WordDocument, notation: string, sign: string): TextPosition {
  const wanted = notation.replace(SIGNS, ''), into = notation.replace(new RegExp(`(?!\\${sign})[[\\]|]`, 'g'), '').indexOf(sign);
  for (const { path, text } of textsIn(document)) {
    if (path[0] === 'styles') continue;
    const at = plainText(text, () => '\ufffc').indexOf(wanted);
    if (at >= 0) return { path, offset: at + into };
  }
  throw new Error(`Nowhere: ${notation}`);
}

// 'a|b' a caret, 'a[b]c' a selection, 'a[b', 'c]d' one from here to there.
export function at(document: WordDocument, notation: string, end = notation): TextSelection {
  if (notation.includes('|')) {
    const place = placeOf(document, notation, '|');
    return { anchor: place, focus: place };
  }
  return { anchor: placeOf(document, notation, '['), focus: placeOf(document, end, ']') };
}

// ---- what became of it ----

// Paragraphs as lines, tables in brackets: 'a\n[b|c / d|e]\nf'. Other objects by the first letters of their type.
export const shown = (value: WordDocument | RichText): string => ('blocks' in value ? value : value.body).blocks.map((block) => {
  if (isParagraph(block)) return plainText({ blocks: [block] }, sign) + (block.open ? '…' : '');
  return block.type === 'table' ? `[${(block as Table).rows.map((row) => row.cells.map(cellShown).join('|')).join(' / ')}]` : sign(block);
}).join('\n');

const sign = ({ type }: Embed): string => `<${type}>`;
const cellShown = ({ props, content }: Table['rows'][number]['cells'][number]): string =>
  (props.merge === 'continue' ? '^' : '') + shown(content).replaceAll('\n', '¶') + (props.span && props.span > 1 ? `~${props.span}` : '');

export interface Done {
  readonly document: WordDocument;
  readonly selection: TextSelection;
  readonly text: string;
}
// A command carried out, and by an editor too: what it does is never refused there, and comes to the same.
export function done(document: WordDocument, { ops, selection }: TextEdit): Done {
  const after = applyAll(document, ops), editor = new Editor<WordDocument, TextSelection>(document, { fits });
  editor.apply(ops);
  if (!equal(editor.document, after)) throw new Error('An editor makes something else of it');
  return { document: after, selection, text: shown(after) };
}

// Where a caret is, as '|' in the text around it.
export function caretIn(document: WordDocument, { focus: { path, offset } }: TextSelection): string {
  const text = plainText(get(document, path) as RichText, ({ block }) => (block ? '\n' : '\ufffc'));
  const from = text.lastIndexOf('\n', offset - 1) + 1, to = text.indexOf('\n', offset);
  return `${text.slice(from, offset)}|${text.slice(offset, to < 0 ? undefined : to)}`;
}

export const tableIn = (document: WordDocument, path: Path = ['body']): Table =>
  (get(document, path) as RichText).blocks.find((block) => block.type === 'table') as Table;
