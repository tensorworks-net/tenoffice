// What the groups of a scene are called for the structure of a document, see `Tag.id`: whoever paints a thing and whoever says what
// it is (core/access) have to come to the same name without having met. So it is that of the object in the document, which stays
// the same while others are edited, and also in a layout that keeps the pages an edit has not changed.
import { numberOf } from './memory.ts';

// A drawing is often painted from a copy, with what it inherits laid in. The copy is called what the original is. So is a long
// table with an edited row, of which a layout keeps the pages before and after that row.
const originals = new WeakMap<object, object>();
export function copied<T extends object>(copy: T, original: T): T {
  if (copy !== original) originals.set(copy, originals.get(original) ?? original);
  return copy;
}
export const drawingTag = (drawing: object): string => `d${numberOf(originals.get(drawing) ?? drawing)}`;
// In a diagram without saved shapes each layout creates its own paragraphs.
// Identify them by their place in the drawing, shared by paint and accessibility.
const inDiagrams = new WeakMap<object, string>();
export function diagramParagraphs(diagram: object, shape: number, blocks: readonly object[]): void {
  const prefix = `${drawingTag(diagram)}.${shape}`;
  for (const [i, block] of blocks.entries()) inDiagrams.set(block, `${prefix}.${i}`);
}
export const paragraphTag = (paragraph: object): string => inDiagrams.get(paragraph) ?? `p${numberOf(paragraph)}`;
export const tableTag = (table: object): string => `t${numberOf(originals.get(table) ?? table)}`;
export const rowTag = (table: object, row: number): string => `${tableTag(table)}.${row}`;
export const cellTag = (table: object, row: number, cell: number): string => `${rowTag(table, row)}.${cell}`;
export const noteTag = (note: object): string => `n${numberOf(note)}`;
