// Compares workbooks with the OpenDocument files that LibreOffice made of them: x.xlsx beside x.ods, both read by us.
//   node test/ods.pairs.ts <directory> [--name part-of-name] [--examples 4] [--only property]
import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { parseArgs } from 'node:util';
import { resolveColor, type Color } from '../src/core/color.ts';
import { equal } from '../src/core/equal.ts';
import { resolveFormat } from '../src/sheets/format.ts';
import type { Cell, CellFont, Sheet, Workbook } from '../src/sheets/model.ts';
import { ods } from '../src/sheets/ods/index.ts';
import { cellName } from '../src/sheets/refs.ts';
import { xlsx } from '../src/sheets/xlsx/index.ts';

let pair: readonly [Workbook, Workbook] | undefined;
const { values, positionals: [directory = ''] } = parseArgs({ allowPositionals: true, options: { name: { type: 'string', default: '' }, examples: { type: 'string', default: '3' }, only: { type: 'string' } } });
const counts = new Map<string, { same: number; different: number; readonly examples: string[] }>();
function compare(what: string, a: unknown, b: unknown, where: () => string): void {
  const found = counts.get(what) ?? { same: 0, different: 0, examples: [] };
  counts.set(what, found);
  if (pair) [a, b] = [plain(a, pair[0]), plain(b, pair[1])];
  if (equal(a, b) || (empty(a) && empty(b))) { found.same++; return; }
  found.different++;
  if (found.examples.length < Number(values.examples) || (values.only === what && found.examples.length < 60)) found.examples.push(`${where()}: ${JSON.stringify(a)?.slice(0, 260)} ≠ ${JSON.stringify(b)?.slice(0, 260)}`);
}
const empty = (value: unknown): boolean => value === undefined || value === '#000000' || equal(value, { style: 'none' }) || equal(value, {}) || equal(value, []) || equal(value, { type: 'pattern', pattern: 'none' });
const sorted = (value: unknown): unknown => {
  const key = (one: unknown): string => { const { ranges, range } = one as { ranges?: string; range?: string }; return ranges ?? range ?? String(one); };
  return Array.isArray(value) ? [...value].sort((a, b) => (key(a) < key(b) ? -1 : 1)) : value;
};
const each = (what: string, a: object = {}, b: object = {}, where: () => string): void => {
  for (const key of new Set([...Object.keys(a), ...Object.keys(b)])) compare(`${what}.${key}`, (a as Record<string, unknown>)[key] ?? DEFAULTS[key], (b as Record<string, unknown>)[key] ?? DEFAULTS[key], where);
};
// What is said and what is meant are the same: no more than the look counts, and colors as they are shown.
const DEFAULTS: Readonly<Record<string, unknown>> = { bold: false, italic: false, underline: 'none', strike: 'none', shadow: false, outline: false, script: 'normal', vertical: 'bottom', horizontal: 'general', wrap: false, shrink: false, indent: 0, rotation: 0, readingOrder: 'context', landscape: false, scale: 1, gridLines: true, dpi: undefined, draft: false, locked: true, operator: 'between', maxChange: 0, order: 'downThenOver' };
function plain(value: unknown, workbook: Workbook): unknown {
  if (Array.isArray(value)) return value.map((one) => plain(one, workbook));
  if (typeof value !== 'object' || !value || ArrayBuffer.isView(value)) return typeof value === 'number' ? Math.round(value * 10) / 10 : value;
  if ('auto' in value) return '#000000';
  if ('rgb' in value || 'theme' in value || 'indexed' in value) {
    const indexed = 'indexed' in value ? value.indexed as number : -1, [r, g, b] = resolveColor(value as Color, { theme: workbook.theme.colors, ...(workbook.palette && { palette: workbook.palette }) } as object);
    return `#${[r, g, b].map((part) => (Math.round(part / 3) * 3).toString(16).padStart(2, '0')).join('')}`;
  }
  const entries = Object.entries(value).filter(([key, one]) => one !== undefined && DEFAULTS[key] !== one && !/^(family|scheme|charset|eastAsian|complex|extra|background|fullOnLoad|sheet|priority|dpi|copies|alignWithMargins|scaleWithDocument)$/.test(key));
  const kept = entries.map(([key, one]) => [key, plain(one, workbook)] as const).filter(([, one]) => one !== undefined && !(typeof one === 'object' && one && !Array.isArray(one) && (Object.keys(one).length === 0 || equal(one, { style: 'none' }) || equal(one, { type: 'pattern', pattern: 'none' })))).sort(([one], [other]) => (one < other ? -1 : 1));
  return Object.fromEntries(kept);
}
const code = (number: string | undefined): string | undefined => number?.replace(/\\(.)/g, '$1').replaceAll('"', '');
const settled = (formula: string | undefined): string | undefined => formula?.replace(/\s+/g, '').replace(/'(\w+)'!/g, '$1!').replace(/_xl\w+\./g, '');

function compareCells(name: string, a: Workbook, b: Workbook, one: Sheet, other: Sheet): void {
  let count = 0;
  for (const [row, column, cell] of one.grid.cells()) {
    if (count++ > 5000) break;
    const twin: Cell = other.grid.cell(row, column) ?? {}, where = (): string => `${name} ${one.name}!${cellName(row, column)}`;
    if (typeof cell.value !== 'number' || typeof twin.value !== 'number') compare('cell.value', cell.value, twin.value, where);
    else compare('cell.value', Number(cell.value.toPrecision(12)), Number(twin.value.toPrecision(12)), where);
    compare('cell.formula', settled(cell.formula), settled(twin.formula), where);
    if (cell.value === undefined) continue;
    const [left, right] = [resolveFormat(a, cell.format), resolveFormat(b, twin.format)];
    const only = ({ family: _, scheme: __, charset: ___, ...font }: CellFont = {}): object => font;
    each('font', only(left.font), only(right.font), where);
    each('align', left.align, right.align, where);
    each('borders', left.borders, right.borders, where);
    compare('number', code(left.number), code(right.number), where);
    compare('fill', left.fill, right.fill, where);
    compare('locked', left.locked, right.locked, where);
  }
}

for (const file of readdirSync(directory).filter((name) => name.endsWith('.xlsx') && name.includes(values.name)).sort()) {
  const name = file.slice(0, 32);
  let a: Workbook, b: Workbook;
  try {
    a = await xlsx.read!(new Uint8Array(readFileSync(join(directory, file))));
    b = await ods.read!(new Uint8Array(readFileSync(join(directory, file.replace(/xlsx$/, 'ods')))));
  } catch (error) {
    console.log(name, (error as Error).stack?.split('\n').slice(0, 3).join(' '));
    continue;
  }
  pair = [a, b];
  compare('names', a.names.filter(({ name }) => !name.startsWith('_xlnm._')).map(({ name, formula }) => `${name}=${settled(formula)}`).sort(), b.names.map(({ name, formula }) => `${name}=${settled(formula)}`).sort(), () => name);
  compare('calculation', a.calculation, b.calculation, () => name);
  const sheets = a.sheets.filter(({ type = 'worksheet' }) => type === 'worksheet');
  compare('sheets', sheets.map((sheet) => sheet.name), b.sheets.map((sheet) => sheet.name), () => name);
  for (const one of sheets) {
    const other = b.sheets.find((sheet) => sheet.name === one.name), where = (): string => `${name} ${one.name}`;
    if (!other) continue;
    for (const property of ['state', 'tabColor', 'merges', 'conditions', 'validations', 'filter', 'tables', 'links', 'sparklines', 'protection', 'sort'] as const) compare(`sheet.${property}`, sorted(one[property]), sorted(other[property]), where);
    each('view', one.view, other.view, where);
    each('page', one.page, other.page, where);
    compare('sheet.comments', one.comments?.map(({ cell, author }) => [cell, author]), other.comments?.map(({ cell, author }) => [cell, author]), where);
    compare('sheet.drawings', one.drawings?.length, other.drawings?.length, where);
    one.drawings?.forEach((drawing, i) => {
      const twin = other.drawings?.[i];
      if (!twin) return;
      compare('drawing.type', drawing.drawing.type, twin.drawing.type, where);
      compare('drawing.anchor', drawing.anchor, twin.anchor, where);
      compare('drawing.name', drawing.drawing.name, twin.drawing.name, where);
    });
    compare('columns', one.grid.columnInfos.slice(0, 3), other.grid.columnInfos.slice(0, 3), where);
    compare('rows', one.grid.rowInfos.slice(0, 3), other.grid.rowInfos.slice(0, 3), where);
    compareCells(name, a, b, one, other);
  }
}
for (const [what, { same, different, examples }] of [...counts].sort((a, b) => b[1].different - a[1].different)) {
  if (values.only ? !what.startsWith(values.only) : !different) continue;
  console.log(`${what}: ${same} same, ${different} not`);
  for (const example of examples) console.log(`    ${example}`);
}
