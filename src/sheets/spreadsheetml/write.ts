// To SpreadsheetML 2003. There is no room in it for drawings, charts, pivot tables, themes and what later versions of
// Excel brought; tables become their cells.
import type { DocumentProperties } from '../../core/document/document.ts';
import { escapeAttribute, escapeText, serialize, writeXml, xml, type XmlElement } from '../../core/package/xml.ts';
import { joined } from '../../core/text/joined.ts';
import { isRichText } from '../../core/text/text.ts';
import { toR1C1 } from '../formula/rewrite.ts';
import { formatAt, internFormat } from '../format.ts';
import type { CellRange } from '../grid.ts';
import { RangeIndex } from '../layout/ranges.ts';
import type { Cell, CellFormat, ColumnInfo, RowInfo, Sheet, Workbook } from '../model.ts';
import { parseCell, parseRange } from '../refs.ts';
import { cssOf } from '../html/write.ts';
import { widthsIn, type Widths } from '../widths.ts';
import { writeFormula } from '../xlsx/formula.ts';
import { r1c1OfRanges, writeBreaks, writeConditions, writeFilter, writeOptions, writeValidations } from './options.ts';
import { StyleWriter } from './styles.ts';
import { PROPERTIES } from './tables.ts';
import { writeRich } from './text.ts';

const START = { row: 0, column: 0 };

export function writeSpreadsheetml(workbook: Workbook): string {
  const styles = new StyleWriter(workbook),
    { calculation, protection, activeSheet = 0 } = workbook,
    option = (name: string, content?: string | number): XmlElement =>
      xml(`xvml:${name}`, null, content === undefined ? undefined : String(content));
  const sheets = workbook.sheets
      .filter(({ type = 'worksheet' }) => type === 'worksheet')
      .map((sheet) => sheetOf(workbook, sheet, styles, workbook.sheets[activeSheet] === sheet)),
    active = workbook.sheets.slice(0, activeSheet).filter(({ type = 'worksheet' }) => type === 'worksheet').length;
  const root = xml(
    'ss:Workbook', null,
    writeProperties(workbook.properties),
    xml(
      'xvml:ExcelWorkbook', null,
      active > 0 && option('ActiveSheet', active),
      calculation.date1904 && option('Date1904'),
      calculation.mode &&
        calculation.mode !== 'automatic' &&
        option(calculation.mode === 'manual' ? 'ManualCalculation' : 'SemiAutomaticCalculation'),
      calculation.iterate && option('Iteration'),
      calculation.maxIterations !== undefined && option('MaxIterations', calculation.maxIterations),
      calculation.maxChange !== undefined && option('MaxChange', calculation.maxChange),
      calculation.precisionAsDisplayed && option('PrecisionAsDisplayed'),
      option('ProtectStructure', protection?.structure ? 'True' : 'False'),
      option('ProtectWindows', protection?.windows ? 'True' : 'False'),
    ),
    styles.element(),
    namesOf(workbook),
    sheets,
  );
  // Everyone else calls Excel's own elements x:, and there are readers that go by that
  return `<?xml version="1.0" encoding="UTF-8"?>\n<?mso-application progid="Excel.Sheet"?>\n${writeXml(root, {
    prefix: 'ss', declaration: false,
  })
    .replaceAll(/([<\s/])xvml:/g, '$1x:')
    .replace('xmlns:xvml=', 'xmlns:x=')}\n`;
}

function writeProperties(properties: DocumentProperties): (XmlElement | undefined)[] {
  const own = Object.entries(PROPERTIES).flatMap(([name, key]) =>
      properties[key] ? [xml(`o:${name}`, null, properties[key])] : [],
    ),
    custom = Object.entries(properties.custom ?? {});
  return [
    own.length ? xml('o:DocumentProperties', null, own) : undefined,
    custom.length
      ? xml(
          'o:CustomDocumentProperties', null,
          custom.map(([name, value]) =>
            xml(
              `o:${name.replace(/[^\p{L}\p{N}_.-]|^[^\p{L}_]/gu, (sign) => `_x${sign.charCodeAt(0).toString(16).padStart(4, '0').toUpperCase()}_`)}`,
              {
                'xmlns:dt': 'uuid:C2F41010-65B3-11d1-A29F-00AA00C14882',
                'dt:dt': typeof value === 'number' ? 'float' : typeof value === 'boolean' ? 'boolean' : 'string',
              },
              typeof value === 'boolean' ? (value ? '1' : '0') : String(value),
            ),
          ),
        )
      : undefined,
  ];
}

function namesOf({ names }: Workbook, sheet?: Sheet): XmlElement | undefined {
  const own = names
    .filter((name) => name.sheet === sheet?.id && !name.macro)
    .map(({ name, formula, hidden }) =>
      xml('ss:NamedRange', {
        'ss:Name': name.replace(/^_xlnm\./, ''),
        'ss:RefersTo': `=${toR1C1(writeFormula(formula), START)}`,
        'ss:Hidden': hidden || undefined,
      }),
    );
  if (sheet?.filter)
    own.push(
      xml('ss:NamedRange', {
        'ss:Name': '_FilterDatabase',
        'ss:RefersTo': `='${sheet.name.replaceAll("'", "''")}'!${r1c1OfRanges(sheet.filter.range)}`,
        'ss:Hidden': true,
      }),
    );
  return own.length ? xml('ss:Names', null, own) : undefined;
}

function sheetOf(workbook: Workbook, sheet: Sheet, styles: StyleWriter, isActive: boolean): XmlElement {
  const { defaults, protection, view, page } = sheet, widths = widthsIn(workbook);
  return xml(
    'ss:Worksheet',
    { 'ss:Name': sheet.name, 'ss:Protected': protection ? true : undefined, 'ss:RightToLeft': view?.rtl || undefined },
    namesOf(workbook, sheet),
    xml(
      'ss:Table',
      {
        'ss:DefaultColumnWidth': defaults?.columnWidth === undefined ? undefined : widths.toPoints(defaults.columnWidth),
        'ss:DefaultRowHeight': defaults?.rowHeight,
      },
      columnsOf(sheet, styles, widths),
      { raw: joined(rowsOf(workbook, sheet, styles)) },
    ),
    writeOptions(sheet, isActive),
    writeBreaks(page),
    writeFilter(sheet),
    writeValidations(sheet),
    writeConditions(sheet, (format) => cssOf(format, workbook)),
  );
}

const spanned = (at: number, next: number, count: number): Record<string, number | undefined> => ({
  'ss:Index': at === next ? undefined : at + 1,
  'ss:Span': count > 1 ? count - 1 : undefined,
});

function columnsOf({ grid }: Sheet, styles: StyleWriter, { toPoints }: Widths): XmlElement[] {
  let next = 0;
  return [...grid.columns()].map(([at, count, { width, custom, hidden, format }]: readonly [number, number, ColumnInfo]) => {
    const place = spanned(at, next, count);
    next = at + count;
    return xml('ss:Column', {
      ...place,
      'ss:StyleID': styles.id(format),
      'ss:Hidden': hidden || undefined,
      'ss:AutoFitWidth': width === undefined ? undefined : custom ? '0' : '1',
      'ss:Width': width === undefined ? undefined : toPoints(width),
    });
  });
}

// Written as text at once, for there may be a million of them.
function rowsOf(workbook: Workbook, sheet: Sheet, styles: StyleWriter): string[] {
  const { grid } = sheet, out: string[] = [];
  const merged = (sheet.merges ?? []).flatMap((name) => parseRange(name) ?? []),
    merges = new Map(merged.map((range) => [`${range.top},${range.left}`, range])),
    high = new RangeIndex(merged.filter(({ top, bottom }) => bottom > top).map((range) => ({ range, value: range.top })));
  const links = new Map(
    (sheet.links ?? []).flatMap((link) => {
      const range = parseRange(link.range);
      return range ? [[`${range.top},${range.left}`, link.link] as const] : [];
    }),
  );
  const notes = new Map(
    (sheet.comments ?? [])
      .filter(({ parent }) => parent === undefined)
      .flatMap((comment) => {
        const place = parseCell(comment.cell);
        return place ? [[`${place.row},${place.column}`, comment] as const] : [];
      }),
  );

  const attributesOf = ({ height, custom, hidden, format }: RowInfo): string => {
    const style = styles.id(format);
    return `${style ? ` ss:StyleID="${style}"` : ''}${hidden ? ' ss:Hidden="1"' : ''}${height === undefined ? '' : ` ss:AutoFitHeight="${custom ? 0 : 1}" ss:Height="${height}"`}`;
  };
  const cellOf = (row: number, column: number, cell: Cell, next: number): { text: string; end: number } => {
    const key: `${number},${number}` = `${row},${column}`,
      merge = merges.get(key),
      link = links.get(key),
      note = notes.get(key),
      style = styles.id(merge ? wholeFormat(workbook, sheet, merge) : cell.format);
    let tag = `<Cell${column === next ? '' : ` ss:Index="${column + 1}"`}${style ? ` ss:StyleID="${style}"` : ''}`;
    if (merge && merge.right > merge.left) tag += ` ss:MergeAcross="${merge.right - merge.left}"`;
    if (merge && merge.bottom > merge.top) tag += ` ss:MergeDown="${merge.bottom - merge.top}"`;
    if (cell.formula !== undefined)
      tag += ` ss:Formula="${escapeAttribute(`=${toR1C1(writeFormula(cell.formula), { row, column })}`)}"`;
    const area = cell.array === undefined ? undefined : parseRange(cell.array);
    if (area)
      tag += ` ss:ArrayRange="${relative(area.top - row, area.left - column)}${area.bottom > area.top || area.right > area.left ? `:${relative(area.bottom - row, area.right - column)}` : ''}"`;
    const target = link?.url ?? (link?.anchor && `#${link.anchor}`);
    if (target)
      tag += ` ss:HRef="${escapeAttribute(target)}"${link!.tooltip ? ` xvml:HRefScreenTip="${escapeAttribute(link!.tooltip)}"` : ''}`;
    const inner =
      dataOf(cell, styles) +
      (note
        ? serialize(
            xml(
              'ss:Comment',
              { 'ss:Author': note.author, 'ss:ShowAlways': note.visible || undefined },
              writeRich(note.text, {}, styles),
            ),
          )
            .replace('<ss:Comment', '<Comment')
            .replace('</ss:Comment', '</Comment')
        : '');
    return { text: inner ? `${tag}>${inner}</Cell>` : `${tag}/>`, end: merge ? merge.right + 1 : column + 1 };
  };

  // Cells that are merged, noted or linked but empty still have to be there
  const extra = new Map<number, Set<number>>();
  for (const map of [merges, links, notes]) {
    for (const key of map.keys()) {
      const [row = 0, column = 0] = key.split(',').map(Number);
      if (!grid.cell(row, column)) extra.set(row, (extra.get(row) ?? new Set()).add(column));
    }
  }
  const infos = [...grid.rows()], cells = grid.cells()[Symbol.iterator](), waiting = [...extra.keys()].sort((a, b) => a - b);
  let current = cells.next(), at = 0, next = 0;
  for (;;) {
    const withCells = current.done ? Infinity : current.value[0], withExtra = waiting[0] ?? Infinity;
    while (infos[at] && infos[at]![0] + infos[at]![1] <= next) at++;
    const info = infos[at], row = Math.min(withCells, withExtra, info ? Math.max(next, info[0]) : Infinity);
    if (row === Infinity) break;
    const own = info && row >= info[0] ? info[2] : undefined, start = `<Row${row === next ? '' : ` ss:Index="${row + 1}"`}`;
    if (row !== withCells && row !== withExtra) { // a stretch of rows without cells
      const end = Math.min(info![0] + info![1], withCells, withExtra);
      out.push(`${start}${end - row > 1 ? ` ss:Span="${end - row - 1}"` : ''}${attributesOf(info![2])}/>`);
      next = end;
      continue;
    }
    const line: (readonly [number, Cell])[] = [];
    while (!current.done && current.value[0] === row) { line.push([current.value[1], current.value[2]]); current = cells.next(); }
    if (row === withExtra) {
      for (const column of extra.get(row)!) line.push([column, {}]);
      waiting.shift();
      line.sort(([a], [b]) => a - b);
    }
    out.push(`${start}${own ? attributesOf(own) : ''}>`);
    let free = 0;
    for (const [column, cell] of line) {
      // What a merged cell covers is not there, as in the files of Excel.
      if (column < free || high.at(row, column).some(({ value: top }) => top < row)) continue;
      const { text, end } = cellOf(row, column, cell, free);
      out.push(text);
      free = end;
    }
    out.push('</Row>');
    next = row + 1;
  }
  return out;
}

// The look of a merged cell: that of the first one, with the lines that the others have at the edges.
function wholeFormat(workbook: Workbook, sheet: Sheet, { top, left, bottom, right }: CellRange): CellFormat | undefined {
  const { format } = sheet.grid.cell(top, left) ?? {}, last = formatAt(workbook, sheet, bottom, right).borders;
  if (!last?.right && !last?.bottom) return format;
  const { borders } = formatAt(workbook, sheet, top, left);
  return internFormat({
    ...format,
    borders: { ...borders, ...(last.right && { right: last.right }), ...(last.bottom && { bottom: last.bottom }) },
  });
}

const relative = (rows: number, columns: number): string => `R${rows ? `[${rows}]` : ''}C${columns ? `[${columns}]` : ''}`;
const data = (type: string, text: string): string => `<Data ss:Type="${type}">${text}</Data>`;

function dataOf({ value }: Cell, styles: StyleWriter): string {
  if (value === undefined) return '';
  if (typeof value === 'number') return data('Number', String(value));
  if (typeof value === 'string') return data('String', escapeText(value).replaceAll('\n', '&#10;'));
  if (typeof value === 'boolean') return data('Boolean', value ? '1' : '0');
  return isRichText(value) ? writeRich(value, { 'ss:Type': 'String' }, styles).raw : data('Error', escapeText(value.error));
}
