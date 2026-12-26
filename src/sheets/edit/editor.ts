// An editor for a workbook that several people can share. In a file of its own, for it brings in all that is only for several:
// whoever edits alone loads none of it (alone.ts).
import { applyAll } from '../../core/document/op.ts';
import { Editor, type EditorOptions } from '../../core/edit/editor.ts';
import type { Workbook } from '../model.ts';
import { repair } from './check.ts';
import { fromPlain, toPlain } from './plain.ts';
import { SharedWorkbook } from './shared.ts';

export const editWorkbook = <S = unknown>(workbook: Workbook, options: Omit<EditorOptions<Workbook>, 'shared'> = {}): Editor<Workbook, S> =>
  new Editor<Workbook, S>(applyAll(workbook, repair(workbook)), {
    ...options, shared: (document, replica) => new SharedWorkbook(document, replica),
  });

// What a room and its links have to know of workbooks (collab): `Room.open({ ...workbooks, storage, original })`.
export const workbooks = { edit: editWorkbook, toPlain, fromPlain };
