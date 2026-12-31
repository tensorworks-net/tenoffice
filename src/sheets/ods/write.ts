// Writes a workbook as an OpenDocument spreadsheet: the sheets first, for what they use, then what is about all of them,
// and the styles and settings.
import type { WriteOptions } from '../../core/document/document.ts';
import { writeOdfProperties } from '../../core/document/odf-properties.ts';
import { OFFICE_THEME } from '../../core/drawing/office-theme.ts';
import { entryOf } from '../../core/entries.ts';
import { joinedIds, type OdfTarget, type TextOwner } from '../../core/odf/context.ts';
import { describeFonts } from '../../core/odf/fonts.ts';
import { parseKept } from '../../core/odf/kept.ts';
import { OdfOutput } from '../../core/odf/output.ts';
import { keptPart, keptParts, writeSettings } from '../../core/odf/settings.ts';
import { writeShapeText } from '../../core/odf/text-write.ts';
import { themeFonts, writeTheme } from '../../core/odf/theme.ts';
import { encodeName } from '../../core/odf/values.ts';
import { elements, xml, type XmlElement } from '../../core/package/xml.ts';
import type { CharacterProps } from '../../core/text/properties.ts';
import type { RichText } from '../../core/text/text.ts';
import { findDiagrams } from '../diagrams.ts';
import type { ExternalBook, PageSetup, Workbook } from '../model.ts';
import { styleFormat } from '../format.ts';
import { gridOf } from '../grid.ts';
import { parseCell, parseRanges } from '../refs.ts';
import { writePeople } from './comments.ts';
import { writeDatabases } from './databases.ts';
import { DEFAULT } from './formats.ts';
import { tellLosses } from './losses.ts';
import { writeNames } from './names.ts';
import { writePage } from './pages.ts';
import { writtenPivot } from './pivots.ts';
import { writeValidation } from './validations.ts';
import { writeViews } from './views.ts';
import { CellWriter } from './write-cells.ts';
import { FormatWriter } from './write-formats.ts';
import { writeRows } from './write-rows.ts';
import { writeSheet, type SheetTarget } from './write-sheet.ts';

export interface OdsKind { readonly kind: string; readonly flat: boolean } // 'spreadsheet', 'spreadsheet-template'

const SHAPE_TEXT: CharacterProps = { size: 18 }; // what text of shapes is like where nothing is said

export async function write(workbook: Workbook, { kind, flat }: OdsKind, { password, onWarning = () => {} }: WriteOptions = {}): Promise<Uint8Array<ArrayBuffer>> {
  const { sheets, names, theme, palette, media, externals = [], protection } = workbook, fromOdf = workbook.kept?.format === 'odf';
  const out = new OdfOutput({ media, colors: { theme: theme.colors, ...(palette && { palette }) }, themeFonts: themeFonts(theme), flat, onWarning }), rgb = out.rgb.bind(out), formats = new FormatWriter(workbook, out);
  describeFonts(workbook.fonts, out);
  const text = (content: RichText, target: OdfTarget, { drawing, defaults }: TextOwner): XmlElement[] => {
    const own = 'listStyle' in drawing ? drawing.listStyle : undefined;
    return writeShapeText(content, target, { styles: [{ base: { character: { ...SHAPE_TEXT, ...defaults } }, levels: [] }, own] });
  };
  const drawing: OdfTarget = { out, book: out.content, text, theme, inSheets: true, diagram: await findDiagrams(workbook), idOf: joinedIds(sheets.flatMap(({ drawings = [] }) => drawings.map((one) => one.drawing))) };

  const declared = [...elements(keptPart(workbook, 'office:declarations'))], kept = (name: string): XmlElement | undefined => declared.find((element) => element.name === name);
  const settings = kept('table:calculation-settings');
  const wildcards = !fromOdf || settings?.attributes['table:use-wildcards'] === 'true';
  // With automatic label lookup, Calc initially treats the first local LET
  // name as a heading and displays zero until a full recalculation. Disable
  // this default only if an uncached formula needs local names and no label
  // references remain. Preserve an explicit choice in an existing document.
  let locals = false, labels = false;
  const seeFormula = fromOdf && settings?.attributes['table:automatic-find-labels'] === undefined
    ? (formula: string, cached: boolean): void => {
      if (!cached && !locals && formula.includes('_xlpm.') && /\b(?:LET|LAMBDA)\s*\(/i.test(formula)) locals = true;
      if (!labels && formula.includes("'")) labels = true;
    } : undefined;
  const checks: XmlElement[] = [], masters: XmlElement[] = [], tables = sheets.map((sheet, index) => {
    const validations = (sheet.validations ?? []).flatMap((validation) => {
      const name = `val${checks.length + 1}`, ranges = parseRanges(validation.ranges);
      if (ranges.length) checks.push(writeValidation(validation, name, sheet.name, { workbook, sheet: index }));
      return ranges.map((range) => ({ name, range }));
    });
    const master = !fromOdf || saysMoreThanBreaks(sheet.page) ? `PageStyle_${sheet.name}` : undefined;
    if (master !== undefined) masters.push(writePage(sheet.page, master, { book: out.master, rgb, font: (font) => formats.text(font), size: styleFormat(workbook.styles).font?.size }));
    return writeSheet(sheet, { workbook, drawing, formats, validations, wildcards, seeFormula, master: master && encodeName(master) } satisfies SheetTarget);
  });

  const pivots = sheets.flatMap(({ name: sheet, pivots: own = [] }) => own.flatMap((pivot) => {
    const { name, xml: source, cache } = pivot;
    const found = parseKept(source ?? '').filter((element) => element.name === 'table:data-pilot-table');
    if (!found.length) onWarning({ message: `The pivot table ${name} is written as plain cells`, where: name });
    return found.map((element) => writtenPivot(element, pivot, sheet, cache && entryOf(workbook.pivotCaches, cache)?.source));
  }));
  tellLosses(workbook, onWarning);
  const key = parseKept(protection?.extra ?? '').find(({ name }) => name === 'office:spreadsheet')?.attributes;
  const body = xml('office:spreadsheet', protection?.structure ? { 'table:structure-protected': 'true', ...key } : null,
    calculation(workbook, settings, locals && !labels && !names.some(({ formula }) => formula.includes("'"))), checks.length > 0 && xml('table:content-validations', null, checks), kept('table:label-ranges'),
    tables, externals.flatMap((book) => writeExternal(book, workbook, out)), writePeople(workbook), writeNames(names, undefined, { workbook }), writeDatabases(sheets, names, rgb),
    pivots.length > 0 && xml('table:data-pilot-tables', null, pivots), kept('table:consolidation'), kept('table:dde-links'), kept('calcext:data-mappings'));

  return out.write({
    kind, meta: writeOdfProperties(workbook.properties), settings: writeSettings({ AutoCalculate: workbook.calculation.mode !== 'manual' }, keptPart(workbook, 'office:settings'), writeViews(workbook)), body, master: masters,
    styles: [...(fromOdf && theme === OFFICE_THEME ? [] : [writeTheme(theme, rgb)]), ...formats.common()], ...scriptsOf(workbook),
  }, keptParts(workbook, (message) => { out.warn(message); }), password);
}

const scriptsOf = (workbook: Workbook): { readonly scripts?: XmlElement } => {
  const scripts = keptPart(workbook, 'office:scripts');
  return scripts ? { scripts } : {};
};

const saysMoreThanBreaks = (page: PageSetup | undefined): boolean => page !== undefined && Object.keys(page).some((key) => key !== 'rowBreaks' && key !== 'columnBreaks');

// How the workbook calculates, and how its functions search. Excel's know wildcards and no regular expressions.
function calculation({ calculation: { date1904, iterate, maxIterations, maxChange, precisionAsDisplayed }, kept }: Workbook, own: XmlElement | undefined, explicitNames: boolean): XmlElement | undefined {
  const attributes = kept?.format === 'odf' ? own?.attributes : { 'table:case-sensitive': 'false', 'table:automatic-find-labels': 'false', 'table:use-regular-expressions': 'false', 'table:use-wildcards': 'true' };
  const iteration = iterate || maxIterations !== undefined || maxChange !== undefined ? { 'table:status': iterate ? 'enable' : undefined, 'table:steps': maxIterations, 'table:maximum-difference': maxChange } : undefined;
  if (!explicitNames && !attributes && !date1904 && !iteration && !precisionAsDisplayed) return undefined;
  return xml('table:calculation-settings', { ...attributes, ...(explicitNames && { 'table:automatic-find-labels': 'false' }), 'table:precision-as-shown': precisionAsDisplayed ? 'true' : undefined }, date1904 && xml('table:null-date', { 'table:date-value': '1904-01-01' }), iteration && xml('table:iteration', iteration));
}

// What the cells of another workbook last held, in tables that are named for it.
function writeExternal({ target, sheets, kind = 'book' }: ExternalBook, workbook: Workbook, out: OdfOutput): XmlElement[] {
  if (target === undefined || kind !== 'book') return [];
  const formats = new FormatWriter(workbook, out), book = out.content, style = book.style('table', [xml('style:table-properties', { 'table:display': 'false' })])!, row = book.style('table-row', [xml('style:table-row-properties', { 'style:use-optimal-row-height': 'true' })])!;
  return sheets.map(({ name, cells }) => {
    const grid = gridOf({ cells: Object.entries(cells).flatMap(([cell, value]) => { const at = parseCell(cell); return at ? [[at.row, at.column, { value }] as const] : []; }).sort((a, b) => a[0] - b[0] || a[1] - b[1]) });
    const sheet = { id: '', name, grid }, writer = new CellWriter({ workbook, sheet: 0, book, formats, links: new Map(), arrays: [] });
    const rows = [...writeRows({ sheet, cells: writer, merges: [], validations: [], held: new Map(), rowStyle: () => row })].map(({ node }) => node);
    return xml('table:table', { 'table:name': `'${target.replaceAll("'", "''")}'#${name}`, 'table:print': 'false', 'table:style-name': style },
      xml('table:table-source', { 'xlink:type': 'simple', 'xlink:href': target, 'table:table-name': name, 'table:mode': 'copy-results-only' }),
      xml('table:table-column', { 'table:number-columns-repeated': 16384, 'table:default-cell-style-name': DEFAULT }), rows);
  });
}
