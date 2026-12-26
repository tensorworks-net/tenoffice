// The workbook inside of a chart, whose cells "Edit data" shows. Commands change only the values that the chart has itself;
// when a chart that was edited is written, they are put into the cells they came from, and what is new beside them. So it is
// done once, however many people changed however much.
import { get, update, type Path } from '../document/op.ts';
import { equal } from '../equal.ts';
import { maxOf, minOf } from '../lists.ts';
import type { Chart, ChartData, DataValue, Series } from './model.ts';
import { countOf } from './filter.ts';
import { simpleText } from './paint/number.ts';
import { mainsOf, nameOfSeries } from './table.ts';
import { areaOf, formulaOf, type Area } from './areas.ts';
import { WorkbookFile, type Sheet } from './workbook-cells.ts';

// Cells that belong together: names of categories with their groups, or the values of a series with its name above.
interface Block {
  readonly role: 'categories' | 'values' | 'extra';
  readonly lines: readonly (readonly DataValue[])[]; // columns, as a rule. Groups have several
  readonly name?: DataValue;                          // of a series. Absent: whatever is above is none of the chart's business
  readonly format?: string;
  readonly paths: Path[];                             // which data in the chart these are
  readonly namePaths: Path[];
  readonly old?: Area;
  readonly oldName?: Area;
}

// Where a block is: lines are columns, unless the sheet has its data in rows.
interface Place {
  readonly line: number;
  readonly start: number;                             // along the line
}

const linesOf = ({ values, levels = [] }: ChartData): readonly (readonly DataValue[])[] => [...levels.toReversed(), values];
const isTurned = ({ rows, columns }: Area, lines: number): boolean => rows === lines && columns > 1 && !(columns === lines && rows > 1);

function blocksOf(chart: Chart): Block[] {
  const blocks: Block[] = [];
  const add = (role: Block['role'], path: Path, name?: readonly [DataValue, Path]): void => {
    const data = get(chart, path) as ChartData | undefined;
    if (!data || (role === 'extra' && data.formula === undefined)) return;
    const { formula, format } = data, lines = linesOf(data), old = areaOf(formula), oldName = name && areaOf((get(chart, name[1]) as ChartData | undefined)?.formula);
    // Categories are written once for all series that have the same; two series may show the same cells.
    const same = blocks.find((one) => one.role === role && equal(one.lines, lines) && (formula === undefined || !one.old ? role === 'categories' : equal(one.old, old)) && (name ? one.name === name[0] : true));
    if (same) { same.paths.push(path); if (name) same.namePaths.push(name[1]); return; }
    const isTaken = old && blocks.some((one) => equal(one.old, old)); // now they are different, so they need places of their own
    blocks.push({ role, lines, paths: [path], namePaths: name ? [name[1]] : [], ...(name && { name: name[0] }), ...(format !== undefined && { format }), ...(old && !isTaken && { old }), ...(oldName && !isTaken && { oldName }) });
  };
  for (const [i, series] of mainsOf(chart)) {
    const own = ['series', i];
    add('categories', [...own, 'categories']);
    add('values', [...own, 'values'], [nameOfSeries(series), [...own, 'name']]);
    add('extra', [...own, 'sizes']);
  }
  for (const [i, { labels, errorBars = [] }] of mainsOf(chart)) {
    if (labels?.range) add('extra', ['series', i, 'labels', 'range']);
    for (const [j, bars] of errorBars.entries()) for (const key of ['plus', 'minus'] as const) if (bars[key]) add('extra', ['series', i, 'errorBars', j, key]);
  }
  return blocks;
}

// With a filter all lists are of one length, for a file tells which categories are hidden from their cells.
function evened(chart: Chart): Chart {
  if (!chart.hiddenCategories) return chart;
  const count = countOf(chart), even = (data: ChartData): ChartData => (data.values.length < count ? { ...data, values: [...data.values, ...Array.from({ length: count - data.values.length }, () => null)] } : data);
  return { ...chart, series: chart.series.map((one): Series => ({ ...one, ...(one.values && { values: even(one.values) }), ...(one.categories && { categories: even(one.categories) }), ...(one.sizes && { sizes: even(one.sizes) }) })) };
}

// Sizes of bubbles that were typed in are to be cells too, but there are no names for what is only told by its place.
function withSizes(chart: Chart): Chart {
  return { ...chart, series: chart.series.map((series) => (series.sizes && series.sizes.formula === undefined ? { ...series, sizes: { ...series.sizes, formula: '' } } : series)) };
}

export interface InStep {
  readonly chart: Chart;                              // with the cells that its data are in now
  readonly data: Uint8Array;
  readonly isNew: boolean;                            // and not what was given, which could not be read, or was nothing
}

export function updateWorkbook(given: Chart, workbook: Uint8Array | undefined): InStep {
  const chart = evened(withSizes(given)), file = WorkbookFile.open(workbook), blocks = blocksOf(chart), known = blocks.flatMap(({ old }) => old ?? []);
  const wanted = known.map(({ sheet }) => file.sheet(sheet)).find((one) => one) ?? file.sheet(file.names[0]!)!, sheet = wanted;
  const turns = blocks.filter(({ old }) => old), turned = turns.length > 0 && turns.filter(({ old, lines }) => isTurned(old!, lines.length)).length * 2 > turns.length;
  const grid = new Grid(sheet, turned), dropped = (given.workbook?.dropped ?? []).flatMap((formula) => { const area = areaOf(formula); return area && isOn(area, sheet) ? [grid.spanOf(area)] : []; });

  if (given.date1904 !== undefined || workbook === undefined) file.date1904 = given.date1904 ?? false;
  const places = grid.together(blocks, dropped) ?? grid.apart(blocks);
  const styles = blocks.map((block) => grid.stylesOf(block, () => (block.format === undefined ? undefined : file.format(block.format))));
  const box = grid.write(blocks, places, styles, dropped);
  file.tables(sheet, (area) => grid.resized(area, box));

  let next: Chart = chart;
  for (const [i, { lines, paths, namePaths, name }] of blocks.entries()) {
    const { line, start } = places[i]!, length = maxOf(lines.map((one) => one.length), 1);
    for (const path of paths) next = update(next, path, (data) => ({ ...(data as ChartData), formula: grid.formula(line, start, lines.length, length) })) as Chart;
    if (name !== undefined && name !== null && start > 0) for (const path of namePaths) next = update(next, path, (data) => ({ ...(data as ChartData), values: [name], formula: grid.formula(line, start - 1, 1, 1) })) as Chart;
    else for (const path of namePaths) if (get(next, path)) next = update(next, path, (data) => { const { formula: _, ...rest } = data as ChartData; return rest; }) as Chart;
  }
  return { chart: next, data: file.write(), isNew: file.isNew };
}

const isOn = (area: Area, { name }: Sheet): boolean => area.sheet.toLowerCase() === name.toLowerCase();

// Lines and places along them.
interface Span { readonly line: number; readonly start: number; readonly lines: number; readonly length: number }

class Grid {
  readonly #sheet: Sheet;
  readonly #turned: boolean;
  #before: Span | undefined;                          // the cells of the chart as they were, names included, if they stood together

  constructor(sheet: Sheet, turned: boolean) {
    this.#sheet = sheet;
    this.#turned = turned;
  }

  #cell = (line: number, at: number): readonly [row: number, column: number] => (this.#turned ? [line, at] : [at, line]);
  spanOf = ({ row, column, rows, columns }: Area): Span => (this.#turned ? { line: row, start: column, lines: rows, length: columns } : { line: column, start: row, lines: columns, length: rows });
  formula = (line: number, start: number, lines: number, length: number): string => {
    const [row, column] = this.#cell(line, start), [rows, columns] = this.#cell(lines, length);
    return formulaOf({ sheet: this.#sheet.name, row, column, rows, columns });
  };

  #isEmpty({ line, start, lines, length }: Span): boolean {
    for (let i = line; i < line + lines; i++) for (let at = start; at < start + length; at++) if (this.#sheet.get(...this.#cell(i, at)) !== null) return false;
    return true;
  }

  #old(block: Block): Span | undefined {
    const span = block.old && isOn(block.old, this.#sheet) ? this.spanOf(block.old) : undefined;
    return span?.lines === block.lines.length ? span : undefined;
  }

  // All of them side by side in one table that begins where the old one did; undefined if that was none, or if something else
  // is in the way.
  together(blocks: readonly Block[], dropped: readonly Span[]): Place[] | undefined {
    const spans = blocks.map((block) => this.#old(block)), old = [...spans.filter((span) => span !== undefined), ...dropped];
    if (!old.length || blocks.some((block, i) => block.old && !spans[i])) return undefined;
    const start = old[0]!.start, first = minOf(old.map(({ line }) => line)), hasNames = blocks.some(({ name }) => name !== undefined && name !== null);
    if (old.some((span) => span.start !== start) || (hasNames && start === 0)) return undefined;
    for (const [i, { oldName }] of blocks.entries()) if (oldName) { const name = this.spanOf(oldName); if (!isOn(oldName, this.#sheet) || !spans[i] || name.line !== spans[i].line || name.start + name.length !== start) return undefined; }
    const end = maxOf(old.map((span) => span.start + span.length)), behind = maxOf(old.map(({ line, lines }) => line + lines)), length = maxOf(blocks.flatMap(({ lines }) => lines.map((one) => one.length)), 1);
    // Between the old ones there may be nothing else.
    for (let line = first; line < behind; line++) if (!old.some((span) => line >= span.line && line < span.line + span.lines) && !this.#isEmpty({ line, start, lines: 1, length: end - start })) return undefined;
    // Names of categories come first; if there are some now and were none before, there has to be room for them.
    let line = first;
    const places = blocks.map(({ lines }) => { const place = { line, start }; line += lines.length; return place; });
    const top = start - (start > 0 ? 1 : 0);
    if (line > behind && !this.#isEmpty({ line: behind, start: top, lines: line - behind, length: Math.max(end, start + length) - top })) return undefined;
    if (start + length > end && !this.#isEmpty({ line: first, start: end, lines: Math.min(behind, line) - first, length: start + length - end })) return undefined;
    this.#before = { line: first, start: top, lines: behind - first, length: end - top };
    return places;
  }

  // Each where it was, or else behind everything there is.
  apart(blocks: readonly Block[]): Place[] {
    const { row, column } = this.#sheet.end, olds = blocks.flatMap((block) => this.#old(block) ?? []), start = Math.max(1, olds[0]?.start ?? 1);
    // The cells that data are said to be in may be empty in the workbook.
    const isEmpty = row === 0, behind = maxOf(olds.map(({ line, lines }) => line + lines), 0);
    let free = Math.max(behind, isEmpty ? (blocks.some(({ role }) => role === 'categories') ? 0 : 1) : (this.#turned ? row : column) + (olds.length ? 0 : 1));
    return blocks.map((block) => {
      const old = this.#old(block), length = maxOf(block.lines.map((line) => line.length), 0);
      const isFree = old && (length <= old.length || this.#isEmpty({ ...old, start: old.start + old.length, length: length - old.length }));
      const name = block.oldName && this.spanOf(block.oldName), needsName = block.name !== undefined && block.name !== null;
      const canName = !needsName || (name ? isOn(block.oldName!, this.#sheet) && name.line === old?.line && name.start === old.start - 1 && name.length === 1 : old !== undefined && old.start > 0 && this.#isEmpty({ line: old.line, start: old.start - 1, lines: 1, length: 1 }));
      if (old && isFree && canName) return { line: old.line, start: old.start };
      const place = { line: free, start };
      free += block.lines.length;
      return place;
    });
  }

  // The styles of the cells, which go along with what is in them.
  stylesOf(block: Block, made: () => string | undefined): readonly (readonly (string | undefined)[])[] {
    const old = this.#old(block);
    let usual: { readonly style: string | undefined } | undefined;
    return block.lines.map((values, i) => values.map((_, at) => {
      if (!old) return (usual ??= { style: made() }).style;
      return this.#sheet.style(...this.#cell(old.line + i, old.start + Math.min(at, old.length - 1)));
    }));
  }

  // Gives the box around everything that is in its place now, names included.
  write(blocks: readonly Block[], places: readonly Place[], styles: readonly (readonly (readonly (string | undefined)[])[])[], dropped: readonly Span[]): Span {
    const sheet = this.#sheet, set = (line: number, at: number, value: DataValue, style?: string): void => sheet.set(...this.#cell(line, at), value, style ?? sheet.style(...this.#cell(line, at)));
    const taken = new Set<string>(), key = (line: number, at: number): string => `${line} ${at}`;
    // What is above sizes and the like is nobody's name, and goes along as it is.
    const above = blocks.map((block) => { const old = this.#old(block); return old && old.start > 0 && block.name === undefined ? block.lines.map((_, i) => sheet.get(...this.#cell(old.line + i, old.start - 1))) : undefined; });
    let first = Infinity, behind = 0, top = Infinity, end = 0;
    for (const [i, { lines, name }] of blocks.entries()) {
      const { line, start } = places[i]!;
      for (const [j, values] of lines.entries()) {
        for (const [k, value] of values.entries()) { set(line + j, start + k, value, styles[i]![j]![k]); taken.add(key(line + j, start + k)); }
        end = Math.max(end, start + values.length);
        const title = name === undefined ? above[i]?.[j] : name;
        if (start > 0 && title !== undefined) { set(line + j, start - 1, title); taken.add(key(line + j, start - 1)); }
      }
      first = Math.min(first, line); behind = Math.max(behind, line + lines.length); top = Math.min(top, Math.max(start - 1, 0));
    }
    const clear = ({ line, start, lines, length }: Span): void => { for (let i = line; i < line + lines; i++) for (let at = start; at < start + length; at++) if (!taken.has(key(i, at))) set(i, at, null); };
    if (this.#before) clear(this.#before);
    else for (const block of blocks) { const old = this.#old(block); if (old) clear(old); }
    if (!this.#before) dropped.forEach(clear);
    return { line: first, start: top, lines: behind - first, length: Math.max(end - top, 2) };
  }

  // A list on the sheet that is the chart's table stays that; another one grows if the chart's cells grow out of it.
  resized(area: Area, box: Span): Area {
    const before = this.#before;
    if (this.#turned) return area;
    if (before && area.row === before.start && area.column === before.line && area.columns === before.lines) return { ...area, column: box.line, columns: box.lines, rows: box.length };
    const isWithin = box.line < area.column + area.columns && box.line + box.lines > area.column && box.start === area.row;
    if (!isWithin) return area;
    const columns = Math.max(area.columns, box.line + box.lines - area.column);
    return { ...area, columns, rows: Math.max(area.rows, box.length) };
  }
}

// ---- hidden categories ----

// A file has the values of those categories only that its filter shows. The others are in the workbook.
export function withHidden(chart: Chart, workbook: Uint8Array | undefined): Chart {
  const { hiddenCategories } = chart, file = hiddenCategories && workbook ? WorkbookFile.open(workbook) : undefined;
  if (!hiddenCategories || !file || file.isNew) return chart;
  const hidden = new Set(hiddenCategories);
  const filled = (data: ChartData, isCategories = false): ChartData => {
    const area = areaOf(data.formula), sheet = area && file.sheet(area.sheet), { values, levels = [] } = data;
    if (!area || !sheet) return data;
    const isAcross = area.rows !== values.length, areNames = isCategories && values.some((value) => typeof value === 'string'); // as the cells show them, also those of numbers
    const cell = (line: number, at: number): DataValue => {
      const place = isAcross ? [area.row + line, area.column + at] as const : [area.row + at, area.column + line] as const, value = sheet.get(...place);
      return areNames && typeof value === 'number' ? simpleText(value, file.formatOf(sheet.style(...place)), chart.date1904) : value;
    };
    // Groups are named at the first member that is shown, which is another one once all are: so their names are read anew.
    const names = levels.map((own, i) => own.map((_, at) => cell(levels.length - 1 - i, at)));
    return { ...data, values: values.map((value, at) => (value === null && hidden.has(at) ? cell(levels.length, at) : value)), ...(levels.length && { levels: names }) };
  };
  const series = chart.series.map(({ categories, values, sizes, ...rest }): Series => ({ ...rest, ...(categories && { categories: filled(categories, true) }), ...(values && { values: filled(values) }), ...(sizes && { sizes: filled(sizes) }) }));
  return { ...chart, series };
}
