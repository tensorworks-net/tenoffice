// Reads of spreadsheets only what calculating needs: cells with their formulas and results, names and tables. For the
// tests of formulas, which should not depend on the readers proper.
import { gunzipSync } from 'node:zlib';
import { attribute as attr, child, elements, isElement, parseXml, textContent, type XmlElement, type XmlNode } from '../src/core/package/xml.ts';
import { Package } from '../src/core/package/opc.ts';
import { readZip } from '../src/core/package/zip.ts';
import { copier } from '../src/sheets/formula/rewrite.ts';
import { fromOpenFormula } from '../src/sheets/formula/openformula.ts';
import { toSerial } from '../src/sheets/formula/dates.ts';
import { GridBuilder } from '../src/sheets/grid.ts';
import type { Cell, DefinedName, ErrorCode, ExternalBook, Scalar, Sheet, SheetTable, Workbook } from '../src/sheets/model.ts';
import { cellName, parseCell } from '../src/sheets/refs.ts';
import { readFormula } from '../src/sheets/xlsx/formula.ts';

const FILTERED = { columns: { 0: { type: 'values', values: [] } } } as const; // by what is not of interest here

const workbook = (parts: Pick<Workbook, 'sheets' | 'names' | 'calculation'> & Partial<Workbook>): Workbook =>
  ({ kind: 'sheets', media: {}, properties: {}, styles: {}, theme: {} as Workbook['theme'], ...parts });

export function readAny(name: string, data: Uint8Array): Workbook | undefined {
  if (data[0] === 0x1f && data[1] === 0x8b) data = gunzipSync(data);
  if (/\.(fods|xml)$/i.test(name)) return readOds(parseXml(data));
  if (/\.(ods|ots)$/i.test(name)) {
    const entry = readZip(data).get('content.xml');
    return entry && readOds(parseXml(entry.read()));
  }
  return /\.(xlsx|xlsm|xltx|xltm)$/i.test(name) ? readXlsx(Package.read(data)) : undefined;
}

// ---- xlsx ----

function readXlsx(source: Package): Workbook | undefined {
  const target = (from: string, id: string | undefined): string | undefined => source.relationship(from, id)?.target;
  const main = source.related('/', 'officeDocument');
  const root = main && source.xml(main);
  if (!main || !root) return undefined;
  const strings = [...elements(source.xml(source.related(main, 'sharedStrings') ?? ''), 'x:si')].map(richText);
  const metadata = source.xml(source.related(main, 'sheetMetadata') ?? '');
  const isDynamic = metadata !== undefined && JSON.stringify(metadata).includes('XLDAPR');
  const formats = numberFormats(source.xml(source.related(main, 'styles') ?? ''));
  const sheets: Sheet[] = [];
  for (const one of elements(child(root, 'x:sheets'), 'x:sheet')) {
    const path = target(main, attr(one, 'r:id'));
    const sheet = path === undefined ? undefined : source.xml(path), grid = new GridBuilder();
    if (sheet?.name === 'x:worksheet') readCells(sheet, strings, isDynamic, formats, grid);
    const tables = path === undefined ? [] : source.relationships(path).filter(({ type }) => type === 'table').flatMap((relation) => readTable(source.xml(relation.target)));
    const filter = child(sheet, 'x:autoFilter');
    sheets.push({
      id: `${sheets.length}`, name: attr(one, 'name') ?? '', grid: grid.build(), tables,
      ...(filter && { filter: { range: attr(filter, 'ref') ?? '', ...(child(filter, 'x:filterColumn') && FILTERED) } }),
    });
  }
  const names = [...elements(child(root, 'x:definedNames'), 'x:definedName')].map((name): DefinedName => ({
    name: (attr(name, 'name') ?? '').replace(/^_xlnm\./, ''), formula: readFormula(textContent(name)), ...(attr(name, 'localSheetId') && { sheet: attr(name, 'localSheetId')! }),
    ...((attr(name, 'function') === '1' || attr(name, 'vbProcedure') === '1') && { macro: true }),
  }));
  const externals = [...elements(child(root, 'x:externalReferences'), 'x:externalReference')].map((one) => readExternal(source, target(main, attr(one, 'r:id')) ?? ''));
  const settings = child(root, 'x:calcPr');
  return workbook({
    sheets, names, externals,
    calculation: {
      date1904: isOn(attr(child(root, 'x:workbookPr'), 'date1904')), iterate: isOn(attr(settings, 'iterate')), precisionAsDisplayed: attr(settings, 'fullPrecision') === '0',
      ...(attr(settings, 'iterateCount') && { maxIterations: Number(attr(settings, 'iterateCount')) }), ...(attr(settings, 'iterateDelta') && { maxChange: Number(attr(settings, 'iterateDelta')) }),
    },
  });
}
const isOn = (text: string | undefined): boolean => text === '1' || text === 'true';
const unescaped = (text: string): string => text.replace(/_x([\da-fA-F]{4})_/g, (_, code: string) => String.fromCharCode(parseInt(code, 16)));
const richText = (item: XmlElement): string => unescaped([...elements(item)].map((part) => (part.name === 'x:t' ? textContent(part) : part.name === 'x:r' ? textContent(child(part, 'x:t')) : '')).join(''));

const BUILTIN: Readonly<Record<string, string>> = {
  1: '0', 2: '0.00', 3: '#,##0', 4: '#,##0.00', 9: '0%', 10: '0.00%', 11: '0.00E+00', 12: '# ?/?', 13: '# ??/??', 14: 'm/d/yyyy', 15: 'd-mmm-yy', 16: 'd-mmm', 17: 'mmm-yy', 18: 'h:mm AM/PM',
  19: 'h:mm:ss AM/PM', 20: 'h:mm', 21: 'h:mm:ss', 22: 'm/d/yyyy h:mm', 37: '#,##0 ;(#,##0)', 38: '#,##0 ;[Red](#,##0)', 39: '#,##0.00;(#,##0.00)', 40: '#,##0.00;[Red](#,##0.00)', 45: 'mm:ss', 46: '[h]:mm:ss', 47: 'mm:ss.0', 48: '##0.0E+0', 49: '@',
};
function numberFormats(styles: XmlElement | undefined): (string | undefined)[] {
  const codes = new Map([...elements(child(styles, 'x:numFmts'), 'x:numFmt')].map((one) => [attr(one, 'numFmtId'), attr(one, 'formatCode')]));
  return [...elements(child(styles, 'x:cellXfs'), 'x:xf')].map((one) => codes.get(attr(one, 'numFmtId')) ?? BUILTIN[attr(one, 'numFmtId') ?? '']);
}

function readCells(sheet: XmlElement, strings: readonly string[], isDynamic: boolean, formats: readonly (string | undefined)[], grid: GridBuilder): void {
  const shared = new Map<string, { row: number; column: number; copy: ReturnType<typeof copier> }>();
  let row = -1;
  for (const line of elements(child(sheet, 'x:sheetData'), 'x:row')) {
    row = Number(attr(line, 'r') ?? row + 2) - 1;
    if (isOn(attr(line, 'hidden'))) grid.rows(row, 1, { hidden: true });
    let column = -1;
    for (const c of elements(line, 'x:c')) {
      column = parseCell(attr(c, 'r') ?? '')?.column ?? column + 1;
      const type = attr(c, 't'), text = child(c, 'x:v') && textContent(child(c, 'x:v')), f = child(c, 'x:f');
      const value: Scalar | undefined = type === 'inlineStr' ? richText(child(c, 'x:is')!) : text === undefined ? undefined : type === 's' ? strings[Number(text)] ?? '' : type === 'str' ? unescaped(text)
        : type === 'b' ? text === '1' : type === 'e' ? { error: text as ErrorCode } : type === 'd' ? text : text === '' ? undefined : Number(text);
      let formula = f && textContent(f) ? readFormula(textContent(f)) : undefined;
      const ref = attr(f, 'ref'), index = attr(f, 'si');
      if (attr(f, 't') === 'shared' && index !== undefined) {
        const first = shared.get(index);
        if (formula !== undefined && ref) shared.set(index, { row, column, copy: copier(formula) });
        else if (first) formula = first.copy(row - first.row, column - first.column);
      }
      const table = attr(f, 't') === 'dataTable' && ref ? {
        range: ref, ...(isOn(attr(f, 'dt2D')) ? { rowInput: attr(f, 'r1')!, columnInput: attr(f, 'r2')! } : isOn(attr(f, 'dtr')) ? { rowInput: attr(f, 'r1')! } : { columnInput: attr(f, 'r1')! }),
      } : undefined;
      const number = formats[Number(attr(c, 's') ?? 0)];
      const cell: Cell = {
        ...(value !== undefined && { value }), ...(table ? { table } : formula !== undefined && { formula }), ...(number && { format: { number } }),
        ...(attr(f, 't') === 'array' && ref && { array: ref, ...(isDynamic && attr(c, 'cm') && { dynamic: true }) }),
      };
      if (cell.value !== undefined || cell.formula !== undefined || cell.table) grid.cell(row, column, cell);
    }
  }
}

function readTable(table: XmlElement | undefined): SheetTable[] {
  if (!table) return [];
  const filter = child(table, 'x:autoFilter');
  return [{
    ...(filter && { filter: { range: attr(filter, 'ref') ?? '', ...(child(filter, 'x:filterColumn') && FILTERED) } }),
    id: attr(table, 'id') ?? '', name: attr(table, 'displayName') ?? attr(table, 'name') ?? '', range: attr(table, 'ref') ?? '', header: attr(table, 'headerRowCount') !== '0',
    totals: Number(attr(table, 'totalsRowCount') ?? 0) > 0, columns: [...elements(child(table, 'x:tableColumns'), 'x:tableColumn')].map((one) => ({ name: (attr(one, 'name') ?? '').replace(/_x000a_/gi, '\n') })),
  }];
}

function readExternal(source: Package, path: string): ExternalBook {
  const book = child(source.xml(path), 'x:externalBook');
  const names = [...elements(child(book, 'x:sheetNames'), 'x:sheetName')].map((one) => attr(one, 'val') ?? '');
  const data = new Map([...elements(child(book, 'x:sheetDataSet'), 'x:sheetData')].map((one) => [Number(attr(one, 'sheetId')), one]));
  return {
    target: source.relationships(path)[0]?.target ?? '',
    sheets: names.map((name, i) => ({
      name, cells: Object.fromEntries([...elements(data.get(i), 'x:row')].flatMap((row) => [...elements(row, 'x:cell')].map((cell) => {
        const text = textContent(child(cell, 'x:v')), type = attr(cell, 't');
        return [attr(cell, 'r') ?? '', type === 'str' ? text : type === 'b' ? text === '1' : type === 'e' ? { error: text as ErrorCode } : Number(text)] as const;
      }))),
    })),
    names: [...elements(child(book, 'x:definedNames'), 'x:definedName')].map((one) => ({ name: attr(one, 'name') ?? '', ...(attr(one, 'refersTo') && { formula: attr(one, 'refersTo')! }) })),
  };
}

// ---- ods ----

// LibreOffice has numbers for errors that Excel would call #VALUE! or #NUM! or something else: any error is as good.
export const SOME_ERROR: ErrorCode = '#UNKNOWN!';

function readOds(root: XmlElement): Workbook | undefined {
  const spreadsheet = child(child(root, 'office:body'), 'office:spreadsheet');
  if (!spreadsheet) return undefined;
  const settings = child(spreadsheet, 'table:calculation-settings');
  const iteration = child(settings, 'table:iteration');
  const date1904 = attr(child(settings, 'table:null-date'), 'table:date-value') === '1904-01-01';
  const sheets: Sheet[] = [];
  const names: DefinedName[] = [];
  for (const table of elements(spreadsheet, 'table:table')) {
    const grid = new GridBuilder(), id = `${sheets.length}`;
    readOdsRows(table, grid, date1904);
    names.push(...readOdsNames(child(table, 'table:named-expressions'), id));
    const isFiltered = [...odsRows(table)].some((row) => attr(row, 'table:visibility') === 'filter');
    sheets.push({ id, name: attr(table, 'table:name') ?? '', grid: grid.build(), ...(isFiltered && { filter: { range: 'A1:A1048576', ...FILTERED } }) });
  }
  names.push(...readDatabases(child(spreadsheet, 'table:database-ranges')), ...readOdsNames(child(spreadsheet, 'table:named-expressions')));
  return workbook({
    sheets, names, calculation: {
      date1904, iterate: attr(iteration, 'table:status') === 'enable', precisionAsDisplayed: attr(settings, 'table:precision-as-shown') === 'true',
      ...(attr(iteration, 'table:steps') && { maxIterations: Number(attr(iteration, 'table:steps')) }), ...(attr(iteration, 'table:maximum-difference') && { maxChange: Number(attr(iteration, 'table:maximum-difference')) }),
    },
  });
}
// What databases are called can be used like a name.
const readDatabases = (list: XmlElement | undefined): DefinedName[] => [...elements(list, 'table:database-range')].flatMap((one) => {
  const name = attr(one, 'table:name'), range = attr(one, 'table:target-range-address');
  return name === undefined || range === undefined ? [] : [{ name, formula: fromOpenFormula(`of:=[${range.replace(/\.([A-Z]+)(\d+)(?=:|$)/g, '.$$$1$$$2')}]`) }]; // it does not move with the cell
});
const readOdsNames = (list: XmlElement | undefined, sheet?: string): DefinedName[] => [...elements(list)].flatMap((one) => {
  const name = attr(one, 'table:name'), range = attr(one, 'table:cell-range-address'), expression = attr(one, 'table:expression');
  if (name === undefined || (range === undefined && expression === undefined)) return [];
  return [{ name, formula: fromOpenFormula(expression ?? `of:=[${range}]`), ...(sheet !== undefined && { sheet }) }];
});

function* odsRows(parent: XmlElement): Generator<XmlElement> {
  for (const one of elements(parent)) {
    if (one.name === 'table:table-row') yield one;
    else if (/^table:table-(header-rows|row-group|rows)$/.test(one.name)) yield* odsRows(one);
  }
}
function readOdsRows(table: XmlElement, grid: GridBuilder, date1904: boolean): void {
  let row = 0;
  for (const line of odsRows(table)) {
    const rows = Number(attr(line, 'table:number-rows-repeated') ?? 1);
    if (/collapse|filter/.test(attr(line, 'table:visibility') ?? '')) grid.rows(row, rows, { hidden: true });
    if (rows < 5000) {
      for (let r = row; r < row + rows; r++) {
        let column = 0;
        for (const c of elements(line)) {
          const columns = Number(attr(c, 'table:number-columns-repeated') ?? 1);
          const cell = columns < 5000 ? readOdsCell(c, r, column, date1904) : undefined;
          for (let i = 0; cell && i < columns; i++) grid.cell(r, column + i, cell);
          column += columns;
        }
      }
    }
    row += rows;
  }
}
const paragraph = (node: XmlNode): string => (!isElement(node) ? textContent(node) : node.name === 'text:s' ? ' '.repeat(Number(attr(node, 'text:c') ?? 1))
  : node.name === 'text:tab' ? '\t' : node.name === 'text:line-break' ? '\n' : node.children.map(paragraph).join(''));
function readOdsCell(cell: XmlElement, row: number, column: number, date1904: boolean): Cell | undefined {
  const formula = attr(cell, 'table:formula'), type = attr(cell, 'office:value-type'), text = [...elements(cell, 'text:p')].map(paragraph).join('\n');
  let value: Scalar | undefined;
  if (attr(cell, 'calcext:value-type') === 'error' || (formula && /^(#(N\/A|DIV\/0!|VALUE!|REF!|NAME\?|NUM!|NULL!)|Err:\d+)$/.test(text))) value = { error: /^#(N\/A|DIV\/0!|REF!|NAME\?|NULL!)/.test(text) ? text as ErrorCode : SOME_ERROR };
  else if (type === 'float' || type === 'percentage' || type === 'currency') value = Number(attr(cell, 'office:value'));
  else if (type === 'boolean') value = /^\d/.test(attr(cell, 'office:boolean-value') ?? '') ? Number(attr(cell, 'office:boolean-value')) : attr(cell, 'office:boolean-value') === 'true';
  else if (type === 'string') value = attr(cell, 'office:string-value') ?? text;
  else if (type === 'date') {
    const [, y, m, d, h, min, s] = (attr(cell, 'office:date-value') ?? '').match(/^(-?\d+)-(\d+)-(\d+)(?:T(\d+):(\d+):([\d.]+))?/) ?? [];
    value = toSerial(Number(y), Number(m), Number(d), date1904) + (Number(h ?? 0) + Number(min ?? 0) / 60 + Number(s ?? 0) / 3600) / 24;
  } else if (type === 'time') {
    const [, sign, h, min, s] = (attr(cell, 'office:time-value') ?? '').match(/^(-?)PT(\d+)H(\d+)M([\d.]+)S/) ?? [];
    value = ((Number(h) + Number(min) / 60 + Number(s) / 3600) / 24) * (sign ? -1 : 1);
  }
  const rows = Number(attr(cell, 'table:number-matrix-rows-spanned') ?? 0), columns = Number(attr(cell, 'table:number-matrix-columns-spanned') ?? 0);
  if (value === undefined && formula === undefined) return undefined;
  return {
    ...(value !== undefined && { value }), ...(formula !== undefined && { formula: fromOpenFormula(formula) }),
    ...(rows > 0 && { array: `${cellName(row, column)}:${cellName(row + rows - 1, column + columns - 1)}` }),
  };
}
