// What the groups of a scene are called for the structure of a document, see `Tag.id`: whoever paints a thing and whoever says what
// it is (core/access) have to come to the same name without having met. So it is that of the object in the document, which stays
// the same while others are edited, and also in a layout that keeps the pages an edit has not changed.
import { numberOf } from './memory.ts';

export const drawingTag = (drawing: object): string => `d${numberOf(drawing)}`;
export const paragraphTag = (paragraph: object): string => `p${numberOf(paragraph)}`;
export const tableTag = (table: object): string => `t${numberOf(table)}`;
export const rowTag = (table: object, row: number): string => `${tableTag(table)}.${row}`;
export const cellTag = (table: object, row: number, cell: number): string => `${rowTag(table, row)}.${cell}`;
export const noteTag = (note: object): string => `n${numberOf(note)}`;
