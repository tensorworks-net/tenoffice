// Tables: making them, their rows, columns and cells, what they look like, sorting them. The commands on one that is selected do
// nothing if none is.
export { pasteRows } from '../clipboard/paste.ts';
export * from '../sort.ts';
export * from './insert.ts';
export { joinTables } from './join.ts';
export * from './look.ts';
export * from './merge.ts';
export { deleteColumns, deleteRows, insertColumns, insertRows, moveColumns, moveRows } from './rows.ts';
export * from './shift.ts';
