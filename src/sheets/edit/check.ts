// What holds in every workbook, and how to make it so again. Commands keep to it; what several people did at once may not
// add up to it, nor do all files.
import type { Op, Path } from '../../core/document/op.ts';
import { faultsOfChart, repairChart } from '../../core/chart/edit/check.ts';
import { faultsOfDiagram, repairDiagram } from '../../core/drawing/edit/diagram/check.ts';
import { Draft } from '../../core/drawing/edit/draft.ts';
import type { Drawing } from '../../core/drawing/model.ts';
import { createSheet, sheetName } from '../create.ts';
import type { CellRange } from '../grid.ts';
import type { Cell, CellComment, Sheet, Workbook } from '../model.ts';
import { cellName, contains, intersection, parseRange, parseRanges, rangeName, sameName } from '../refs.ts';
import { renameInFormula } from '../shift.ts';
import { cutConditions, meets, replaceItems, setRanges, type Conditional } from './attached.ts';
import { apart, cutOut, meeting } from './ranges.ts';
import { heightOf, isIn, isOneCell, putCells, widthOf, type CellChange } from './selection.ts';
import { withRows } from './structure.ts';
import { followTables, freeTableName, rewriteFormulas, tablesOf } from './table-cells.ts';
import { withoutTable } from './tables.ts';
import { unfiltered } from './visible.ts';

// ---- what is wrong ----

export function* validate(workbook: Workbook): Generator<string> {
  const { sheets } = workbook;
  if (!sheets.some(isVisible)) yield 'no sheet can be seen';
  for (const i of again(sheets.map(({ id }) => id))) yield `two sheets have the id ${sheets[i]!.id}`;
  for (const i of again(sheets.map(({ name }) => name.toLowerCase()))) yield `two sheets are called ${sheets[i]!.name}`;
  const { homeless, taken } = namesOf(workbook);
  for (const { name } of homeless) yield `${name} belongs to no sheet`;
  for (const { name } of taken) yield `two things are called ${name}`;
  for (const [index, sheet] of sheets.entries()) for (const fault of faultsOfSheet(workbook, index)) yield `${sheet.name}: ${fault}`;
}

function* faultsOfSheet(workbook: Workbook, index: number): Generator<string> {
  const sheet = workbook.sheets[index]!, { merges = [], tables = [], links = [], comments = [], drawings = [], filter } = sheet;
  for (const i of wrongMerges(sheet)) yield `${merges[i]} cannot be merged`;
  for (const i of wrongTables(sheet)) yield `the table ${tables[i]!.name} cannot be at ${tables[i]!.range}`;
  for (const { table, range, data } of tablesOf(sheet)) {
    const { name, columns, filter: own } = table;
    if (columns.length !== widthOf(range)) yield `the table ${name} at ${table.range} has ${columns.length} columns`;
    if (again(columns.map((column) => column.name.toLowerCase())).length) yield `two columns of ${name} have the same name`;
    if (data.bottom < data.top) yield `the table ${name} has no rows`;
    if (own && !isInside(own.range, range)) yield `the table ${name} at ${table.range} is filtered at ${own.range}`;
    if (filter && meets(filter.range, range)) yield `${filter.range} is filtered over the table ${name}`;
  }
  if (followTables(workbook, index).length) yield 'a table has other names or totals than its cells say';
  for (const key of CONDITIONAL) {
    for (const { ranges } of sheet[key] ?? []) if (overlap(parseRanges(ranges))) yield `${ranges} are twice in one of the ${key}`;
  }
  for (const { item } of doubleValidations(sheet)) yield `a cell of ${sheet.validations![item]!.ranges} has two validations`;
  for (const { item } of doubleLinks(sheet)) yield `a cell of ${links[item]!.range} has two links`;
  for (const { comment, thread } of strayComments(comments)) {
    yield thread ? `${comment.cell} has two comments` : `an answer to nothing at ${comment.cell}`;
  }
  for (const [row, column] of wrongArrays(sheet)) yield `the formula in ${cellName(row, column)} fills cells that it cannot fill`;
  for (const [i, { drawing }] of drawings.entries()) for (const fault of faultsOfDrawing(drawing)) yield `the drawing ${i} ${fault}`;
}

function* faultsOfDrawing(drawing: Drawing): Generator<string> {
  if (drawing.type === 'chart') yield* faultsOfChart(drawing.chart);
  if (drawing.type === 'diagram') yield* faultsOfDiagram(drawing);
  if (drawing.type === 'group') for (const child of drawing.children) yield* faultsOfDrawing(child);
}

const CONDITIONAL: readonly Conditional[] = ['conditions', 'validations'];

const isVisible = ({ state = 'visible' }: Pick<Sheet, 'state'>): boolean => state === 'visible';
const isInside = (text: string, range: CellRange): boolean => {
  const own = parseRange(text);
  return own !== undefined && contains(range, own);
};

// Which ones of a list have been in it before.
function again(list: readonly string[]): number[] {
  const seen = new Set<string>();
  return list.flatMap((item, i) => {
    if (seen.has(item)) return [i];
    seen.add(item);
    return [];
  });
}

// Whether two of some ranges share cells.
const overlap = (ranges: readonly CellRange[]): boolean => ranges.length > 1 && meeting(ranges, ranges).some((found) => found.length > 1);

// Which ranges cannot stay, for they cannot be read or an earlier one that stays has some of their cells.
function late(texts: readonly string[], isWrong: (range: CellRange) => boolean = () => false): number[] {
  const ranges = texts.map(parseRange), there = ranges.flatMap((range, i) => (range ? [{ range, i }] : []));
  const areas = there.map(({ range }) => range), gone = new Set(ranges.flatMap((range, i) => (range && !isWrong(range) ? [] : [i])));
  for (const [k, found] of meeting(areas, areas).entries()) {
    const { i } = there[k]!;
    if (found.some((other) => there[other]!.i < i && !gone.has(there[other]!.i))) gone.add(i);
  }
  return [...gone].sort((a, b) => a - b);
}

const wrongTables = ({ tables = [] }: Sheet): number[] => (tables.length ? late(tables.map(({ range }) => range)) : []);

// One cell is not merged, nor are those of tables.
function wrongMerges(sheet: Sheet): number[] {
  const { merges = [] } = sheet;
  if (!merges.length) return [];
  const tables = tablesOf(sheet).map(({ range }) => range);
  return late(merges, (range) => isOneCell(range) || tables.some((table) => intersection(table, range) !== undefined));
}

// Names of cells and tables are one kind. Tables come first, for more would have to change with them; what a sheet has for
// itself can have the name of something else, but not of a table.
interface Taken {
  readonly name: string;
  readonly item: number;
  readonly sheet?: number;                 // the index of that whose table has the name
}
function namesOf({ sheets, names }: Workbook): { readonly homeless: readonly Taken[]; readonly taken: readonly Taken[] } {
  const seen = new Set<string>(), taken: Taken[] = [], ids = new Set(sheets.map(({ id }) => id));
  const homeless = names.flatMap((name, item) => (name.sheet !== undefined && !ids.has(name.sheet) ? [{ name: name.name, item }] : []));
  const take = (it: Taken, scope = ''): void => {
    const own = `${scope} ${it.name.toLowerCase()}`;
    if (seen.has(own) || seen.has(`table ${it.name.toLowerCase()}`)) taken.push(it);
    else seen.add(own);
  };
  for (const [index, { tables = [] }] of sheets.entries()) {
    for (const [item, { name }] of tables.entries()) take({ name, item, sheet: index }, 'table');
  }
  for (const [item, { name, sheet }] of names.entries()) {
    if (sheet === undefined || ids.has(sheet)) take({ name, item }, `of ${sheet ?? ''}`);
  }
  return { homeless, taken };
}

// The later ones of validations that share cells with others, with the cells that these have.
interface Double { readonly item: number; readonly holes: readonly CellRange[] }
function doubleValidations({ validations = [] }: Sheet): Double[] {
  const parts = validations.flatMap(({ ranges }, item) => parseRanges(ranges).map((range) => ({ item, range })));
  return doubles(parts, (other, item) => other < item);
}
// Of links the last one counts.
const doubleLinks = ({ links = [] }: Sheet): Double[] => doubles(links.flatMap(({ range: text }, item) => {
  const range = parseRange(text);
  return range ? [{ item, range }] : [];
}), (other, item) => other > item);

interface Part { readonly item: number; readonly range: CellRange }
function doubles(parts: readonly Part[], isBefore: (other: number, item: number) => boolean): Double[] {
  if (parts.length < 2) return [];
  const ranges = parts.map(({ range }) => range), found = new Map<number, CellRange[]>();
  for (const [k, others] of meeting(ranges, ranges).entries()) {
    const { item } = parts[k]!, holes = others.filter((other) => isBefore(parts[other]!.item, item)).map((other) => ranges[other]!);
    if (holes.length) found.set(item, [...found.get(item) ?? [], ...holes]);
  }
  return [...found].map(([item, holes]) => ({ item, holes }));
}

// Comments that are not the only note or thread of their cell, nor an answer in it, with the one that is. Answers without
// their thread have none.
interface Stray { readonly item: number; readonly comment: CellComment; readonly thread?: CellComment }
function strayComments(comments: readonly CellComment[]): Stray[] {
  if (!comments.length) return [];
  const byId = new Map(comments.map((comment) => [comment.id, comment])), staying = new Map<string, CellComment>();
  for (const comment of comments) {
    if (comment.parent !== undefined) continue;
    const other = staying.get(comment.cell);
    if (!other || (comment.threaded && !other.threaded)) staying.set(comment.cell, comment);
  }
  return comments.flatMap((comment, item) => {
    let top: CellComment | undefined = comment;
    for (let n = 0; top?.parent !== undefined; n++) top = n > comments.length ? undefined : byId.get(top.parent);
    const thread = top && staying.get(top.cell)!;
    const isRight = comment.parent === undefined ? thread === comment : thread?.id === comment.parent && thread.cell === comment.cell;
    return isRight ? [] : [{ item, comment, ...(thread && { thread }) }];
  });
}

// Formulas that fill cells begin at their own cell, and no other formula is among those. Whether one that spills has room
// is said by calculating it. What the cells are to have instead.
function wrongArrays({ grid }: Sheet): CellChange[] {
  const arrays: { row: number; column: number; cell: Cell; area: CellRange }[] = [], changes: CellChange[] = [];
  grid.eachFormula((row, column, cell) => {
    const { array, dynamic } = cell, area = array === undefined ? undefined : parseRange(array);
    if (array === undefined) return;
    if (area?.top === row && area.left === column) return void (dynamic || arrays.push({ row, column, cell, area }));
    changes.push([row, column, { ...cell, array: cellName(row, column) }]);
  });
  const gone = new Set(late(arrays.map(({ cell }) => cell.array!)));
  for (const { row, column, cell } of [...gone].map((i) => arrays[i]!)) {
    changes.push([row, column, { ...cell, array: cellName(row, column) }]);
  }
  for (const [i, { row, column, area }] of arrays.entries()) {
    if (gone.has(i) || isOneCell(area)) continue;
    for (const [r, c, { formula, array: _, dynamic: _dynamic, ...rest }] of grid.cells(area)) {
      if (formula !== undefined && (r !== row || c !== column)) changes.push([r, c, rest]);
    }
  }
  return [...new Map(changes.map((change) => [cellName(change[0], change[1]), change])).values()];
}

// ---- putting it right ----

// Operations that make a workbook keep to all of the above. They follow from the workbook alone.
export function repair(workbook: Workbook): readonly Op[] {
  const draft = new Draft(workbook);
  repairSheets(draft);
  for (const index of workbook.sheets.keys()) repairTables(draft, index);
  repairNames(draft);
  for (const index of workbook.sheets.keys()) {
    repairAttached(draft, index);
    repairComments(draft, index);
    const sheet = draft.document.sheets[index]!;
    draft.add(...putCells(index, sheet, wrongArrays(sheet)));
    for (const [i, { drawing }] of (sheet.drawings ?? []).entries()) {
      repairDrawing(draft, ['sheets', index, 'drawings', i, 'drawing'], drawing);
    }
  }
  return draft.ops;
}

function repairSheets(draft: Draft<Workbook>): void {
  if (!draft.document.sheets.length) draft.insert(['sheets'], 0, [createSheet('Sheet1', 'sheet')]);
  const { sheets } = draft.document, ids = new Set(sheets.map(({ id }) => id));
  for (const i of again(sheets.map(({ id }) => id))) {
    let n = 2;
    while (ids.has(`${sheets[i]!.id}-${n}`)) n++;
    ids.add(`${sheets[i]!.id}-${n}`);
    draft.set(['sheets', i, 'id'], `${sheets[i]!.id}-${n}`);
  }
  for (const i of again(sheets.map(({ name }) => name.toLowerCase()))) {
    draft.set(['sheets', i, 'name'], sheetName(sheets[i]!.name, draft.document.sheets.map(({ name }) => name)));
  }
  if (!sheets.some(isVisible)) draft.set(['sheets', 0, 'state'], undefined);
}

// A table over one that was there before becomes plain cells.
function repairTables(draft: Draft<Workbook>, index: number): void {
  const now = (): Sheet => draft.document.sheets[index]!, list = ['sheets', index, 'tables'];
  if (!now().tables?.length) return;
  for (const item of wrongTables(now()).reverse()) {
    const here = tablesOf(now()).find((one) => one.item === item);
    if (!here) draft.remove(list, item);
    else draft.add(...unfiltered(index, now(), here.table.filter), ...withoutTable(draft.document, index, here));
  }
  for (const { item, range, table: { columns, totals, header, filter } } of tablesOf(now())) {
    const path = [...list, item], more = widthOf(range) - columns.length;
    if (more < 0) draft.remove([...path, 'columns'], columns.length + more, -more);
    else draft.insert([...path, 'columns'], columns.length, Array.from({ length: more }, () => ({ name: '' })));
    if (totals && header !== false && heightOf(range) === 1) draft.set([...path, 'totals'], undefined);
    if (filter && !isInside(filter.range, range)) unfilter(draft, index, [...path, 'filter']);
  }
  draft.add(...withRows(draft.document, index));
  draft.add(...followTables(draft.document, index));
  const { filter } = now();
  if (filter && tablesOf(now()).some(({ range }) => meets(filter.range, range))) unfilter(draft, index, ['sheets', index, 'filter']);
}

function unfilter(draft: Draft<Workbook>, index: number, path: Path): void {
  draft.add(...unfiltered(index, draft.document.sheets[index]!, draft.get(path)));
  draft.set(path, undefined);
}

// Formulas mean the first one of a name. Only those in a table of the same name as another mean their own.
function repairNames(draft: Draft<Workbook>): void {
  const { homeless, taken } = namesOf(draft.document), gone = homeless.map(({ item }) => item);
  for (const { name, item, sheet: index } of taken) {
    const { document } = draft, free = freeTableName(document, name);
    if (index === undefined) {
      const { formula, sheet } = document.names[item]!;
      const isSame = document.names.slice(0, item)
        .some((one) => one.sheet === sheet && one.formula === formula && sameName(one.name, name));
      if (isSame || name.startsWith('_xlnm.')) gone.push(item);
      else draft.set(['names', item, 'name'], free);
      continue;
    }
    const range = tablesOf(document.sheets[index]!).find((one) => one.item === item)?.range;
    draft.add(...rewriteFormulas(document, (formula, at) => {
      const isOwn = at.sheet === index && (at.table === item || (range && at.row !== undefined && isIn(range, at.row, at.column)));
      return isOwn ? renameInFormula(formula, name, free) : formula;
    }));
    draft.set(['sheets', index, 'tables', item, 'name'], free);
  }
  for (const item of gone.sort((a, b) => b - a)) draft.remove(['names'], item);
}

function repairAttached(draft: Draft<Workbook>, index: number): void {
  const now = (): Sheet => draft.document.sheets[index]!, wrong = new Set(wrongMerges(now()));
  draft.add(...replaceItems(['sheets', index, 'merges'], now().merges ?? [], (_, item) => (wrong.has(item) ? [] : undefined)));
  for (const key of CONDITIONAL) {
    for (const [item, { ranges }] of (now()[key] ?? []).entries()) {
      const own = parseRanges(ranges);
      if (overlap(own)) draft.add(...setRanges(index, now(), key, item, apart(own)));
    }
  }
  for (const { item, holes } of doubleValidations(now()).sort((a, b) => b.item - a.item)) {
    draft.add(...cutConditions(index, now(), 'validations', holes, (one) => one === item));
  }
  const links = new Map(doubleLinks(now()).map(({ item, holes }) => [item, holes]));
  draft.add(...replaceItems(['sheets', index, 'links'], now().links ?? [], (link, item) => {
    const holes = links.get(item);
    return holes && cutOut([parseRange(link.range)!], holes).map((range) => ({ ...link, range: rangeName(range) }));
  }));
}

// Of two notes on a cell the second is written under the first. A note beside a thread, or a second thread, are answers.
function repairComments(draft: Draft<Workbook>, index: number): void {
  const { comments = [] } = draft.document.sheets[index]!, path = ['sheets', index, 'comments'], stray = strayComments(comments);
  for (const { comment, thread } of stray) {
    if (!thread || thread.threaded) continue;
    const at = [...path, comments.indexOf(thread), 'text'];
    draft.set(at, { blocks: [...draft.get<CellComment['text']>(at)!.blocks, ...comment.text.blocks] });
  }
  for (const { item, thread } of stray.toReversed()) {
    if (!thread?.threaded) draft.remove(path, item);
    else draft.patch([...path, item], { cell: thread.cell, parent: thread.id, threaded: true });
  }
}

function repairDrawing(draft: Draft<Workbook>, path: Path, drawing: Drawing): void {
  if (drawing.type === 'chart') repairChart(draft, [...path, 'chart']);
  if (drawing.type === 'diagram') repairDiagram(draft, path);
  if (drawing.type === 'group') for (const [i, child] of drawing.children.entries()) repairDrawing(draft, [...path, 'children', i], child);
}
