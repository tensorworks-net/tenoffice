// Writes a SpreadsheetML file. An xlsb has the same parts in a binary form, so how an element becomes a part is said by a
// `PartTarget`.
import type { KeptPart, Warning } from '../../core/document/document.ts';
import { writeKeptParts } from '../../core/document/kept.ts';
import { writeProperties } from '../../core/document/ooxml-properties.ts';
import { forPart, MediaWriter, type WriteContext } from '../../core/drawing/ooxml/context.ts';
import { writeTheme } from '../../core/drawing/ooxml/theme.ts';
import { entryOf } from '../../core/entries.ts';
import { Package } from '../../core/package/opc.ts';
import { restoreElement } from '../../core/package/references.ts';
import { child, isElement, parseXml, serialize, writeXml, xml, type XmlElement, type XmlNode } from '../../core/package/xml.ts';
import type { RichText } from '../../core/text/text.ts';
import type { DefinedName, ErrorCode, PivotTable, Sheet, Workbook } from '../model.ts';
import { resolveFormat } from '../format.ts';
import { areaName, areaOf, parseRange } from '../refs.ts';
import { writeRows, type CellSource } from './cells.ts';
import { BAGS, writeBags } from './checkboxes.ts';
import { writePeople } from './comments.ts';
import { mergeExtra, parseExtra, sorted } from './extra.ts';
import { writeExternal } from './externals.ts';
import { escape, escapeInline, writeFields } from './fields.ts';
import { writeFormula } from './formula.ts';
import { readErrors, RICH_PARTS, withDynamic, withErrors } from './metadata.ts';
import { cachePart, PEOPLE_URI, SHEETS, sheetPart, TYPES, WORKBOOK } from './names.ts';
import { restoreCodes } from './codes.ts';
import { fieldNames, newPivotCache } from './pivot-new.ts';
import { sourceElement, writePivotCache } from './pivots.ts';
import { CALCULATION, FILTER_NAME, NAME, PROTECTION } from './read.ts';
import { writeSheet } from './sheet-write.ts';
import { completeText, writeText } from './strings.ts';
import { StyleWriter } from './styles.ts';

export interface PartTarget {
  readonly extension: 'xml' | 'bin';
  read(file: Package, part: string): XmlElement | undefined; // one that was kept
  put(file: Package, part: string, type: string, element: XmlElement): void;
  // `element` has an empty x:sheetData, where the cells go.
  sheet(file: Package, part: string, type: string, element: XmlElement, cells: CellSource): void;
  strings(file: Package, part: string, type: string, strings: readonly SharedString[], count: number): void;
}
export interface SharedString {
  readonly value: string | RichText;
  readonly phonetics?: string;
}

export const XML_TARGET: PartTarget = {
  extension: 'xml',
  read: (file, part) => file.xml(part),
  put: (file, part, type, element) => file.set(part, type, writeXml(element, { prefix: 'x' })),
  sheet(file, part, type, element, cells) {
    const text = writeXml(element, { prefix: 'x' }), at = text.indexOf('<sheetData/>'), rows = at < 0 ? '' : writeRows(cells);
    file.set(part, type, rows ? `${text.slice(0, at)}<sheetData>${rows}</sheetData>${text.slice(at + 12)}` : text);
  },
  strings: (file, part, type, strings, count) => file.set(part, type, writeXml(xml('x:sst', { count, uniqueCount: strings.length }, strings.map(({ value, phonetics }) => writeText(value, 'x:si', phonetics))), { prefix: 'x' })),
};

export interface WriteOptions {
  readonly type: string;                   // the content type of the workbook: a template's, one with macros
  readonly macros: boolean;                // may hold them; without, they are left out
  readonly onWarning?: ((warning: Warning) => void) | undefined;
  readonly diagram?: WriteContext['diagram'] | undefined; // see `findDiagrams`
}

export const write = (workbook: Workbook, options: WriteOptions): Uint8Array<ArrayBuffer> => writePackage(workbook, options).write();

const MACROS = /^application\/vnd\.ms-(?:office\.vbaProject|office\.vbaProjectSignature|word\.vbaData|excel\.attachedToolbars)/;

export function writePackage(workbook: Workbook, { type, macros, onWarning, diagram }: WriteOptions, target: PartTarget = XML_TARGET): Package {
  const file = new Package(), { extension } = target, workbookPart = WORKBOOK.replace(/xml$/, extension), { sheets } = workbook;
  file.set(workbookPart, type, '');

  // The names of all parts, for what is kept may refer to any
  const numbers = numbered(sheets.map(({ id }) => id)), cacheKeys = Object.keys(workbook.pivotCaches ?? {}), cacheNumbers = numbered(cacheKeys, 0);
  const partOf = ({ id, type: kind = 'worksheet' }: Sheet): string => sheetPart(kind, numbers.get(id)!, extension);
  const names = new Map([[WORKBOOK, workbookPart], ...sheets.map((sheet) => [sheetPart(sheet.type ?? 'worksheet', sheet.id), partOf(sheet)] as const), ...cacheKeys.map((key) => [cachePart(key), cachePart(cacheNumbers.get(key)!, extension)] as const)]);
  const tableNumbers = numbered(sheets.flatMap(({ tables = [] }) => tables.map(({ id }) => id)));
  for (const [id, number] of tableNumbers) names.set(`/xl/tables/table${id}.xml`, `/xl/tables/table${number}.${extension}`);

  const kept = keptParts(workbook, extension, macros, onWarning), media = new MediaWriter(file, workbook.media, '/xl');
  const place = (part: string): string | undefined => names.get(part) ?? (Object.hasOwn(kept, part) ? part : media.place(part));
  const drawing: WriteContext = { package: file, source: workbookPart, media, place, ...(workbook.fonts && { fonts: workbook.fonts }), ...(diagram && { diagram }) };
  writeKeptParts(kept, file, place); // first, so that their relationships keep their ids

  // Kept XML without what leads to parts that are gone, or that the file never had: Office repairs a file that refers to nothing
  const isLost = (element: XmlElement): boolean => (/^x\d*:/.test(element.name) && element.attributes['r:id'] === '') || element.children.some((node) => isElement(node) && isLost(node));
  const restore = (extra: string | undefined, source: string, only?: string): XmlElement | undefined => {
    const visit = (element: XmlElement, depth: number): XmlElement | undefined => {
      if (depth) {
        const children = element.children.flatMap((node): readonly XmlNode[] => { const whole = isElement(node) ? visit(node, node.name === 'x:extLst' ? 1 : depth - 1) : node; return whole ? [whole] : []; });
        return children.length || !element.children.length ? { ...element, children } : undefined;
      }
      let isWhole = !isLost(element);
      if (!isWhole) onWarning?.({ message: `Something that leads to no part of the file is left out: ${element.name}`, where: source });
      const restored = restoreElement(element, file, source, (part) => { const now = place(part); if (now === undefined) isWhole = false; return now; });
      return isWhole ? restoreCodes(restored, (code) => styles.code(code)) : undefined;
    };
    const root = parseExtra(extra);
    return root && visit(only === undefined ? root : { ...root, children: root.children.filter((node) => isElement(node) && node.name === only) }, 2);
  };

  // ---- what the sheets share ----

  const styles = new StyleWriter(workbook), strings: SharedString[] = [], stringNumbers = new Map<string | RichText, number>();
  let count = 0;
  const metadataPart = Object.entries(kept).find(([, { type: kind }]) => kind.includes('heetMetadata'))?.[0];
  const keptMetadata = metadataPart === undefined ? undefined : target.read(file, metadataPart);
  let dynamic: ReturnType<typeof withDynamic> | undefined;
  // Errors that came later than the format have an entry in the metadata: one that the file had, or a new one in a file without any
  const newErrors: ErrorCode[] = [], partOfKind = (kind: string): XmlElement | undefined => { const name = Object.entries(kept).find(([, { type: one }]) => one.endsWith(kind))?.[0]; return name === undefined ? undefined : file.xml(name); };
  const knownErrors = metadataPart === undefined ? undefined : readErrors({ metadata: keptMetadata, values: partOfKind('rdrichvalue+xml'), structures: partOfKind('rdrichvaluestructure+xml') });
  const valueIndex = (error: ErrorCode | undefined, mark: number | undefined): number | undefined => {
    const marked = mark === undefined ? undefined : knownErrors?.get(mark);
    if (knownErrors && mark !== undefined && (marked === undefined || marked === error)) return mark; // of something else than an error, or as it was
    if (error === undefined) return undefined;
    if (knownErrors) return [...knownErrors].find(([, known]) => known === error)?.[0];
    const at = newErrors.indexOf(error);
    return at < 0 ? newErrors.push(error) : at + 1;
  };
  const cells: Omit<CellSource, 'grid' | 'tableAt'> = {
    valueIndex,
    formatIndex: (format) => styles.format(format),
    stringIndex(text, phonetics, format) {
      const value = typeof text === 'string' ? text : completeText(text, resolveFormat(workbook, format).font);
      count++;
      const key = phonetics === undefined ? value : `${typeof value === 'string' ? value : serialize(writeText(value, 'x:si'))}\0${phonetics}`;
      let number = stringNumbers.get(key);
      if (number === undefined) stringNumbers.set(key, (number = strings.push({ value, ...(phonetics !== undefined && { phonetics }) }) - 1));
      return number;
    },
    dynamicIndex: () => (dynamic ??= withDynamic(keptMetadata)).index,
    keepsMetadata: metadataPart !== undefined,
    onLongText: (length) => onWarning?.({ message: `A text of ${length} characters was cut: Excel has room for 32,767 in a cell` }),
  };
  const relate = (part: string, kind: string, contentType: string, element: XmlElement, uri?: string): string => {
    target.put(file, part, contentType, element);
    return file.relate(workbookPart, kind, part, uri ? { uri } : {});
  };

  // ---- sheets ----

  const sheetIds = sheets.map((sheet) => { const { relationship, uri } = SHEETS[sheet.type ?? 'worksheet']; return file.relate(workbookPart, relationship, partOf(sheet), uri ? { uri } : {}); });
  const caches = cacheKeys.flatMap((key) => {
    const cache = entryOf(workbook.pivotCaches!, key)!, number = cacheNumbers.get(key)!, part = cachePart(number, extension), records = `/xl/pivotCache/pivotCacheRecords${number}.${extension}`;
    const recordsId = cache.records === undefined ? undefined : file.relate(part, 'pivotCacheRecords', records), names = fieldNames(cache, workbook);
    const place = sourceElement(cache.source), element = writePivotCache(cache, recordsId, restore(cache.xml, part)) ?? (place && names.length ? newPivotCache(cache, names, place) : undefined);
    if (!element) return [];
    if (cache.records !== undefined) {
      if (extension === 'xml') file.set(records, TYPES.pivotRecords, cache.records);
      else target.put(file, records, TYPES.pivotRecords, parseXml(cache.records));
    }
    return [{ key, number, part, cache, names, id: relate(part, 'pivotCacheDefinition', TYPES.pivotCache, element) }];
  });
  let pivots = 0;
  const pivot = ({ cache }: PivotTable) => { const found = caches.find(({ key }) => key === cache); return found && { cacheId: found.number, cachePart: found.part, cache: found.cache, names: found.names, part: `/xl/pivotTables/pivotTable${++pivots}.${extension}` }; };
  const activeSheet = sheets[workbook.activeSheet ?? 0] ? workbook.activeSheet ?? 0 : 0;
  sheets.forEach((sheet, i) => writeSheet(sheet, {
    target, drawing, styles, cells, number: numbers.get(sheet.id)!, colors: { theme: workbook.theme.colors, ...(workbook.palette && { palette: workbook.palette }) }, index: i + 1, isActive: i === activeSheet, tableNumber: (id) => tableNumbers.get(id)!, pivot, restore, onWarning,
  }));

  // ---- the workbook ----

  const themePart = '/xl/theme/theme1.xml', extra = restore(workbook.extra, workbookPart, 'x:workbook');
  file.set(themePart, TYPES.theme, writeXml(writeTheme(workbook.theme, forPart(drawing, themePart))));
  file.relate(workbookPart, 'theme', themePart);
  relate(`/xl/styles.${extension}`, 'styles', TYPES.styles, styles.write(restore(workbook.extra, `/xl/styles.${extension}`, 'x:styleSheet')));
  if (styles.boxes.size && extension === 'xml') {
    file.set(BAGS.part, BAGS.type, writeXml(writeBags(styles.boxes), { prefix: 'xfpb' }));
    file.relate(workbookPart, BAGS.relationship, BAGS.part, { uri: BAGS.uri });
  }
  if (strings.length) {
    target.strings(file, `/xl/sharedStrings.${extension}`, TYPES.sharedStrings, strings, count);
    file.relate(workbookPart, 'sharedStrings', `/xl/sharedStrings.${extension}`);
  }
  const rich = newErrors.length ? withErrors(dynamic?.root, newErrors) : undefined, metadata = rich?.root ?? dynamic?.root;
  if (metadata) relate(metadataPart ?? `/xl/metadata.${extension}`, 'sheetMetadata', TYPES.metadata, metadata);
  for (const kind of rich ? (['values', 'structures'] as const) : []) {
    const { part, type: contentType, relationship, uri } = RICH_PARTS[kind];
    file.set(part, contentType, writeXml(rich![kind], { prefix: 'xlrd' }));
    file.relate(workbookPart, relationship, part, { uri });
  }
  if (workbook.people) {
    const part = '/xl/persons/person.xml';
    file.set(part, TYPES.people, writeXml(writePeople(workbook.people, child(parseExtra(workbook.extra), 'xltc:personList')), { prefix: 'xltc' }));
    file.relate(workbookPart, 'person', part, { uri: PEOPLE_URI });
  }
  const externals = (workbook.externals ?? []).map((book, i) => {
    const part = `/xl/externalLinks/externalLink${i + 1}.${extension}`;
    const element = writeExternal(book, (to) => file.relate(part, 'externalLinkPath', to, { external: true }), (text) => restore(text, part));
    return xml('x:externalReference', { 'r:id': relate(part, 'externalLink', TYPES.external, element ?? xml('x:externalLink')) });
  });

  const { calculation, protection } = workbook, calculating = writeFields(calculation, CALCULATION), definedNames = writeNames(workbook);
  target.put(file, workbookPart, type, mergeExtra(sorted(xml('x:workbook', null,
    xml('x:workbookPr', { date1904: calculation.date1904 }),
    protection && mergeExtra(xml('x:workbookProtection', writeFields(protection, PROTECTION)), protection.extra),
    xml('x:bookViews', null, xml('x:workbookView', { activeTab: activeSheet || undefined })),
    xml('x:sheets', null, sheets.map(({ name, id, state }, i) => xml('x:sheet', { name: escapeInline(name), sheetId: numbers.get(id), state: state === 'visible' ? undefined : state, 'r:id': sheetIds[i] }))),
    externals.length > 0 && xml('x:externalReferences', null, externals), definedNames.length > 0 && xml('x:definedNames', null, definedNames),
    xml('x:calcPr', calculating), caches.length > 0 && xml('x:pivotCaches', null, caches.map(({ number, id }) => xml('x:pivotCache', { cacheId: number, 'r:id': id }))))), extra));
  file.relate('', 'officeDocument', workbookPart);
  writeProperties(file, workbook.properties);
  return file;
}

// Numbers for ids: those that are numbers already stay, others get what is free.
export function numbered(ids: readonly string[], least = 1): Map<string, number> {
  const isNumber = (id: string): boolean => /^(?:0|[1-9]\d{0,8})$/.test(id) && Number(id) >= least, result = new Map(ids.filter(isNumber).map((id) => [id, Number(id)])), used = new Set(result.values());
  let next = 1;
  for (const id of ids) {
    if (result.has(id)) continue;
    while (used.has(next)) next++;
    used.add(next);
    result.set(id, next);
  }
  return result;
}

const PARTS_OF_ONE = /^application\/vnd\.ms-excel\.(?!.*\+xml$)|\.spreadsheetml\.(?!printerSettings)|\.slicer(?:Cache)?\+xml$/;
const EMBEDDED = /\.spreadsheetml\.(?:sheet|template)$|^application\/vnd\.ms-excel\.(?:sheet|template|addin)\.(?:binary\.)?macroEnabled(?:\.12)?$/i;

// Of the parts that were kept, those that this kind of file can have. The parts that xlsb writes in binary are of use to
// that alone, and the other way around.
function keptParts({ kept }: Workbook, extension: 'xml' | 'bin', macros: boolean, onWarning: WriteOptions['onWarning']): Record<string, KeptPart> {
  if (!kept || (kept.format !== 'xlsx' && kept.format !== 'xlsb')) return {};
  const isOther = kept.format !== (extension === 'xml' ? 'xlsx' : 'xlsb');
  const isOfOther = (type: string): boolean => isOther && !EMBEDDED.test(type) && PARTS_OF_ONE.test(type);
  const parts = Object.entries(kept.parts), lost = parts.filter(([, { type }]) => isOfOther(type)).map(([name]) => name);
  if (lost.length) onWarning?.({ message: `Parts that only an ${kept.format} can have are left out: ${lost.join(', ')}` });
  return Object.fromEntries(parts.filter(([, { type }]) => (macros || !MACROS.test(type)) && !isOfOther(type)));
}

export function writeNames({ names, sheets }: Workbook): XmlElement[] {
  const places = new Map(sheets.map(({ id }, i) => [id, i]));
  const filters = sheets.flatMap(({ id, name, filter }): DefinedName[] => {
    const range = filter && parseRange(filter.range);
    return range && !names.some((one) => one.name === FILTER_NAME && one.sheet === id) ? [{ name: FILTER_NAME, formula: areaName(areaOf(range, true, { sheet: name })), sheet: id, hidden: true }] : [];
  });
  return [...names, ...filters].flatMap((name) => {
    const { formula, sheet, macro, extra } = name, localSheetId = sheet === undefined ? undefined : places.get(sheet);
    if (sheet !== undefined && localSheetId === undefined) return []; // of a sheet that is gone
    return [mergeExtra(xml('x:definedName', { ...writeFields(name, NAME), localSheetId, ...(macro && !extra && { xlm: true }) }, escape(writeFormula(formula))), extra)];
  });
}

