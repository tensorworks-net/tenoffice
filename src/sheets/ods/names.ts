// Named ranges and expressions (§9.4.11), of the document and of single sheets, and what sheets say as attributes and we as
// names: which ranges are printed, and which rows and columns on every page.
import { quoteSheet, splitAddresses, parseAddress, toAddresses, toFormula } from '../../core/odf/addresses.ts';
import { parseKept } from '../../core/odf/kept.ts';
import { child, elements, serialize, xml, type XmlElement } from '../../core/package/xml.ts';
import type { DefinedName, Sheet } from '../model.ts';
import { columnName, sameName } from '../refs.ts';
import { inName } from '../formula/rewrite.ts';
import type { Books } from './books.ts';
import { originOf } from './conditions.ts';
import { movedFormula, toOpenFormula, type FormulaPlace } from './formulas.ts';

export const AREA = '_xlnm.Print_Area', TITLES = '_xlnm.Print_Titles';
const FIRST = { row: 0, column: 0 };
// The same once more, for programs that read names only
const DOUBLED = /^_?FilterDatabase$|^(?:Excel_BuiltIn_|_xlnm\.)/i;
// What Excel writes of a sheet instead of the attributes
const PRINTED = /^Print_(?:Area|Titles)$/i;

export function readNames(parent: XmlElement | undefined, books: Books, sheet?: Pick<Sheet, 'id' | 'name'>): DefinedName[] {
  return [...elements(child(parent, 'table:named-expressions'))].flatMap((element): DefinedName[] => {
    const { attributes } = element, name = attributes['table:name'] ?? '', baseCell = attributes['table:base-cell-address'], base = originOf(baseCell) ?? FIRST;
    if (!name || DOUBLED.test(name)) return [];
    const home = parseAddress(baseCell)?.sheet ?? sheet?.name, usable = attributes['table:range-usable-as'];
    // Places are said as the base cell sees them; ours is always the first cell
    const formula = element.name === 'table:named-range' ? toFormula(attributes['table:cell-range-address'])?.replace(/^(?=[$A-Z\d])(?![^!]*!)/i, home === undefined ? '' : `${quoteSheet(home)}!`)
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
