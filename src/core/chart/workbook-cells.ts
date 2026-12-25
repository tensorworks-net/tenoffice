// As much of a workbook as a chart's data need: cells of its sheets are read and set, in files of any origin, and all else in
// them stays as it is. (Workbooks proper are in src/sheets, which charts of slides and texts should not have to bring along.)
import type { DataValue } from './model.ts';
import { Package } from '../package/opc.ts';
import { attribute, child, elements, isElement, textContent, writeXml, xml, type XmlElement, type XmlNode } from '../package/xml.ts';

// ---- places ----

export interface Area {
  readonly sheet: string;
  readonly row: number;                             // from 0
  readonly column: number;
  readonly rows: number;
  readonly columns: number;
}

export const columnName = (column: number): string => (column < 26 ? '' : columnName(Math.floor(column / 26) - 1)) + String.fromCharCode(65 + (column % 26));
const columnOf = (letters: string): number => [...letters.toUpperCase()].reduce((all, letter) => all * 26 + letter.charCodeAt(0) - 64, 0) - 1;
const nameOf = (row: number, column: number): string => `${columnName(column)}${row + 1}`;

// 'Sheet1!$A$2:$B$9'. Undefined for anything that is not one area on a sheet of the same workbook.
export function areaOf(formula: string | undefined): Area | undefined {
  const found = /^=?(?:'((?:[^'[\]]|'')+)'|([^\s'!,()[\]]+))!\$?([A-Z]{1,3})\$?(\d{1,7})(?::\$?([A-Z]{1,3})\$?(\d{1,7}))?$/i.exec(formula?.trim() ?? '');
  if (!found) return undefined;
  const [, quoted, plain, left, top, right = left, bottom = top] = found, columns = [columnOf(left!), columnOf(right!)].sort((a, b) => a - b), rows = [Number(top) - 1, Number(bottom) - 1].sort((a, b) => a - b);
  return { sheet: quoted?.replaceAll("''", "'") ?? plain!, row: rows[0]!, column: columns[0]!, rows: rows[1]! - rows[0]! + 1, columns: columns[1]! - columns[0]! + 1 };
}

export function formulaOf({ sheet, row, column, rows, columns }: Area): string {
  const name = /^[\p{L}_][\p{L}\d_.]*$/u.test(sheet) && !/^([A-Z]{1,3}\d+|R\d*C\d*|R|C)$/i.test(sheet) ? sheet : `'${sheet.replaceAll("'", "''")}'`;
  const from = `$${columnName(column)}$${row + 1}`, to = `$${columnName(column + columns - 1)}$${row + rows}`;
  return `${name}!${from}${from === to ? '' : `:${to}`}`;
}

// ---- cells ----

const ERROR = /^#(N\/A|DIV\/0!|REF!|VALUE!|NAME\?|NUM!|NULL!)$/;

class Strings {
  readonly #items: XmlElement[];
  readonly #texts: string[];
  #known: Map<string, number> | undefined;
  changed = false;

  constructor(root: XmlElement | undefined) {
    this.#items = [...elements(root, 'x:si')];
    this.#texts = this.#items.map((item) => [...elements(item)].map((part) => (part.name === 'x:t' ? textContent(part) : part.name === 'x:r' ? textContent(child(part, 'x:t')) : '')).join(''));
  }

  text = (index: number): string => this.#texts[index] ?? '';

  add(text: string): number {
    this.#known ??= new Map(this.#texts.map((known, i) => [known, i]));
    let index = this.#known.get(text);
    if (index === undefined) {
      this.#known.set(text, (index = this.#items.length));
      this.#items.push(xml('x:si', null, xml('x:t', /^\s|\s$|\n/.test(text) ? { 'xml:space': 'preserve' } : null, text)));
      this.#texts.push(text);
      this.changed = true;
    }
    return index;
  }

  xml = (): XmlElement => xml('x:sst', { uniqueCount: this.#items.length }, this.#items);
}

type Row = { attributes: Record<string, string>; cells: Map<number, XmlElement> };

export class Sheet {
  readonly name: string;
  readonly part: string;
  readonly #root: XmlElement;
  readonly #rows = new Map<number, Row>();
  readonly #strings: Strings;
  changed = false;
  lostFormula = false;

  constructor(name: string, part: string, root: XmlElement, strings: Strings) {
    this.name = name;
    this.part = part;
    this.#root = root;
    this.#strings = strings;
    let r = -1;
    for (const row of elements(child(root, 'x:sheetData'), 'x:row')) {
      r = Number(attribute(row, 'r') ?? r + 2) - 1;
      const cells = new Map<number, XmlElement>();
      let c = -1;
      for (const cell of elements(row, 'x:c')) {
        c = columnOf(/^[A-Z]+/i.exec(attribute(cell, 'r') ?? '')?.[0] ?? columnName(c + 1));
        cells.set(c, cell);
      }
      this.#rows.set(r, { attributes: { ...row.attributes }, cells });
    }
  }

  // Behind the last cell with something in it.
  get end(): { readonly row: number; readonly column: number } {
    let row = 0, column = 0;
    for (const [r, { cells }] of this.#rows) for (const c of cells.keys()) if ((r >= row || c >= column) && this.get(r, c) !== null) { row = Math.max(row, r + 1); column = Math.max(column, c + 1); }
    return { row, column };
  }

  get(row: number, column: number): DataValue {
    const cell = this.#rows.get(row)?.cells.get(column);
    if (!cell) return null;
    const type = attribute(cell, 't'), said = child(cell, 'x:v'), text = textContent(said);
    if (type === 'inlineStr') return textContent(child(cell, 'x:is'));
    if (!said || (text === '' && type !== 'str')) return null;
    if (type === 's') return this.#strings.text(Number(text));
    return type === 'str' || type === 'e' ? text : type === 'b' ? (text === '1' ? 'TRUE' : 'FALSE') : Number(text);
  }

  style = (row: number, column: number): string | undefined => attribute(this.#rows.get(row)?.cells.get(column), 's');

  // A cell that says the same already stays as it is, with the formula it may have.
  set(row: number, column: number, value: DataValue, style = this.style(row, column)): void {
    const old = this.#rows.get(row)?.cells.get(column);
    if (this.get(row, column) === value && (value === null || this.style(row, column) === style)) return;
    this.changed = true;
    if (old) this.#release(old);
    let line = this.#rows.get(row);
    if (!line) this.#rows.set(row, (line = { attributes: { r: String(row + 1) }, cells: new Map() }));
    if (value === null && style === undefined) { line.cells.delete(column); return; }
    const isText = typeof value === 'string', isError = isText && ERROR.test(value);
    line.cells.set(column, xml('x:c', { r: nameOf(row, column), s: style, t: isError ? 'e' : isText ? 's' : undefined },
      value !== null && xml('x:v', null, String(isText && !isError ? this.#strings.add(value) : value))));
  }

  // The formula goes. If others say "the same as there", theirs go too: their values stay.
  #release(cell: XmlElement): void {
    const formula = child(cell, 'x:f');
    if (!formula) return;
    this.lostFormula = true;
    if (attribute(formula, 't') !== 'shared' || attribute(formula, 'ref') === undefined) return;
    for (const { cells } of this.#rows.values()) for (const [column, other] of cells) {
      const own = child(other, 'x:f');
      if (own && attribute(own, 't') === 'shared' && attribute(own, 'si') === attribute(formula, 'si')) cells.set(column, { ...other, children: other.children.filter((node) => node !== own) });
    }
  }

  get hasFormulas(): boolean {
    for (const { cells } of this.#rows.values()) for (const cell of cells.values()) if (child(cell, 'x:f')) return true;
    return false;
  }

  // `without` are ids of tables that are gone.
  xml(without: ReadonlySet<string>): XmlElement {
    const rows = [...this.#rows].filter(([, { cells, attributes }]) => cells.size || Object.keys(attributes).length > 1).sort(([a], [b]) => a - b).map(([, { attributes: { spans: _, ...attributes }, cells }]) =>
      xml('x:row', attributes, [...cells].sort(([a], [b]) => a - b).map(([, cell]) => cell)));
    return {
      ...this.#root,
      children: this.#root.children.flatMap((node): XmlNode[] => {
        if (!isElement(node)) return [node];
        if (node.name === 'x:dimension') return [];
        if (node.name === 'x:sheetData') return [xml('x:sheetData', null, rows)];
        if (node.name !== 'x:tableParts' || !without.size) return [node];
        const left = [...elements(node)].filter((part) => !without.has(attribute(part, 'r:id') ?? ''));
        return left.length ? [xml('x:tableParts', { count: left.length }, left)] : [];
      }),
    };
  }
}

// ---- workbooks ----

const TYPE = 'application/vnd.openxmlformats-officedocument.spreadsheetml.';
export const WORKBOOK_TYPE = `${TYPE}sheet`;

function blank(sheet: string): Package {
  const pack = new Package(), part = '/xl/worksheets/sheet1.xml', styles = '/xl/styles.xml', book = '/xl/workbook.xml';
  pack.relate('', 'officeDocument', book);
  const id = pack.relate(book, 'worksheet', part);
  pack.relate(book, 'styles', styles);
  put(pack, book, `${TYPE}sheet.main+xml`, xml('x:workbook', null, xml('x:bookViews', null, xml('x:workbookView')), xml('x:sheets', null, xml('x:sheet', { name: sheet, sheetId: 1, 'r:id': id }))));
  put(pack, part, `${TYPE}worksheet+xml`, xml('x:worksheet', null, xml('x:sheetData')));
  const none = xml('x:border', null, ...['left', 'right', 'top', 'bottom', 'diagonal'].map((side) => xml(`x:${side}`)));
  put(pack, styles, `${TYPE}styles+xml`, xml('x:styleSheet', null,
    xml('x:fonts', { count: 1 }, xml('x:font', null, xml('x:sz', { val: 11 }), xml('x:name', { val: 'Calibri' }), xml('x:family', { val: 2 }))),
    xml('x:fills', { count: 2 }, ['none', 'gray125'].map((patternType) => xml('x:fill', null, xml('x:patternFill', { patternType })))),
    xml('x:borders', { count: 1 }, none), xml('x:cellStyleXfs', { count: 1 }, xml('x:xf', { numFmtId: 0, fontId: 0, fillId: 0, borderId: 0 })),
    xml('x:cellXfs', { count: 1 }, xml('x:xf', { numFmtId: 0, fontId: 0, fillId: 0, borderId: 0, xfId: 0 })),
    xml('x:cellStyles', { count: 1 }, xml('x:cellStyle', { name: 'Normal', xfId: 0, builtinId: 0 }))));
  return pack;
}

// What a part says may be left out by those who do not know it has to be declared all the same.
const put = (pack: Package, part: string, type: string, root: XmlElement): void =>
  pack.set(part, type, writeXml(root, { prefix: 'x', declare: (attribute(root, 'mc:Ignorable') ?? '').split(/\s+/).filter(Boolean) }));

const BUILT_IN: Readonly<Record<string, number>> = { 'General': 0, '0': 1, '0.00': 2, '#,##0': 3, '#,##0.00': 4, '0%': 9, '0.00%': 10, 'm/d/yyyy': 14, 'd-mmm-yy': 15, 'd-mmm': 16, 'mmm-yy': 17 };

export class WorkbookFile {
  readonly #package: Package;
  readonly #part: string;
  readonly #strings: Strings;
  readonly #sheets = new Map<string, Sheet>();
  readonly #gone = new Map<Sheet, Set<string>>();   // tables, by the ids of their relationships
  readonly isNew: boolean;
  #root: XmlElement;

  private constructor(pack: Package, part: string, isNew = false) {
    this.isNew = isNew;
    this.#package = pack;
    this.#part = part;
    this.#root = pack.xml(part)!;
    const strings = pack.related(part, 'sharedStrings');
    this.#strings = new Strings(strings ? pack.xml(strings) : undefined);
  }

  // A new one if there is none, or if it is in a format that is not known here.
  static open(data: Uint8Array | undefined, sheet = 'Sheet1'): WorkbookFile {
    try {
      const pack = data && Package.read(data), part = pack?.related('', 'officeDocument');
      if (pack && part && pack.xml(part)?.name === 'x:workbook') { const file = new WorkbookFile(pack, part); if (file.names.length && file.sheet(file.names[0]!)) return file; }
    } catch { /* damaged, encrypted, or no workbook at all */ }
    return new WorkbookFile(blank(sheet), '/xl/workbook.xml', true);
  }

  get names(): readonly string[] {
    return [...elements(child(this.#root, 'x:sheets'), 'x:sheet')].filter((sheet) => this.#package.relationship(this.#part, attribute(sheet, 'r:id'))?.type === 'worksheet').map((sheet) => attribute(sheet, 'name') ?? '');
  }

  sheet(name: string): Sheet | undefined {
    const known = this.#sheets.get(name.toLowerCase());
    if (known) return known;
    const listed = [...elements(child(this.#root, 'x:sheets'), 'x:sheet')].find((sheet) => attribute(sheet, 'name')?.toLowerCase() === name.toLowerCase());
    const target = this.#package.relationship(this.#part, attribute(listed, 'r:id')), root = target?.type === 'worksheet' ? this.#package.xml(target.target) : undefined;
    if (!listed || !root) return undefined;
    const sheet = new Sheet(attribute(listed, 'name')!, target!.target, root, this.#strings);
    this.#sheets.set(name.toLowerCase(), sheet);
    return sheet;
  }

  set date1904(is: boolean) {
    const old = child(this.#root, 'x:workbookPr');
    if (['1', 'true'].includes(attribute(old, 'date1904') ?? '') === is) return;
    const { date1904: _, ...attributes } = old?.attributes ?? {}, next = xml('x:workbookPr', { ...attributes, ...(is && { date1904: '1' }) }, old?.children);
    const at = this.#root.children.findIndex((node) => isElement(node) && !['x:fileVersion', 'x:fileSharing', 'mc:AlternateContent', 'x:workbookPr'].includes(node.name));
    this.#root = { ...this.#root, children: old ? this.#root.children.map((node) => (node === old ? next : node)) : this.#root.children.toSpliced(Math.max(at, 0), 0, next) };
  }

  // The style of cells that show numbers in this format.
  format(code: string): string | undefined {
    if (code === 'General') return undefined;
    const part = this.#package.related(this.#part, 'styles'), root = part ? this.#package.xml(part) : undefined, xfs = child(root, 'x:cellXfs');
    if (!part || !root || !xfs) return undefined;
    const own = child(root, 'x:numFmts'), formats = [...elements(own, 'x:numFmt')];
    let id = BUILT_IN[code] ?? formats.find((one) => attribute(one, 'formatCode') === code)?.attributes['numFmtId'];
    const isNew = id === undefined, all = [...elements(xfs, 'x:xf')];
    id ??= Math.max(163, ...formats.map((one) => Number(attribute(one, 'numFmtId')))) + 1;
    const known = all.findIndex(({ attributes: { numFmtId, fontId, fillId, borderId } }) => numFmtId === String(id) && fontId === '0' && fillId === '0' && borderId === '0');
    if (known >= 0) return String(known);
    const numbers = xml('x:numFmts', { count: formats.length + 1 }, formats, xml('x:numFmt', { numFmtId: id, formatCode: code })), cells = xml('x:cellXfs', { count: all.length + 1 }, all, xml('x:xf', { numFmtId: id, fontId: 0, fillId: 0, borderId: 0, xfId: 0, applyNumberFormat: 1 }));
    const children = root.children.map((node) => (node === xfs ? cells : isNew && node === own ? numbers : node));
    put(this.#package, part, this.#package.type(part), { ...root, children: isNew && !own ? [numbers, ...children] : children });
    return String(all.length);
  }

  // Lists on a sheet have to say what is in the cells of their first row, each time another name.
  tables(sheet: Sheet, resized: (area: Area) => Area): void {
    for (const { id, target, type } of [...this.#package.relationships(sheet.part)]) {
      const root = type === 'table' ? this.#package.xml(target) : undefined, area = areaOf(`x!${attribute(root, 'ref') ?? ''}`);
      if (!root || !area || attribute(root, 'headerRowCount') === '0') continue;
      const next = resized({ ...area, sheet: sheet.name }), names: string[] = [];
      for (let i = 0; i < next.columns; i++) {
        const said = sheet.get(next.row, next.column + i), old = i < area.columns ? [...elements(child(root, 'x:tableColumns'))][i]?.attributes['name'] : undefined;
        const name = said === null || said === '' ? old?.trim() === '' ? old : `Column${i + 1}` : String(said);
        sheet.set(next.row, next.column + i, name);
        names.push(name);
      }
      if (new Set(names.map((name) => name.toLowerCase())).size < names.length) { this.#gone.set(sheet, (this.#gone.get(sheet) ?? new Set()).add(id)); this.#package.delete(target); this.#package.unrelate(sheet.part, id); continue; }
      const columns = [...elements(child(root, 'x:tableColumns'), 'x:tableColumn')], last = Math.max(0, ...columns.map((column) => Number(attribute(column, 'id')) || 0)), escape = (name: string): string => name.replace(/[\n\r\t]/g, (letter) => `_x${letter.charCodeAt(0).toString(16).padStart(4, '0')}_`);
      const listed = names.map((name, i) => { const old = columns[i], said = escape(name); return old && attribute(old, 'name') === said ? old : xml('x:tableColumn', { ...old?.attributes, id: attribute(old, 'id') ?? last + 1 + i - columns.length, name: said }); });
      const ref = `${nameOf(next.row, next.column)}:${nameOf(next.row + next.rows - 1, next.column + next.columns - 1)}`, totals = Number(attribute(root, 'totalsRowCount') ?? 0);
      put(this.#package, target, this.#package.type(target), {
        ...root, attributes: { ...root.attributes, ref },
        children: root.children.map((node) => (!isElement(node) ? node : node.name === 'x:tableColumns' ? xml('x:tableColumns', { count: listed.length }, listed)
          : node.name === 'x:autoFilter' ? xml('x:autoFilter', { ref: totals ? `${nameOf(next.row, next.column)}:${nameOf(next.row + next.rows - 1 - totals, next.column + next.columns - 1)}` : ref }) : node)).filter((node) => !isElement(node) || node.name !== 'x:sortState'),
      });
    }
  }

  write(): Uint8Array<ArrayBuffer> {
    const pack = this.#package, sheets = [...this.#sheets.values()], chain = pack.related(this.#part, 'calcChain');
    for (const sheet of sheets) if (sheet.changed || this.#gone.has(sheet)) put(pack, sheet.part, pack.type(sheet.part), sheet.xml(this.#gone.get(sheet) ?? new Set()));
    if (this.#strings.changed) {
      const part = pack.related(this.#part, 'sharedStrings') ?? '/xl/sharedStrings.xml';
      put(pack, part, `${TYPE}sharedStrings+xml`, this.#strings.xml());
      pack.relate(this.#part, 'sharedStrings', part);
    }
    if (chain && sheets.some(({ lostFormula }) => lostFormula)) { // Excel makes a new one
      const { id } = pack.relationships(this.#part).find(({ target }) => target === chain)!;
      pack.delete(chain);
      pack.unrelate(this.#part, id);
    }
    if (sheets.some((sheet) => sheet.changed && sheet.hasFormulas)) this.#root = recalculated(this.#root);
    put(pack, this.#part, pack.type(this.#part), this.#root);
    return pack.write();
  }
}

// Formulas that count with the new values.
function recalculated(root: XmlElement): XmlElement {
  const old = child(root, 'x:calcPr');
  if (old) return { ...root, children: root.children.map((node) => (node === old ? { ...old, attributes: { ...old.attributes, fullCalcOnLoad: '1' } } : node)) };
  const after = ['x:definedNames', 'x:externalReferences', 'x:functionGroups', 'x:sheets'], at = Math.max(...after.map((name) => root.children.findIndex((node) => isElement(node) && node.name === name)));
  return { ...root, children: root.children.toSpliced(at + 1, 0, xml('x:calcPr', { fullCalcOnLoad: 1 })) };
}
