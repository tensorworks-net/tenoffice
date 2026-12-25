// Editing workbooks: `editWorkbook` makes an editor that several people can share.
import { Editor, type EditorOptions } from '../../core/edit/editor.ts';
import type { Workbook } from '../model.ts';
import { SharedWorkbook } from './shared.ts';

export const editWorkbook = <S = unknown>(workbook: Workbook, options: Omit<EditorOptions<Workbook>, 'shared'> = {}): Editor<Workbook, S> =>
  new Editor<Workbook, S>(workbook, { ...options, shared: (document, client) => new SharedWorkbook(document, client) });

export { SharedWorkbook };
