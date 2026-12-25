// Copying. What is copied is a small document of its own: the selected text as its body, which ends open if the end of its
// last paragraph is not selected, and those styles, lists, pictures and comments that it needs. So whatever writes documents
// can write it, and whatever reads them can bring something to paste.
import { applyAll, type Path } from '../../../core/document/op.ts';
import { sliceText } from '../../../core/text/delta.ts';
import { isMarker, markersIn, omit, piecesIn, rangeOf, textOf, type TextEdit, type TextSelection } from '../../../core/text/edit/index.ts';
import { fromBase64, toBase64 } from '../../../core/base64.ts';
import { isParagraph, isRichText, type RichText } from '../../../core/text/text.ts';
import { createDocument } from '../../create.ts';
import type { Table, WordDocument } from '../../model.ts';
import { cellsIn, selectedCells, type SelectedCells } from '../cells.ts';
import { isHalf, repair } from '../check.ts';
import { acceptRevisions } from '../revisions.ts';
import { deleteSelection } from '../text.ts';
import { needsOf, pick } from './content.ts';

// Undefined if nothing is selected.
export function copy(document: WordDocument, selection: TextSelection): WordDocument | undefined {
  const cells = selectedCells(document, selection);
  if (cells?.several) return fragment(document, { blocks: [tableOf(cells)] });
  const { path, ...range } = rangeOf(document, selection);
  if (range.from === range.to) return undefined;
  const text = textOf(document, path), { from, to } = withFields(text, range.from, range.to), part = sliceText(text, from, to), last = part.blocks.at(-1);
  const whole = isParagraph(last) && last.open && part.blocks.length === 1 && !last.content.length;
  return whole ? undefined : fragment(document, part);
}

// Who selects all that a field shows means the field.
function withFields(text: RichText, from: number, to: number): { readonly from: number; readonly to: number } {
  const { start, end } = markersIn(text).pairs.find(({ start, end, embed }) => embed.type === 'fieldStart' && start < from && end >= to && !holds(text, start + 1, from) && !holds(text, to, end)) ?? {};
  return start === undefined ? { from, to } : { from: start, to: end! + 1 };
}
const holds = (text: RichText, from: number, to: number): boolean => [...piecesIn(text, from, to)].some(({ embed }) => !embed || !isMarker(embed));

export function cut(document: WordDocument, selection: TextSelection): { readonly fragment: WordDocument | undefined; readonly edit: TextEdit } {
  return { fragment: copy(document, selection), edit: deleteSelection(document, selection) };
}

// The rectangle that is selected, as a table.
function tableOf({ table, grid, rect }: SelectedCells): Table {
  const rows = new Map<number, number[]>();
  for (const { row, cell } of cellsIn({ grid, rect }, true)) rows.set(row, [...(rows.get(row) ?? []), cell]);
  const whole = rect.left === 0 && rect.right >= table.columns.length;
  return {
    ...table, columns: table.columns.slice(rect.left, rect.right),
    rows: [...rows].map(([row, cells]) => ({ props: whole ? table.rows[row]!.props : omit(table.rows[row]!.props, 'columnsBefore', 'columnsAfter', 'widthBefore', 'widthAfter'), cells: cells.map((cell) => table.rows[row]!.cells[cell]!) })),
  };
}

function fragment(document: WordDocument, body: RichText): WordDocument {
  const { kept: _, properties: _properties, ...rest } = document, all = { ...rest, body, properties: {} }, at = { path: ['body'] as Path, offset: 0 };
  // What has been deleted, though it is still there, is not copied.
  const accepted = applyAll(all, acceptRevisions(all, { anchor: at, focus: at }).ops);
  // Halves of pairs stay behind too. The end may well be open.
  const settled = applyAll(accepted, repair(accepted, isHalf)), needs = needsOf(settled, settled.body);
  const { styles, lists, listDefinitions, media, comments, headers } = settled;
  return {
    ...settled, styles: pick(styles, needs.styles), lists: pick(lists, needs.lists), listDefinitions: pick(listDefinitions, needs.definitions),
    media: pick(media, needs.media), comments: pick(comments, needs.comments), headers: pick(headers, needs.headers),
  };
}

// ---- for the clipboard ----

export const FRAGMENT_TYPE = 'application/x-tenoffice-word+json';

export const writeFragment = (fragment: WordDocument): string =>
  JSON.stringify({ tenoffice: 1, ...fragment, media: Object.fromEntries(Object.entries(fragment.media).map(([id, media]) => [id, { ...media, data: toBase64(media.data) }])) });

// Any page can put something on the clipboard that says it is of this type. Undefined if it is not.
export function readFragment(text: string): WordDocument | undefined {
  let value: Partial<WordDocument> & { readonly tenoffice?: number };
  try {
    value = JSON.parse(text) as typeof value;
  } catch {
    return undefined;
  }
  if (typeof value !== 'object' || value === null || value.tenoffice !== 1 || value.kind !== 'word' || !isRichText(value.body)) return undefined;
  const { tenoffice: _, kind: _kind, body, media = {}, ...rest } = value, base = createDocument('');
  const parts = Object.fromEntries(Object.entries(rest).filter(([key, part]) => key in base && typeof part === typeof base[key as keyof WordDocument] && part !== null));
  try {
    const document = createDocument(body, { ...parts, media: Object.fromEntries(Object.entries(media).map(([id, { data, ...file }]) => [id, { ...file, data: fromBase64(String(data)) }])) });
    repair(document); // it goes through all of it, and fails if it is not what it says
    return document;
  } catch {
    return undefined;
  }
}
