// Pictures of a page that is pasted into cells: each hangs on the cell that it was in, and its row becomes as high as it is.
import { applyAll } from '../../../core/document/op.ts';
import { addMedia } from '../../../core/drawing/edit/media.ts';
import { Draft } from '../../../core/drawing/edit/draft.ts';
import { newNumber } from '../../../core/drawing/edit/ids.ts';
import { entryOf } from '../../../core/entries.ts';
import type { SheetDrawing, Workbook } from '../../model.ts';
import { cellName, parseCell } from '../../refs.ts';
import { LineEdits } from '../lines.ts';
import { selected, type SheetCommand } from '../selection.ts';

// After the cells of the source, which begin at A1, have been pasted by `command`.
export function withPictures(workbook: Workbook, command: SheetCommand, { sheets: [source], media }: Workbook): SheetCommand {
  const pictures = source?.drawings ?? [];
  if (!pictures.length) return command;
  const draft = new Draft(applyAll(workbook, command.ops)), { index, sheet, ranges } = selected(draft.document, command.selection), { top, left } = ranges[0]!, heights = new LineEdits('rows');
  const placed = pictures.flatMap((picture): SheetDrawing[] => {
    const { anchor, drawing } = picture, at = 'from' in anchor && parseCell(anchor.from.cell);
    if (!at || drawing.type !== 'picture') return [];
    const row = top + at.row, height = source!.grid.row(at.row)?.height, id = newNumber(), file = drawing.image.media === undefined ? undefined : entryOf(media, drawing.image.media);
    if (height && height > (sheet.grid.row(row)?.height ?? 0)) heights.add(row, 1, { height, custom: true });
    return [{
      ...picture, anchor: { ...anchor, from: { ...anchor.from, cell: cellName(row, left + at.column) } },
      drawing: { ...drawing, id, name: `Picture ${id}`, image: { ...drawing.image, ...(file && { media: addMedia(draft, file) }) } },
    }];
  });
  draft.add(heights.ops(index));
  const { drawings } = draft.document.sheets[index]!, path = ['sheets', index, 'drawings'];
  if (drawings) draft.add([{ path, at: drawings.length, remove: 0, insert: placed }]); else draft.set(path, placed);
  return { ops: [...command.ops, ...draft.ops], selection: command.selection };
}
