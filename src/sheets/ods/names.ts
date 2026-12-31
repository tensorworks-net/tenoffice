// Named ranges and expressions (§9.4.11), of the document and of single sheets, and what sheets say as attributes and we as
// names: which ranges are printed, and which rows and columns on every page.
import { applyAll } from '../../core/document/op.ts';
import { quoteSheet, splitAddresses, parseAddress, toAddresses, toFormula } from '../../core/odf/addresses.ts';
import { parseKept } from '../../core/odf/kept.ts';
import { child, elements, serialize, xml, type XmlElement } from '../../core/package/xml.ts';
import { rewriteFormulas } from '../edit/table-cells.ts';
import type { DefinedName, Sheet, Workbook } from '../model.ts';
import { columnName, parseCell, prefixName, sameName } from '../refs.ts';
import type { Node } from '../formula/ast.ts';
import { tryParse } from '../formula/parse.ts';
import { print } from '../formula/print.ts';
import { inName } from '../formula/rewrite.ts';
import { rewrite } from '../formula/tokens.ts';
import type { Books } from './books.ts';
import { originOf } from './conditions.ts';
import { movedFormula, toOpenFormula, type FormulaPlace } from './formulas.ts';

export const AREA = '_xlnm.Print_Area', TITLES = '_xlnm.Print_Titles';
const FIRST = { row: 0, column: 0 };
// The same once more, for programs that read names only
const DOUBLED = /^_?FilterDatabase$|^(?:Excel_BuiltIn_|_xlnm\.)/i;
// What Excel writes of a sheet instead of the attributes
const PRINTED = /^Print_(?:Area|Titles)$/i;

// Calc's database name covers the header and total too. Excel's unqualified table
// name covers data rows only. A local parameter can hide a database of the same name.
function withHeaders(formula: string, tables: ReadonlySet<string>, locals: ReadonlySet<string> | undefined): string {
  if (!tables.size) return formula;
  if (!/\b(?:LET|LAMBDA)\s*\(/i.test(formula)) {
    return rewrite(formula, ({ type, text }) => type === 'name' && tables.has(text.toLowerCase()) && !locals?.has(text.toLowerCase()) ? text + '[#All]' : text);
  }
  let changed = false;
  const tree = tryParse(formula);
  if (!tree) return formula;
  function expand(node: Node, known: ReadonlySet<string>): string | undefined {
    if (node.type === 'name' && !node.sheet && !node.prefix && tables.has(node.name.toLowerCase()) && !known.has(node.name.toLowerCase())) {
      changed = true;
      return node.name + '[#All]';
    }
    if (node.type !== 'call' || !node.name || !/^(?:LET|LAMBDA)$/i.test(node.name)) return undefined;
    const own = new Set(known), lambda = node.name.toUpperCase() === 'LAMBDA';
    const args = node.args.map((arg, i) => {
      if (i < node.args.length - 1 && (lambda || i % 2 === 0)) {
        if (lambda && arg.type === 'name') own.add(arg.name.toLowerCase());
        return print(arg);
      }
      const value = print(arg, (part) => expand(part, own));
      const name = node.args[i - 1];
      if (!lambda && i % 2 && name?.type === 'name') own.add(name.name.toLowerCase());
      return value;
    });
    return (node.prefix ?? '') + node.name + '(' + args.join(',') + ')';
  }
  const names = locals ?? new Set<string>(), result = print(tree, (part) => expand(part, names));
  return changed ? result : formula;
}

// Old Calc files may have names in columns beyond the old grid. Give them
// names Excel can open without a conflict, across all scopes (tdf#170292).
export function safeNames(workbook: Workbook, books: Books): Workbook {
  const taken = new Set(workbook.names.map(({ name }) => name.toLowerCase()));
  const aliases = new Map<string, string>();
  for (const { name } of workbook.names) {
    if (!/^[A-Z]{1,3}\d{1,7}$/i.test(name) || !parseCell(name) || aliases.has(name.toLowerCase())) continue;
    let safe = '_' + name, suffix = 1;
    while (taken.has(safe.toLowerCase())) safe = '_' + name + '_' + suffix++;
    aliases.set(name.toLowerCase(), safe);
    taken.add(safe.toLowerCase());
  }
  const tables = new Set(workbook.sheets.flatMap((sheet) => (sheet.tables ?? []).map(({ name }) => name.toLowerCase()))
    .filter((name) => books.names.has(name)));
  const locals = new Map<string, Set<string>>();
  if (tables.size) for (const { name, sheet } of workbook.names) {
    const key = name.toLowerCase();
    if (!tables.has(key)) continue;
    if (sheet === undefined) tables.delete(key);
    else {
      const own = locals.get(sheet) ?? new Set<string>();
      own.add(key);
      locals.set(sheet, own);
    }
  }
  if (!aliases.size && !books.hasCellNames && !tables.size) return workbook;
  const names = workbook.names.map((one) => ({ ...one, name: aliases.get(one.name.toLowerCase()) ?? one.name }));
  const book = { ...workbook, names };
  const sheets = new Set(workbook.sheets.map((sheet) => sheet.name.toLowerCase()));
  const rename = (formula: string) => !formula.includes('.') ? formula : rewrite(formula, ({ type, text }) => {
    if (type !== 'name') return text;
    const mark = text.lastIndexOf('_xlnm.');
    if (mark === 0 || (mark > 0 && text[mark - 1] === '!')) {
      const raw = text.slice(mark + 6);
      if (parseCell(raw)) return text.slice(0, mark) + (aliases.get(raw.toLowerCase()) ?? raw);
    }
    // Calc also writes a local name as Sheet2.num2.
    const dot = text.lastIndexOf('.'), sheet = text.slice(0, dot);
    const alias = dot > 0 && aliases.get(text.slice(dot + 1).toLowerCase());
    return alias && !taken.has(text.toLowerCase()) && sheets.has(sheet.toLowerCase()) ? prefixName({ sheet }) + alias : text;
  });
  const ops = rewriteFormulas(book, (formula, { sheet }) => withHeaders(rename(formula), tables, sheet === undefined ? undefined : locals.get(book.sheets[sheet]!.id)));
  return applyAll(book, ops);
}

export function readNames(parent: XmlElement | undefined, books: Books, sheet?: Pick<Sheet, 'id' | 'name'>): DefinedName[] {
  return [...elements(child(parent, 'table:named-expressions'))].flatMap((element): DefinedName[] => {
    const { attributes } = element, name = attributes['table:name'] ?? '', baseCell = attributes['table:base-cell-address'], base = originOf(baseCell) ?? FIRST;
    if (!name || DOUBLED.test(name)) return [];
    const usable = attributes['table:range-usable-as'];
    // The base cell fixes relative rows and columns. A leading dot in a global range means the sheet where the
    // name is used, even when the base is on another sheet (tdf#113991). A local name has its own sheet.
    const range = element.name === 'table:named-range' ? toFormula(attributes['table:cell-range-address']) : undefined;
    const formula = range !== undefined ? inName(range, sheet?.name)
      : element.name === 'table:named-expression' ? inName(books.formula(attributes['table:expression'] ?? '')) : undefined;
    if (formula === undefined) return [];
    const uses = usable && usable !== 'none' && usable !== 'hidden' ? { extra: serialize(xml('table:named-range', { 'table:range-usable-as': usable })) } : {};
    const isPrinted = sheet !== undefined && PRINTED.test(name), shown = isPrinted ? formula.replace(/^\(([^()]*)\)$/, '$1') : formula;
    return [{ name: isPrinted ? `_xlnm.${name}` : name, formula: movedFormula(shown, base, FIRST), ...(sheet && { sheet: sheet.id }), ...((attributes['loext:hidden'] === 'true' || usable?.includes('hidden')) && { hidden: true }), ...uses }];
  });
}

export function printNames({ id, name }: Pick<Sheet, 'id' | 'name'>, ranges: string | undefined, rows: readonly [number, number] | undefined, columns: readonly [number, number] | undefined): DefinedName[] {
  const prefix = `${quoteSheet(name)}!`, areas = splitAddresses(ranges).flatMap((part) => { const cells = parseAddress(part)?.cells; return cells ? [prefix + cells.replaceAll('$', '').replace(/[A-Z]+|\d+/g, '$$$&')] : []; });
  const titles = [...(columns ? [`${prefix}$${columnName(columns[0])}:$${columnName(columns[1])}`] : []), ...(rows ? [`${prefix}$${rows[0] + 1}:$${rows[1] + 1}`] : [])];
  return [...(areas.length ? [{ name: AREA, formula: areas.join(','), sheet: id }] : []), ...(titles.length ? [{ name: TITLES, formula: titles.join(','), sheet: id }] : [])];
}

const isName = (known: DefinedName, name: string): boolean => sameName(known.name.replace(/^_xlnm\./i, ''), name.slice(6));

// What the attribute of the table says of its print area.
export function printRanges(names: readonly DefinedName[], sheet: Pick<Sheet, 'id' | 'name'>): string | undefined {
  const formula = names.find((known) => known.sheet === sheet.id && isName(known, AREA))?.formula;
  return formula === undefined ? undefined : toAddresses(formula, sheet.name)?.replaceAll('$', '');
}

// Names for one sheet, or for all with `sheet` undefined. Those that are written elsewhere are left out.
export function writeNames(names: readonly DefinedName[], sheet: string | undefined, place: Omit<FormulaPlace, 'row' | 'column' | 'sheet'>): XmlElement | undefined {
  const { sheets } = place.workbook, index = Math.max(0, sheets.findIndex(({ id }) => id === sheet)), home = sheets[index]!, base = `$${quoteSheet(home.name)}.$A$1`;
  const written = names.filter((name) => name.sheet === sheet && !name.macro && !/^_xlnm\./i.test(name.name)).flatMap((one): XmlElement[] => {
    const { name, formula, hidden, extra } = one, [kept] = extra ? parseKept(extra) : [];
    if (kept?.name === 'table:database-range') return [];
    const range = /^(?:'(?:[^'[]|'')*'|[^'!:,[]+)!\$[A-Z]+\$\d+(?::\$[A-Z]+\$\d+)?$/i.test(formula) ? toAddresses(formula) : undefined, more = { 'loext:hidden': hidden ? 'true' : undefined };
    if (range === undefined) return [xml('table:named-expression', { 'table:name': name, 'table:base-cell-address': base, 'table:expression': toOpenFormula(formula, { ...place, sheet: index, ...FIRST }), ...more })]; // without its `of:=` Excel takes it for a text
    return [xml('table:named-range', { 'table:name': name, 'table:base-cell-address': base, 'table:cell-range-address': `$${range.replace(/:(?=\S)/, ':$')}`, 'table:range-usable-as': kept?.name === 'table:named-range' ? kept.attributes['table:range-usable-as'] : undefined, ...more })];
  });
  return written.length ? xml('table:named-expressions', null, written) : undefined;
}
