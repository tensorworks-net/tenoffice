// Editing workbooks: `editWorkbook` makes an editor that several people can share, and the commands say what to do. Each
// takes the workbook and what is selected, and gives operations and what is selected then; if it gives no operations,
// there is nothing to do or it cannot be done there.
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

export { SharedWorkbook };

// What a room and its links have to know of workbooks (collab): `Room.open({ ...workbooks, storage, original })`.
export const workbooks = { edit: editWorkbook, toPlain, fromPlain };

// For somebody alone, and much less to load: nothing that has to do with others is in it.
export { editWorkbookAlone } from './alone.ts';

// To do what a command says without an editor: `applyAll(workbook, insertLines(workbook, select(0, 'A3'), 'rows').ops)`.
export { applyAll };

// What holds in every workbook. Edits of several people can come to something else, and `repair` to what puts it right.
export { repair, validate } from './check.ts';

// ---- cells ----

export { isSheetSelection, select, type EditContext, type SheetCommand, type SheetSelection } from './selection.ts';
export { editableText, enterText, enterValue, toggleBoxes, type EnterOptions } from './enter.ts';
export { readFormula, toLocal } from './formulas.ts';
export { clear, type Clearing } from './clear.ts';
export { applyStyle, changeDecimals, commonFormat, formatCells, toggleFont, type FormatChange } from './formats.ts';
export { allBorders, outline, setBorders, type BorderChange } from './borders.ts';
export { hasMerges, mergeCells, unmergeCells } from './merges.ts';
export { linkAt, removeLinks, setLink } from './links.ts';

// ---- copying, moving, filling ----

export { copy, type CellClip } from './clip.ts';
export { visibleCells } from './visible.ts';
export { paste, type PasteOptions, type PasteWhat } from './paste.ts';
export { clipText, pasteText, type PasteTextOptions } from './exchange.ts'; // pages: clipboard/
export { moveCells, moveLines } from './move.ts';
export { addSums, sumFor, type SumOptions } from './sums.ts';
export { fill, fillExtent, fillSeries, fillTo, type FillOptions, type SeriesRule, type Side } from './fill.ts';
export type { HowToFill, SeriesOptions } from './series.ts';

// ---- rows, columns and sheets ----

export { deleteCells, deleteLines, insertCells, insertLines } from './structure.ts';
export { autofit, hideLines, setSize, showLines } from './sizes.ts';
export {
  addSubtotals, clearOutline, foldGroup, foldHere, groupLines, removeSubtotals, showLevels, type SubtotalFunction, type SubtotalOptions,
} from './outline.ts';
export {
  addSheet, deleteSheets, duplicateSheet, moveSheet, renameSheet, setTabColor, sheetNameProblem, showSheets,
  type SheetNameProblem,
} from './sheets.ts';
export {
  clearPageBreaks, freezePanes, isEditable, protectSheet, setPage, setPrintArea, setPrintTitles, setView, togglePageBreak,
} from './page.ts';

// ---- lists ----

export { hasHeader, regionOf, type Region } from './region.ts';
export { sortByColumn, sortCells, type SortKey, type SortOptions } from './sort.ts';
export {
  clearFilter, filterAt, filterByCell, filterChoices, filterColumn, reapplyFilter, toggleFilter, type FilterChoices, type FilterHere,
} from './filter.ts';
export { removeDuplicates, splitText, textToColumns, type DuplicateOptions, type FieldKind, type SplitOptions } from './lists.ts';
export { findCells, replaceInCells, type CellQuery, type FoundCell, type Replacement } from './find.ts';
export {
  convertToRange, createTable, renameTable, resizeTable, setTableStyle, setTotal, toggleHeader, toggleTotals, type NewTable,
} from './tables.ts';
export { tableAt, type TableTotal } from './table-cells.ts';

// ---- pivot tables ----

export {
  changePivot, createPivot, pivotAt, refreshAllPivots, refreshPivot, type PivotCommand, type PivotEditContext, type PivotHere,
  type PivotProblem,
} from '../pivots/edit.ts';
export type { NewPivot, PivotItemOf, PivotLevel, PivotMeasure, PivotSteps } from '../pivots/create.ts';
export { WORDS as PIVOT_WORDS, type PivotWords } from '../pivots/cells.ts';

// ---- what belongs to cells ----

export {
  addName, changeName, nameFormula, nameProblem, namesFromEdges, removeName, type NameProblem, type NewName,
} from './names.ts';
export {
  addCondition, changeCondition, clearConditions, conditionsAt, invalidCells, isValid, listOf, orderConditions, removeCondition,
  setValidation, validationsAt, validChoices, type ConditionHere, type NewCondition, type NewValidation,
} from './conditions.ts';
export { addComment, changeComment, removeComment, type NewComment } from './comments.ts';
export {
  addSparklines, anchorOf, editDrawings, insertChart, insertDrawings, removeSparklines, setAnchoring, type NewChart,
} from './drawings.ts';
