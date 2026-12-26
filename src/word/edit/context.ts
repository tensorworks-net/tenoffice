// What Word's styles make of text, for the commands that all applications share.
import { get, type Op, type Path } from '../../core/document/op.ts';
import { entryOf } from '../../core/entries.ts';
import { fontOfText } from '../../core/chart/paint/texts.ts';
import { equal } from '../../core/equal.ts';
import { isRichText } from '../../core/text/text.ts';
import type { CharacterProps } from '../../core/text/properties.ts';
import type { TextContext } from '../../core/text/edit/index.ts';
import { BUILT_IN_STYLES } from '../built-in.ts';
import type { Style, Table, WordDocument } from '../model.ts';
import { resolveCharacter } from '../resolve/character.ts';
import { resolveParagraph, type Place } from '../resolve/paragraph.ts';
import { styleSheet } from '../resolve/styles.ts';
import { resolveTable } from '../resolve/table.ts';
import { rangesOf } from './cells.ts';

// What the paragraphs of a text have from the tables around it.
export function placeAt(document: WordDocument, path: Path): Place | undefined {
  let place: Place | undefined;
  for (let i = 0; i + 4 < path.length; i++) {
    if (path[i + 1] !== 'rows' || path[i + 3] !== 'cells') continue;
    const table = get(document, path.slice(0, i + 1)) as Table | undefined;
    if (table?.type === 'table') place = resolveTable(document, table, place).rows[path[i + 2] as number]?.cells[path[i + 4] as number]?.place;
  }
  return place;
}

// The titles and labels of charts know nothing of the document's styles: they look as the chart says.
function fontInChart(document: WordDocument, path: Path): CharacterProps | undefined {
  const text = path.includes('chart') ? get(document, path) : undefined;
  return isRichText(text) ? fontOfText(text) : undefined;
}

export const WORD: TextContext<WordDocument> = {
  ranges: rangesOf,
  paragraph: (document, path, paragraph) => (path.includes('chart') ? { align: 'center', ...paragraph.props } : resolveParagraph(document, paragraph.props, placeAt(document, path)).props),
  character: (document, path, paragraph, props) => (path.includes('chart') ? { ...fontInChart(document, path), ...props }
    : resolveCharacter(document, props, resolveParagraph(document, paragraph.props, placeAt(document, path)))),
};

export const defaultStyle = (document: WordDocument): string | undefined => styleSheet(document).paragraphStyle;

// A style that Word brings along, by its id there. A document may have it under another id, but the name is the same. If it
// does not have it, `ops` puts it in, with those it is based on.
export function builtInStyle(document: WordDocument, id: string): { readonly id: string; readonly ops: readonly Op[] } {
  const wanted = entryOf(BUILT_IN_STYLES, id);
  if (!wanted) return { id, ops: [] };
  const name = wanted.name.toLowerCase();
  const known = Object.keys(document.styles).find((key) => entryOf(document.styles, key)!.name.toLowerCase() === name && entryOf(document.styles, key)!.type === wanted.type);
  if (known !== undefined) return { id: known, ops: [] };
  const ops: Op[] = [], style: { -readonly [K in keyof Style]: Style[K] } = { ...wanted };
  const free = Object.hasOwn(document.styles, id) ? `${id}1` : id;
  for (const key of ['basedOn', 'next'] as const) {
    if (style[key] === undefined || style[key] === id) continue;
    const other = builtInStyle(document, style[key]);
    style[key] = other.id;
    for (const op of other.ops) if (!ops.some((known) => equal(known, op))) ops.push(op);
  }
  if (style.linked !== undefined) {
    const linked = entryOf(BUILT_IN_STYLES, style.linked);
    if (linked && !(Object.hasOwn(document.styles, style.linked))) ops.push({ path: ['styles', style.linked], set: { ...linked, linked: free } });
    else delete style.linked;
  }
  return { id: free, ops: [...ops, { path: ['styles', free], set: style }] };
}
