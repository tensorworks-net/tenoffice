// The binary spreadsheets of the corpus:
//
//   ./dev node test/xls.corpus.ts [part of a path] [--format xls|xlsb] [--compare] [--tokens] [--write <dir>] [--converted
//   <dir>] [--shard 1/4] [--seconds 900] [--edit 12] [--seed 1] [--twice]
//
// Reads them all and groups what went wrong. --compare holds each against LibreOffice's conversion to xlsx (made by
// test/xls.convert.ts), read by our own reader of that. --write writes them again as the same format, reads that and
// compares the two; the files stay in the directory, for LibreOffice. With --edit so many commands at random are done before
// it is written, and what is written is held against the specification (test/strict/xls.ts). With --twice it is saved again and
// again, which must not change a byte from the second time on. --converted says where else its
// conversions are; with --against <dir> two of its conversions are compared, of the original and of what we wrote.
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { parseArgs } from 'node:util';
import { resolveColor, toHex, type Color } from '../src/core/color.ts';
import { DocumentError } from '../src/core/error.ts';
import type { Drawing } from '../src/core/drawing/model.ts';
import { plainText } from '../src/core/text/text.ts';
import type { Format } from '../src/core/document/document.ts';
import { formatAt } from '../src/sheets/format.ts';
import type { CellFormat, CellValue, Sheet, Workbook } from '../src/sheets/model.ts';
import { cellName, parseRanges } from '../src/sheets/refs.ts';
import { read as readXlsx } from '../src/sheets/xlsx/open.ts';
import { anyCommand, isLarge } from '../src/sheets/edit/trying.ts';
import { random } from '../src/sheets/edit/testing.ts';
import { applyAll } from '../src/core/document/op.ts';
import { corpus } from '../tools/documents.ts';
import { LAB } from '../tools/corpus/source.ts';
import { strictXls } from './strict/xls.ts';

const { values: options, positionals: [wanted = ''] } = parseArgs({
  allowPositionals: true,
  options: {
    format: { type: 'string', default: 'xls' }, compare: { type: 'boolean' }, write: { type: 'string' },
    converted: { type: 'string' }, against: { type: 'string' }, shard: { type: 'string', default: '1/1' },
    only: { type: 'string' },
    most: { type: 'string', default: '40' }, seconds: { type: 'string', default: '900' },
    edit: { type: 'string', default: '0' }, seed: { type: 'string', default: '1' }, twice: { type: 'boolean' }, examples: { type: 'string', default: '2' },
  },
});
const { format: name } = options, [shard = 1, shards = 1] = options.shard.split('/').map(Number);
const module = await import(`../src/sheets/${name === 'xlt' ? 'xls' : name}/index.ts`) as Record<string, Format<Workbook>>;
const format = Object.values(module).find((one) => typeof one.read === 'function')!;
// By the hash, so that the parts are the same where some documents are not there
const partOf = (hash: string, parts: number): number => parseInt(hash.slice(0, 8), 16) % parts;
const documents =
  (await corpus()).filter((one) =>
    one.format === name && [one.path, one.sha256, ...one.copies ?? []].some((path) => path.includes(wanted))
    && partOf(one.sha256, shards) === shard - 1);

const problems = new Map<string, { count: number; files: Set<string>; examples: string[] }>();
const counts: Record<string, number> = {}, times: [ms: number, path: string][] = [];
const count = (what: string, by = 1): void => void (counts[what] = (counts[what] ?? 0) + by);
function note(problem: string, path: string, example = ''): void {
  if (options.only && !problem.includes(options.only)) return;
  const known = problems.get(problem) ?? { count: 0, files: new Set(), examples: [] };
  known.count++;
  if (!known.files.has(path) && known.examples.length < Number(options.examples)) known.examples.push(`${path}  ${example}`);
  known.files.add(path);
  problems.set(problem, known);
}

function describe(sheet: Sheet): void {
  count(sheet.type ?? 'worksheet');
  for (const key of ['merges', 'conditions', 'validations', 'tables', 'links', 'comments', 'drawings', 'pivots'] as const) {
    if (sheet[key]?.length) count(key, sheet[key].length);
  }
  for (const { drawing } of sheet.drawings ?? []) count(`drawing ${drawing.type}`);
}

// ---- comparing ----

function compare(ours: Workbook, theirs: Workbook, path: string): void {
  if (ours.sheets.map(({ name }) => name).join('|') !== theirs.sheets.map(({ name }) => name).join('|')) {
    note('sheets differ', path,
      `${ours.sheets.map(({ name }) => name).join('|').slice(0, 80)} → ${theirs.sheets.map(({ name }) => name).join('|').slice(0, 80)}`);
  }
  for (const sheet of ours.sheets) {
    const other = theirs.sheets.find((one) => one.name.toLowerCase() === sheet.name.toLowerCase());
    if (other) compareSheets(ours, sheet, theirs, other, path);
  }
  const names = ({ names }: Workbook): string =>
    names.map(({ name }) => name.replace(/_xlnm\.|^Excel_BuiltIn_/i, '').toLowerCase()).filter((name) =>
      !/filterdatabase/.test(name)).sort().join(' ');
  if (names(ours) !== names(theirs)) note('names differ', path, `${names(ours).slice(0, 90)} → ${names(theirs).slice(0, 90)}`);
  for (const { name, formula, sheet } of ours.names) {
    const same = theirs.names.find((one) =>
      one.name.toLowerCase() === name.toLowerCase() && (one.sheet === undefined) === (sheet === undefined)
        && placeOf(ours, sheet) === placeOf(theirs, one.sheet));
    if (same && plain(same.formula) !== plain(formula)) {
      note('formula of a name differs', path, `${name}: ${formula.slice(0, 100)} → ${same.formula.slice(0, 100)}`);
    }
  }
}
const placeOf = ({ sheets }: Workbook, id: string | undefined): number => sheets.findIndex((one) => one.id === id);

const plain = (formula: string | undefined): string | undefined =>
  formula?.split(/("(?:[^"]|"")*"|'(?:[^']|'')*')/).map((part, i) => (i % 2 ? part : part.replace(/\s+/g, '').toUpperCase()))
    .join('')
    .replace(/\b(TRUE|FALSE)\(\)/g, '$1').replace(/'([\w.]+)'!/g, '$1!').replace(/_XLFN\.|_XLWS\.|_XLUDF\./gi, '')
    .replace(/COM\.MICROSOFT\./g, '');
const text = (value: CellValue | undefined): unknown =>
  (typeof value === 'object' ? ('blocks' in value ? plainText(value) : value.error) : value);

function same(a: CellValue | undefined, b: CellValue | undefined): boolean {
  const [left, right] = [text(a), text(b)];
  return left === right
    || (typeof left === 'number' && typeof right === 'number' && Math.abs(left - right) <= Math.abs(left) * 1e-12)
    || (left === '' && right === undefined) || (right === '' && left === undefined)
    || (typeof left === 'string' && typeof right === 'string' && left.replace(/\r\n?/g, '\n') === right.replace(/\r\n?/g, '\n'));
}

// LibreOffice gives all cells of a merged range the format of the first, and a cell the borders of its neighbors.
function coveredBy(merges: readonly string[] = []): Set<number> {
  const covered = new Set<number>();
  for (const { top, left, bottom, right } of merges.flatMap(parseRanges)) {
    for (let row = top; row <= Math.min(bottom, top + 1000); row++) {
      for (let column = left; column <= right; column++) covered.add(row * 16384 + column);
    }
  }
  return covered;
}
const isWithin = (ours: unknown, theirs: unknown): boolean => {
  const sides = String(theirs).split(',');
  return String(ours).split(',').every((side, i) => !side || side === sides[i]);
};

function compareSheets(ours: Workbook, sheet: Sheet, theirs: Workbook, other: Sheet, path: string): void {
  const where = (row: number, column: number): string => `${sheet.name}!${cellName(row, column)}`;
  const covered = coveredBy(sheet.merges);
  let differences = 0;
  const report = (what: string, place: string, a: unknown, b: unknown): void => {
    differences++;
    note(what, path, `${place}: ${show(a)} → ${show(b)}`);
  };
  for (const [row, column, cell] of sheet.grid.cells()) {
    const their = other.grid.cell(row, column);
    if (differences > 3000) break;
    count('cells');
    if (!their) {
      if (cell.value !== undefined && cell.value !== '') report('cell missing there', where(row, column), cell, undefined);
      continue;
    }
    if (!same(cell.value, their.value)) {
      (cell.formula ? !/^#/.test(String(text(their.value))) || !/\[|!/.test(cell.formula) : true)
        && report(cell.formula ? 'result differs' : 'value differs', where(row, column), text(cell.value), text(their.value));
    }
    if (cell.formula !== undefined || their.formula !== undefined) {
      count('formulas');
      if (cell.table) count('data tables');
      else if (plain(cell.formula) !== plain(their.formula) && !/^TABLE\(/.test(their.formula ?? '')) {
        report(cell.formula === undefined
          ? `formula missing here${/^(TRUE|FALSE)\(\)$/.test(their.formula!) ? ' (a logical value)' : ''}`
          : their.formula === undefined ? 'formula missing there' : 'formula differs', where(row, column), cell.formula,
          their.formula);
      }
    }
    if (covered.has(row * 16384 + column) || cell.format?.align?.horizontal === 'centerContinuous') continue;
    const mine = look(ours, formatAt(ours, sheet, row, column)), yours = look(theirs, formatAt(theirs, other, row, column));
    const isForeign = /[^\0-\u024f]/.test(String(text(cell.value) ?? '') + String(mine.font));
    for (const key of Object.keys(mine)) {
      if (mine[key] === yours[key] || (isForeign && (key === 'font' || key === 'size'))
        || (cell.format?.quotePrefix && key === 'number') || (key === 'borders' && isWithin(mine[key], yours[key]))) continue;
      report(`format: ${key}`, where(row, column), mine[key], yours[key]);
    }
  }
  for (const [row, column, cell] of other.grid.cells()) {
    if (cell.value !== undefined && cell.value !== '' && !sheet.grid.cell(row, column)) {
      report('cell missing here', where(row, column), undefined, cell);
    }
  }
  for (const key of ['conditions', 'validations', 'links', 'comments', 'drawings', 'tables', 'pivots'] as const) {
    if ((sheet[key]?.length ?? 0) !== (other[key]?.length ?? 0)) {
      report(`number of ${key}`, sheet.name, sheet[key]?.length ?? 0, other[key]?.length ?? 0);
    }
  }
  const sorted = (ranges: readonly string[] = []): string => [...ranges].sort().join(' ');
  if (sorted(sheet.merges) !== sorted(other.merges)) report('merges', sheet.name, sorted(sheet.merges), sorted(other.merges));
  if (sheet.state !== other.state) report('state', sheet.name, sheet.state, other.state);
  if (sheet.filter?.range !== other.filter?.range) report('filter', sheet.name, sheet.filter?.range, other.filter?.range);
  if (JSON.stringify(other.view ?? {}).length > 40) {
    for (const key of ['frozenRows', 'frozenColumns', 'gridLines', 'formulas', 'rtl', 'zoom'] as const) {
      if (ours.sheets.indexOf(sheet) === (ours.activeSheet ?? 0) && sheet.view?.[key] !== other.view?.[key]) {
        report(`view: ${key}`, sheet.name, sheet.view?.[key], other.view?.[key]);
      }
    }
  }
  for (const [at, count, info] of sheet.grid.columns()) for (let column = at; column < Math.min(at + count, 60); column++) {
    const [mine, yours] = [info, other.grid.column(column)];
    if (yours?.width !== undefined && Math.abs((mine.width ?? 0) - yours.width) > 0.4 && mine.width !== undefined
      && !mine.hidden) {
      report('column width', `${sheet.name} ${column}`, mine, yours);
    }
    if ((mine.hidden ?? false) !== (yours?.hidden ?? false)) report('column hidden', `${sheet.name} ${column}`, mine, yours);
  }
  for (const [i, { ranges, rule }] of (sheet.conditions ?? []).entries()) {
    const theirs = (other.conditions ?? [])[i];
    if (theirs && sheet.conditions!.length === other.conditions!.length && JSON.stringify(rule) !== JSON.stringify(theirs.rule)) {
      report('condition', `${sheet.name} ${ranges}`, rule, theirs.rule);
    }
  }
  for (const { ranges, ...rule } of sheet.validations ?? []) {
    const theirs = other.validations?.find((one) => one.ranges === ranges);
    if (theirs && JSON.stringify(rule.formulas) !== JSON.stringify(theirs.formulas)) {
      report('validation', `${sheet.name} ${ranges}`, rule, theirs);
    }
  }
  for (const comment of sheet.comments ?? []) {
    const theirs = other.comments?.find(({ cell }) => cell === comment.cell);
    if (!theirs || plainText(theirs.text) !== plainText(comment.text)) {
      report('comment', `${sheet.name} ${comment.cell}`, plainText(comment.text), theirs && plainText(theirs.text));
    }
  }
  for (const link of sheet.links ?? []) {
    const theirs = other.links?.find(({ range }) => range === link.range);
    if (JSON.stringify([theirs?.link.url, theirs?.link.anchor]) !== JSON.stringify([link.link.url, link.link.anchor])) {
      report('link', `${sheet.name} ${link.range}`, link.link, theirs?.link);
    }
  }
  const page = ({
    page: { landscape = false, scale, fitWidth, fitHeight, headerFooter, rowBreaks } = {},
  }: Sheet): Record<string, unknown> => ({
    landscape, scale: scale ?? 1, header: band(headerFooter?.oddHeader), footer: band(headerFooter?.oddFooter), rowBreaks,
  });
  const [paper, their] = [page(sheet), page(other)];
  for (const key of Object.keys(paper)) {
    if (JSON.stringify(paper[key]) !== JSON.stringify(their[key])) report(`page: ${key}`, sheet.name, paper[key], their[key]);
  }
  if (sheet.drawings?.length === other.drawings?.length) sheet.drawings?.forEach((drawing, i) => {
    const theirs = other.drawings![i]!, mine = summary(drawing.drawing), yours = summary(theirs.drawing);
    if (mine !== yours) report('drawing', `${sheet.name} ${i}`, mine, yours);
    if (JSON.stringify(anchor(drawing.anchor)) !== JSON.stringify(anchor(theirs.anchor))) {
      report('anchor', `${sheet.name} ${i}`, anchor(drawing.anchor), anchor(theirs.anchor));
    }
  });
}
const band = (text: string | undefined): string | undefined =>
  text?.replace(/&[LCR](?=&[LCR]|$)/g, '').replace(/^&C/, '').replace(/&"([^"]*),[^"]*"/g, '&"$1"');
const anchor = (value: object): unknown =>
  ('from' in value
    ? { from: (value.from as { cell: string }).cell, to: 'to' in value ? (value.to as { cell: string }).cell : undefined }
    : value);
// the server is busy with other things
const cpu = (): number => process.cpuUsage().user / 1000;
const show = (value: unknown): string => (JSON.stringify(value) ?? 'nothing').slice(0, 200);

function summary(drawing: Drawing): string {
  if (drawing.type === 'group') return `group(${drawing.children.map(summary).join(',')})`;
  if (drawing.type === 'chart') {
    return `chart ${drawing.chart.plots.map(({ type }) => type).join('+')} ${drawing.chart.series.map(({ values }) => plain(values?.formula)).sort().join(' ')}`;
  }
  if (drawing.type === 'shape') return `shape ${drawing.text ? plainText(drawing.text) : ''}`;
  return drawing.type;
}

const looks = new WeakMap<CellFormat, Record<string, unknown>>();
function look(workbook: Workbook, format: CellFormat): Record<string, unknown> {
  const known = looks.get(format);
  if (known) return known;
  const hex = (color: Color | undefined): string | undefined =>
    (color ? toHex(resolveColor(color, { theme: workbook.theme.colors, ...(workbook.palette && { palette: workbook.palette }) }))
      : undefined);
  const { font = {}, align = {}, borders = {}, fill, number } = format;
  const result = {
    number: (number ?? 'General').toUpperCase().replace(/^\[\$-409\]/, '').replace(/ ?"|_X000D_/g, '').replace(/\\([- /.,])/g,
      '$1').replace(/;@$/, ''), font: font.font?.latin, size: font.size, bold: font.bold ?? false, italic: font.italic ?? false,
      underline: font.underline ?? 'none', strike: (font.strike ?? 'none') !== 'none', color: hex(font.color) ?? '000000',
    fill: !fill || (fill.type === 'pattern' && fill.pattern === 'none') ? undefined : fill.type === 'pattern'
      ? `${fill.pattern} ${hex(fill.color)}` : fill.type,
    borders: (['left', 'right', 'top', 'bottom'] as const).map((side) =>
      (borders[side] && borders[side].style !== 'none' ? `${side} ${borders[side].style} ${hex(borders[side].color) ?? '000000'}`
        : '')).join(','),
    horizontal: align.horizontal ?? 'general', vertical: align.vertical ?? 'bottom', wrap: align.wrap ?? false,
    indent: align.indent ?? 0, rotation: align.rotation ?? 0, locked: format.locked ?? true,
  };
  looks.set(format, result);
  return result;
}

// ---- after writing and reading again nothing should have changed ----

const ALL = 'all';                         // in place of what is known: do not note anything

// Notes what did, but for what is known already, and gives it all.
function compareAll(ours: Workbook, again: Workbook, path: string, known: ReadonlySet<string> = new Set()): Set<string> {
  const { sheets, media, properties, theme, ...rest } = ours;
  const { sheets: sheetsAgain, media: _, properties: propertiesAgain, theme: themeAgain, ...restAgain } = again;
  const found = new Set<string>(), report = (where: string, at: string, a: unknown, b: unknown): void => {
    const what =
      `${a === undefined ? 'added' : 'changed'}: ${at.replace(/\b\d+\b/g, '#').replace(/^(styles|externals\.#\.sheets\.#\.cells|tableStyles)\..*?(\.format)?(?=\.[a-z]|$)/, '$1.*$2')}`;
    if (!found.has(what) && !known.has(what) && !known.has(ALL)) note(what, path, `${where} ${at}: ${show(a)} → ${show(b)}`);
    found.add(what);
  };
  const diff = (a: unknown, b: unknown, at: string, where: string): void => {
    if (Object.is(a, b) || at === 'palette' || /drawing\.(.*\.)?id$/.test(at)
      || (typeof a === 'number' && typeof b === 'number'
        && Math.abs(a - b) < (/frame|anchor|box/.test(at) ? 0.05 : /layout/.test(at) ? 1e-3 : 1e-6))) return;
    if (typeof a !== 'object' || typeof b !== 'object' || !a || !b) return report(where, at, a, b);
    for (const key of new Set([...Object.keys(a), ...Object.keys(b)])) {
      diff((a as Record<string, unknown>)[key], (b as Record<string, unknown>)[key], at ? `${at}.${key}` : key, where);
    }
  };
  diff(rest, restAgain, '', '');
  diff(properties, propertiesAgain, 'properties', '');
  diff(theme, themeAgain, 'theme', '');
  // The order says as much as the numbers do.
  const ranked = <S extends Partial<Sheet>>(sheet: S) => ({
    ...sheet,
    ...(sheet.conditions && {
      conditions: [...sheet.conditions].sort((a, b) => a.priority - b.priority).map((one) => ({ ...one, priority: 0 })),
    }),
  });
  sheets.forEach(({ grid, ...sheet }, i) => {
    const { grid: gridAgain, ...other } = sheetsAgain[i] ?? { grid };
    diff(ranked(sheet), ranked(other), 'sheet', sheet.name);
    let differences = 0;
    for (const [row, column, cell] of grid.cells()) {
      const cellAgain = gridAgain.cell(row, column);
      if (cell === cellAgain || differences > 200) continue;
      const { format, ...mine } = cell, { format: formatAgain, ...yours } = cellAgain ?? {}, before = found.size;
      diff(mine, yours, 'cell', `${sheet.name}!${cellName(row, column)}`);
      if (format !== formatAgain) diff(format, formatAgain, 'cell.format', `${sheet.name}!${cellName(row, column)}`);
      if (found.size > before) differences++;
    }
    diff([...grid.rows()], [...gridAgain.rows()], 'rows', sheet.name);
    diff([...grid.columns()], [...gridAgain.columns()], 'columns', sheet.name);
  });
  return found;
}

// Commands as somebody could give them, the same each time. Large sheets take too long, and a command that fails is for the
// tests of editing to find.
function edited(book: Workbook, hash: string): readonly [Workbook, string] {
  const dice = random(parseInt(hash.slice(0, 7), 16) + Number(options.seed)), done: string[] = [];
  for (let step = 0; step < Number(options.edit) && !isLarge(book); step++) {
    try {
      const { label, result } = anyCommand(book, dice);
      if (!result.ops.length) continue;
      book = applyAll(book, result.ops);
      done.push(label);
    } catch (error) { note(`command failed: ${String(error).replace(/ on .*?: /, ': ').slice(0, 120)}`, hash); }
  }
  return [book, done.join(', ')];
}

// ---- all of them ----

if (options.write) mkdirSync(options.write, { recursive: true });
const end = Date.now() + Number(options.seconds) * 1000;
for (const [i, { path, sha256, password }] of documents.entries()) {
  if (Date.now() > end) {
    console.log(`stopped after ${i} of ${documents.length}`);
    break;
  }
  const id = sha256.slice(0, 12), converted = join(options.converted ?? join(LAB, 'tmp/xls', `${name}-xlsx`), `${id}.xlsx`);
  if (options.compare && !existsSync(converted)) continue;
  const data = new Uint8Array(readFileSync(join(LAB, 'corpus', path)));
  try {
    const start = cpu();
    let book = await format.read!(data, {
      ...(password !== undefined && { password }),
      onWarning: ({ message, where = '' }) =>
        note(`warning: ${message.replace(/\b\d+\b/g, "#").replace(/(name|sheet) \S+/i, "$1 …")}`, path, where),
    });
    times.push([cpu() - start, path]);
    count('read');
    count('MB', data.length / 1e6);
    for (const sheet of book.sheets) describe(sheet);
    if (options.write) {
      let done = '', known: ReadonlySet<string> = new Set();
      if (Number(options.edit)) {
        known = compareAll(book, await format.read!(await format.write!(book)), path, new Set([ALL]));
        [book, done] = edited(book, sha256);
      }
      const written = await format.write!(book);
      writeFileSync(join(options.write, `${id}.${name}`), written);
      if (done) {
        count('edited');
        if (name === 'xls') for (const { rule, detail = '' } of strictXls(written)) note(`rule: ${rule}`, path, `${detail} after ${done}`);
      }
      compareAll(book,
        await format.read!(written, {
          onWarning: ({ message, where = '' }) =>
            note(`written: ${message.replace(/\b\d+\b/g, "#").replace(/(name|sheet) \S+/i, "$1 …")}`, path, where),
        }), done ? `${path} after ${done}\n       ` : path, known);
    }
    if (options.write && options.twice) {
      const save = async (data: Uint8Array): Promise<Uint8Array> => format.write!(await format.read!(data)), second = await save(await format.write!(book));
      const third = await save(second);
      count('saved again');
      if (!Buffer.from(second).equals(third)) note('saved again it is not the same', path, `${second.length} → ${third.length}`);
    }
    if (options.compare) {
      count('compared');
      const against = options.against && join(options.against, `${id}.xlsx`);
      if (!against) compare(book, await readXlsx(new Uint8Array(readFileSync(converted))), path);
      else if (existsSync(against)) {
        compare(await readXlsx(new Uint8Array(readFileSync(against))), await readXlsx(new Uint8Array(readFileSync(converted))), path);
      }
    }
  } catch (error) {
    if (error instanceof DocumentError) note(`refused: ${error.message}`, path);
    else note(`CRASH ${(error as Error).stack?.split('\n').slice(0, 6).join(' ').replaceAll(/file:\/\/\S+\/repo\//g, '')}`, path);
  }
}

console.log(Object.fromEntries(Object.entries(counts).map(([key, value]) => [key, Math.round(value)])));
for (const [
  problem, { count, files, examples },
] of [...problems].sort((a, b) =>
  Number(a[0].startsWith('added')) - Number(b[0].startsWith('added')) || b[1].files.size - a[1].files.size).slice(0,
  Number(options.most))) console.log(`${files.size} files, ${count} × ${problem}\n    ${examples.join('\n    ')}`);
console.log('slowest');
for (const [ms, path] of times.sort((a, b) => b[0] - a[0]).slice(0, 6)) console.log(`${ms.toFixed(0).padStart(7)} ms  ${path}`);
