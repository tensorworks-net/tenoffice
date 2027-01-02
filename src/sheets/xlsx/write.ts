// Writes a SpreadsheetML file. An xlsb has the same parts in a binary form, so how an element becomes a part is said by a
// `PartTarget`.
import * as charts from '../../core/chart/chartml/part.ts';
import { customXmlOf, type CustomXmlItem } from '../../core/document/custom-xml.ts';
import type { KeptPart, Warning } from '../../core/document/document.ts';
import { separateKeptParts, writeKeptParts } from '../../core/document/kept.ts';
import { writeProperties } from '../../core/document/ooxml-properties.ts';
import { forPart, MediaWriter, type WriteContext } from '../../core/drawing/ooxml/context.ts';
import { writeTheme } from '../../core/drawing/ooxml/theme.ts';
import { entryOf } from '../../core/entries.ts';
import { Package } from '../../core/package/opc.ts';
import { parseReference, restoreElement } from '../../core/package/references.ts';
import {
  child, isElement, parseXml, serialize, serializeWithin, writeXml, xml, type XmlElement, type XmlNode,
} from '../../core/package/xml.ts';
import type { RichText } from '../../core/text/text.ts';
import type { DefinedName, PivotTable, Sheet, Workbook } from '../model.ts';
import { resolveFormat, styleFormat } from '../format.ts';
import { namedArray } from '../formula/named-array.ts';
import { areaName, areaOf, parseRange } from '../refs.ts';
import { hasCustomCalendar } from './calendar.ts';
import { writeRows, type CellSource } from './cells.ts';
import { BAGS, writeBags } from './checkboxes.ts';
import { withPeople, writePeople } from './comments.ts';
import { mergeExtra, parseExtra, sorted, writeExtensions } from './extra.ts';
import { FOLDER_URI, writeExternal } from './externals.ts';
import { escape, escapeInline, writeFields } from './fields.ts';
import { tableNames, writeReadable } from './formula.ts';
import { withDynamic } from './metadata.ts';
import { picturesInCells } from './read.ts';
import { RICH_PARTS, RichValues } from './rich-values.ts';
import { cachePart, MODEL_PREFIX, PEOPLE_URI, SHEETS, sheetPart, tablePart, TYPES, WORKBOOK } from './names.ts';
import { withHiddenRest } from '../hidden-rest.ts';
import { restoreCodes, restoreFonts } from './codes.ts';
import { completed, writePivotCache } from './pivot-cache-write.ts';
import { savedByExcel } from '../excel-version.ts';
import { CALCULATION, COMPATIBILITY, COMPATIBILITY_URI, FILTER_NAME, NAME, PROTECTION } from './read.ts';
import { writeSheet } from './sheet-write.ts';
import { withQueries } from './queries.ts';
import { externalObject } from './objects.ts';
import { slicerWriter } from './slicers-write.ts';
import { completeText, withFontIds, writeText } from './strings.ts';
import { StyleWriter } from './styles.ts';
import { TextBackups } from './text-backup.ts';
import { inDigits } from '../widths.ts';

export interface PartTarget {
  readonly extension: 'xml' | 'bin';
  read(file: Package, part: string): XmlElement | undefined; // one that was kept
  put(file: Package, part: string, type: string, element: XmlElement): void;
  // `element` has an empty x:sheetData, where the cells go.
  sheet(file: Package, part: string, type: string, element: XmlElement, cells: CellSource): void | Promise<void>;
  strings(file: Package, part: string, type: string, strings: readonly SharedString[], count: number, backups: TextBackups): void | Promise<void>;
}
export interface SharedString {
  readonly value: string | RichText;
  readonly phonetics?: string;
}

const XML_TARGET: PartTarget = {
  extension: 'xml',
  read: (file, part) => file.xml(part),
  put: (file, part, type, element) => file.set(part, type, writeXml(element, { prefix: /^x1\d(?=:)/.exec(element.name)?.[0] ?? 'x' })),
  sheet(file, part, type, element, cells) {
    const text = writeXml(element, { prefix: 'x' }), at = text.indexOf('<sheetData/>'), { grid } = cells;
    if (at < 0 || (!grid.used && !grid.rowInfos.length)) return file.set(part, type, text);
    return file.setText(part, type, around(`${text.slice(0, at)}<sheetData>`, writeRows(cells), `</sheetData>${text.slice(at + 12)}`));
  },
  strings(file, part, type, strings, count, backups) {
    const text = writeXml(xml('x:sst', { count, uniqueCount: strings.length }), { prefix: 'x' });
    return file.setText(part, type, around(`${text.slice(0, -2)}>`, writeStrings(strings, backups), '</sst>'));
  },
};

// Both may be most of a large file, so they are made as they are written.
function* around(before: string, content: Iterable<string>, after: string): Generator<string> {
  yield before;
  yield* content;
  yield after;
}

function* writeStrings(strings: readonly SharedString[], backups: TextBackups): Generator<string> {
  for (const { value, phonetics } of strings)
    yield serializeWithin('x', writeText(value, 'x:si', phonetics?.replace(/<(\/?)x:/g, '<$1')));
  yield* backups.write();
}

export interface WriteOptions {
  readonly type: string;                   // the content type of the workbook: a template's, one with macros
  readonly macros: boolean;                // may hold them; without, they are left out
  readonly onWarning?: ((warning: Warning) => void) | undefined;
  readonly diagram?: WriteContext['diagram'] | undefined; // see `findDiagrams`
}

export const write = async (workbook: Workbook, options: WriteOptions): Promise<Uint8Array<ArrayBuffer>> =>
  (await writePackage(workbook, options)).writeAside();

// Toolbars are not among them: Excel leaves them in workbooks without macros too.
const MACROS = /^application\/vnd\.ms-(?:office\.vbaProject|office\.vbaProjectSignature|word\.vbaData)/;
const GENERATED = /^\/xl\/(pivotCache\/pivotCacheRecords|pivotTables\/pivotTable|externalLinks\/externalLink|(slicer|timeline)Caches\/\2Cache)\d+\.(xml|bin)$/i;

export async function writePackage(
  given: Workbook,
  { type, macros, onWarning, diagram }: WriteOptions,
  target: PartTarget = XML_TARGET,
): Promise<Package> {
  const whole = withPeople(inDigits(given)), file = new Package(),
    { extension } = target,
    workbookPart = WORKBOOK.replace(/xml$/, extension);
  file.set(workbookPart, type, '');

  // The names of all parts, for what is kept may refer to any
  const numbers = numbered(whole.sheets.map(({ id }) => id)),
    cacheKeys = Object.keys(whole.pivotCaches ?? {}),
    cacheNumbers = numbered(cacheKeys, 0);
  const partOf = ({ id, type: kind = 'worksheet' }: Sheet): string => sheetPart(kind, numbers.get(id)!, extension);
  const names = new Map([
    [WORKBOOK, workbookPart],
    ...whole.sheets.map((sheet) => [sheetPart(sheet.type ?? 'worksheet', sheet.id), partOf(sheet)] as const),
    ...cacheKeys.map((key) => [cachePart(key), cachePart(cacheNumbers.get(key)!, extension)] as const),
  ]);
  const tableNumbers = numbered(whole.sheets.flatMap(({ tables = [] }) => tables.map(({ id }) => id)));
  for (const [id, number] of tableNumbers) names.set(`/xl/tables/table${id}.xml`, `/xl/tables/table${number}.${extension}`);

  const reserved = new Set([
    ...names.values(), `/xl/styles.${extension}`, `/xl/sharedStrings.${extension}`, '/xl/theme/theme1.xml', '/xl/persons/person.xml', BAGS.part,
  ].map((name) => name.toLowerCase()));
  const { parts: kept, place: keptAt } = separateKeptParts(keptParts(whole, extension, macros, onWarning), (name, kind) => {
    const key = name.toLowerCase();
    return reserved.has(key) || GENERATED.test(name) || (key === `/xl/metadata.${extension}` && !kind.includes('heetMetadata')) ||
      Object.values(RICH_PARTS).some(({ part, type }) => key === part.toLowerCase() && kind !== type);
  });
  let pictures = whole.media;
  if (Object.values(pictures).some(({ type }) => type === 'image/x-svm')) {
    const [{ drawnMedia }, { writtenFonts }] = await Promise.all([import('../../core/ole/art/scene-emf.ts'), import('../../core/ole/art/measures.ts')]);
    pictures = await drawnMedia(pictures, writtenFonts);
  }
  const media = new MediaWriter(file, pictures, '/xl');
  const place = (part: string): string | undefined => part.startsWith(MODEL_PREFIX)
    ? names.get(part.slice(MODEL_PREFIX.length))
    : keptAt(part) ?? names.get(part) ?? media.place(part);
  const drawing: WriteContext = {
    package: file, source: workbookPart, media, place, charts,
    ...(whole.fonts && { fonts: whole.fonts }),
    ...(diagram && { diagram }),
  };
  writeKeptParts(kept, file, place, (source) => names.get(source) ?? place(source)); // first, so that their relationships keep their ids
  const queryOf = (table: string): string | undefined => file.relationships(names.get(tablePart(table))!).find(({ type: kind }) => kind === 'queryTable')?.target;
  const workbook = withQueries(whole, {
    of(table) { const part = queryOf(table); return part === undefined ? undefined : target.read(file, part); },
    put(table, query) { const part = queryOf(table)!; target.put(file, part, file.type(part), query); },
    drop(table) { file.delete(queryOf(table) ?? ''); file.delete(names.get(tablePart(table))!); }, // which is not written yet, but leads to the query
  }), { sheets } = workbook;

  // Kept XML without what leads to parts that are gone, or that the file never had: Office repairs a file that refers to nothing
  const isLost = (element: XmlElement): boolean =>
    (/^x\d*:/.test(element.name) && element.attributes['r:id'] === '') ||
    element.children.some((node) => isElement(node) && isLost(node));
  const leadsNowhere = (reference: string | undefined): boolean => {
    const { target, external } = (reference && parseReference(reference)) || {};
    return reference === '' || (target !== undefined && !external && place(target) === undefined);
  };
  const restore = (extra: string | undefined, source: string, only?: string): XmlElement | undefined => {
    const visit = (element: XmlElement, depth: number): XmlElement | undefined => {
      if (depth) {
        const children = element.children.flatMap((node): readonly XmlNode[] => {
          const whole = isElement(node) ? visit(node, node.name === 'x:extLst' ? 1 : depth - 1) : node;
          return whole ? [whole] : [];
        });
        return children.length || !element.children.length
          ? restoreFonts({ ...element, children }, (font) => styles.font(font))
          : undefined;
      }
      if (element.name === 'x:pageSetup' && leadsNowhere(element.attributes['r:id'])) {
        const { 'r:id': _, ...attributes } = element.attributes; // the settings of a printer, which the others do not need
        element = { ...element, attributes };
      }
      let isWhole = !isLost(element);
      if (!isWhole)
        onWarning?.({ message: `Something that leads to no part of the file is left out: ${element.name}`, where: source });
      const restored = restoreElement(element, file, source, (part) => {
        const now = place(part);
        if (now === undefined) isWhole = false;
        return now;
      });
      return isWhole ? restoreCodes(restored, (code) => styles.code(code)) : undefined;
    };
    const root = parseExtra(extra);
    return (
      root &&
      visit(
        only === undefined ? root : { ...root, children: root.children.filter((node) => isElement(node) && node.name === only) },
        2,
      )
    );
  };

  // ---- what the sheets share ----

  const styles = new StyleWriter(workbook),
    strings: SharedString[] = [],
    stringNumbers = new Map<string | RichText, number>();
  let count = 0, unreadable = 0;
  const onUnreadable = (formula: string): void => {
    if (!unreadable++) onWarning?.({ message: `Excel cannot read the formula ${formula.slice(0, 100)}: it shows only its value there` });
  };
  const metadataPart = Object.entries(kept).find(([, { type: kind }]) => kind.includes('heetMetadata'))?.[0];
  const keptMetadata = metadataPart === undefined ? undefined : target.read(file, metadataPart);
  let dynamic: ReturnType<typeof withDynamic> | undefined;
  // Newer errors and pictures in cells have their entries in the metadata. Nothing is looked for before a cell asks.
  const richPart = (kind: keyof typeof RICH_PARTS): string | undefined =>
    Object.entries(kept).find(([, { type: one }]) => one === RICH_PARTS[kind].type)?.[0];
  const richXml = (kind: keyof typeof RICH_PARTS): XmlElement | undefined => {
    const name = richPart(kind);
    return name === undefined ? undefined : file.xml(name);
  };
  let rich: RichValues | undefined;
  const richValues = (): RichValues =>
    (rich ??= new RichValues(
      { metadata: keptMetadata, values: richXml('values'), structures: richXml('structures'), pictures: richXml('pictures') },
      picturesInCells(file, workbookPart, (_, part) => (part === undefined ? undefined : file.xml(part)), {
        add: (part) => part,
      }),
      (id) => media.add(id),
    ));
  const cells: Omit<CellSource, 'grid' | 'tableAt'> = {
    backups: new TextBackups(),
    fromOdf: workbook.dialect === 'opendocument',
    customCalendar: hasCustomCalendar(workbook, macros),
    date1904: workbook.calculation.date1904 === true,
    valueIndex: (value, mark, hasFormula) => richValues().index(value, mark, hasFormula),
    formatIndex: (format) => styles.format(format),
    stringIndex(text, phonetics, format) {
      const value = typeof text === 'string' ? text : completeText(text, resolveFormat(workbook, format).font);
      count++;
      const key =
        phonetics === undefined
          ? value
          : `${typeof value === 'string' ? value : serialize(writeText(value, 'x:si'))}\0${phonetics}`;
      let number = stringNumbers.get(key);
      if (number === undefined) {
        const readings = phonetics === undefined ? undefined : { phonetics: withFontIds(phonetics, (font) => styles.font(font)) };
        stringNumbers.set(key, (number = strings.push({ value, ...readings }) - 1));
      }
      return number;
    },
    dynamicIndex: () => (dynamic ??= withDynamic(keptMetadata)).index,
    keepsMetadata: metadataPart !== undefined,
    tables: tableNames(workbook),
    onUnreadable,
    onLongText: (length, retained) => onWarning?.({ message: retained
      ? `Excel can display only 32,767 of ${length} characters. TenOffice kept the full text in the shared strings part.`
      : `A text of ${length} characters was cut: Excel has room for 32,767 in a cell` }),
  };
  const relate = (part: string, kind: string, contentType: string, element: XmlElement, uri?: string): string => {
    target.put(file, part, contentType, element);
    return file.relate(workbookPart, kind, part, uri ? { uri } : {});
  };

  // ---- sheets ----

  const slicers = slicerWriter(workbook, extension, onWarning);
  const sheetIds = sheets.map((sheet) => {
    const { relationship, uri } = SHEETS[sheet.type ?? 'worksheet'];
    return file.relate(workbookPart, relationship, partOf(sheet), uri ? { uri } : {});
  });
  const caches = cacheKeys.flatMap((key) => {
    const cache = completed(entryOf(workbook.pivotCaches!, key)!, workbook),
      number = cacheNumbers.get(key)!,
      part = cachePart(number, extension);
    const written = writePivotCache(cache, workbook, restore(cache.xml, part), (code) => styles.code(code)),
      rows = cache.records ?? written?.records;
    if (!written) return [];
    let { definition } = written;
    if (rows !== undefined) {
      const name = `/xl/pivotCache/pivotCacheRecords${number}.${extension}`;
      if (typeof rows !== 'string') target.put(file, name, TYPES.pivotRecords, rows);
      else if (extension === 'xml') file.set(name, TYPES.pivotRecords, rows);
      else target.put(file, name, TYPES.pivotRecords, parseXml(rows));
      definition = {
        ...definition,
        attributes: { ...definition.attributes, 'r:id': file.relate(part, 'pivotCacheRecords', name) },
      };
    }
    definition = slicers.known(key, number, definition);
    return [{ key, number, part, cache, id: relate(part, 'pivotCacheDefinition', TYPES.pivotCache, definition) }];
  });
  const cacheByKey = new Map(caches.map((item) => [item.key, item]));
  let pivots = 0;
  const pivot = ({ cache }: PivotTable) => {
    const found = cache === undefined ? undefined : cacheByKey.get(cache);
    return (
      found && {
        cacheId: found.number, cachePart: found.part, cache: found.cache,
        part: `/xl/pivotTables/pivotTable${++pivots}.${extension}`,
      }
    );
  };
  const { font: normal } = styleFormat(workbook.styles);
  const objects: { target: string; program: string }[] = [];
  const activeSheet = sheets[workbook.activeSheet ?? 0] ? (workbook.activeSheet ?? 0) : 0;
  for (const [i, sheet] of sheets.entries())
    await writeSheet(withHiddenRest(sheet), {
      target, drawing, styles, cells,
      number: numbers.get(sheet.id)!,
      colors: { theme: workbook.theme.colors, ...(workbook.palette && { palette: workbook.palette }) },
      index: i + 1,
      isActive: i === activeSheet,
      normal,
      externals: workbook.externals ?? [],
      linkObject: (target, program) => (workbook.externals?.length ?? 0) + objects.push({ target, program }),
      tableNumber: (id) => tableNumbers.get(id)!,
      pivot, restore, onWarning, slicers: slicers.views(i),
    });

  // ---- the workbook ----

  const themePart = '/xl/theme/theme1.xml',
    extra = restore(workbook.extra, workbookPart, 'x:workbook');
  file.set(themePart, TYPES.theme, writeXml(writeTheme(workbook.theme, forPart(drawing, themePart))));
  file.relate(workbookPart, 'theme', themePart);
  relate(
    `/xl/styles.${extension}`,
    'styles',
    TYPES.styles,
    styles.write(restore(workbook.extra, `/xl/styles.${extension}`, 'x:styleSheet')),
  );
  if (styles.boxes.size && extension === 'xml') {
    file.set(BAGS.part, BAGS.type, writeXml(writeBags(styles.boxes), { prefix: 'xfpb' }));
    file.relate(workbookPart, BAGS.relationship, BAGS.part, { uri: BAGS.uri });
  }
  if (strings.length) {
    await target.strings(file, `/xl/sharedStrings.${extension}`, TYPES.sharedStrings, strings, count, cells.backups);
    file.relate(workbookPart, 'sharedStrings', `/xl/sharedStrings.${extension}`);
  }
  const picturesPart = richPart('pictures') ?? RICH_PARTS.pictures.part;
  const written = rich?.write(dynamic?.root ?? keptMetadata, (part) => file.relate(picturesPart, 'image', part)),
    metadata = written?.metadata ?? dynamic?.root;
  if (metadata) relate(metadataPart ?? `/xl/metadata.${extension}`, 'sheetMetadata', TYPES.metadata, metadata);
  for (const kind of written ? (['values', 'structures', 'pictures'] as const) : []) {
    const { part: usual, type: contentType, relationship, uri, prefix } = RICH_PARTS[kind],
      part = richPart(kind) ?? usual,
      element = written![kind];
    if (!element) continue;
    file.set(part, contentType, writeXml(element, { prefix }));
    file.relate(workbookPart, relationship, part, { uri });
  }
  if (workbook.people) {
    const part = '/xl/persons/person.xml';
    file.set(
      part,
      TYPES.people,
      writeXml(writePeople(workbook.people, child(parseExtra(workbook.extra), 'xltc:personList')), { prefix: 'xltc' }),
    );
    file.relate(workbookPart, 'person', part, { uri: PEOPLE_URI });
  }
  const externals = (workbook.externals ?? []).map((book, i) => {
    const part = `/xl/externalLinks/externalLink${i + 1}.${extension}`;
    const element = writeExternal(
      book,
      (to) => book.base ? file.relate(part, book.base, to, { external: true, uri: FOLDER_URI + book.base })
        : file.relate(part, 'externalLinkPath', to, { external: true }),
      (text) => restore(text, part),
    );
    return xml('x:externalReference', { 'r:id': relate(part, 'externalLink', TYPES.external, element ?? xml('x:externalLink')) });
  });
  for (const { target, program } of objects) {
    const part = `/xl/externalLinks/externalLink${externals.length + 1}.${extension}`;
    const element = externalObject(program, file.relate(part, 'oleObject', target, { external: true }));
    externals.push(xml('x:externalReference', { 'r:id': relate(part, 'externalLink', TYPES.external, element) }));
  }

  const places = { sheet: (id: string) => numbers.get(id), table: (id: string) => tableNumbers.get(id) };
  const cacheLists = slicers.lists(caches, slicers.writeCaches(file, workbookPart, target, places));
  const { calculation, protection } = workbook, saved = savedByExcel.get(given),
    calculating = writeFields(calculation, CALCULATION),
    // OpenFormula counts code points in LEN, MID and REPLACE. Select the
    // matching Excel behavior without rewriting formulas or their references.
    compatibility = workbook.dialect === 'opendocument' && calculation.compatibilityVersion === undefined
      ? { ...calculation, compatibilityVersion: 2 } : calculation,
    definedNames = [...writeNames(workbook, macros, onUnreadable), ...slicers.names];
  target.put(
    file, workbookPart, type,
    mergeExtra(
      sorted(
        xml(
          'x:workbook', null,
          saved?.fileVersion,
          xml('x:workbookPr', { date1904: calculation.date1904 }),
          protection && mergeExtra(xml('x:workbookProtection', writeFields(protection, PROTECTION)), protection.extra),
          xml('x:bookViews', null, xml('x:workbookView', { activeTab: activeSheet || undefined })),
          xml(
            'x:sheets', null,
            sheets.map(({ name, id, state }, i) =>
              xml('x:sheet', {
                'name': escapeInline(name),
                'sheetId': numbers.get(id),
                'state': state === 'visible' ? undefined : state,
                'r:id': sheetIds[i],
              }),
            ),
          ),
          externals.length > 0 && xml('x:externalReferences', null, externals),
          definedNames.length > 0 && xml('x:definedNames', null, definedNames),
          xml('x:calcPr', saved ? { ...calculating, calcId: saved.calcId } : calculating),
          cacheLists.pivots,
          writeExtensions([
            ...cacheLists.extensions,
            [COMPATIBILITY_URI, compatibility.compatibilityVersion !== undefined
              && xml('xlwcv:version', writeFields(compatibility, COMPATIBILITY))],
          ]),
        ),
      ),
      extra,
    ),
  );
  file.relate('', 'officeDocument', workbookPart);
  writeProperties(file, workbook.properties);
  return file;
}

// Numbers for ids: those that are numbers already stay, others get what is free.
export function numbered(ids: readonly string[], least = 1): Map<string, number> {
  const isNumber = (id: string): boolean => /^(?:0|[1-9]\d{0,8})$/.test(id) && Number(id) >= least,
    result = new Map(ids.filter(isNumber).map((id) => [id, Number(id)])),
    used = new Set(result.values());
  let next = 1;
  for (const id of ids) {
    if (result.has(id)) continue;
    while (used.has(next)) next++;
    used.add(next);
    result.set(id, next);
  }
  return result;
}

const PARTS_OF_ONE = /^application\/vnd\.ms-excel\.(?!.*\+xml$)|\.spreadsheetml\.(?!printerSettings)/;
const EMBEDDED =
  /\.spreadsheetml\.(?:sheet|template)$|^application\/vnd\.ms-excel\.(?:sheet|template|addin)\.(?:binary\.)?macroEnabled(?:\.12)?$/i;

// Of the parts that were kept, those that this kind of file can have. The parts that xlsb writes in binary are of use to
// that alone, and the other way around. Macros and custom XML can also come from an xls.
function keptParts(
  { kept }: Workbook,
  extension: 'xml' | 'bin',
  macros: boolean,
  onWarning: WriteOptions['onWarning'],
): Record<string, KeptPart> {
  if (!kept) return {};
  if (kept.format !== 'xlsx' && kept.format !== 'xlsb') {
    // XLS keeps the original storage paths for a save back to XLS. Pair the streams only when converting.
    const items = new Map<string, CustomXmlItem>(), projects: [string, KeptPart][] = [];
    for (const [name, part] of Object.entries(kept.parts)) {
      if (macros && part.from && MACROS.test(part.type)) projects.push([name, part]);
      const match = kept.format === 'xls' && /^MsoDataStore\/([^/]+)\/(Item|Properties)$/i.exec(name);
      if (match) {
        const field = match[2]!.toLowerCase() === 'item' ? 'data' : 'properties';
        items.set(match[1]!, { ...items.get(match[1]!), [field]: part.data });
      }
    }
    return { ...customXmlOf(items.values(), WORKBOOK, onWarning), ...Object.fromEntries(projects) };
  }
  const isOther = kept.format !== (extension === 'xml' ? 'xlsx' : 'xlsb');
  const isOfOther = (type: string): boolean => isOther && !EMBEDDED.test(type) && PARTS_OF_ONE.test(type);
  const parts = Object.entries(kept.parts),
    lost = parts.filter(([, { type }]) => isOfOther(type)).map(([name]) => name);
  if (lost.length) onWarning?.({ message: `Parts that only an ${kept.format} can have are left out: ${lost.join(', ')}` });
  return Object.fromEntries(parts.filter(([, { type }]) => (macros || !MACROS.test(type)) && !isOfOther(type)));
}

// `macros`: whether formulas may have the functions of macro sheets, as GET.CELL.
export function writeNames(workbook: Workbook, macros: boolean, onUnreadable: (formula: string) => void = () => {}): XmlElement[] {
  const { names, sheets } = workbook, tables = tableNames(workbook), customCalendar = hasCustomCalendar(workbook, macros);
  const places = new Map(sheets.map(({ id }, i) => [id, i]));
  const filters = sheets.flatMap(({ id, name, filter }): DefinedName[] => {
    const range = filter && parseRange(filter.range);
    return range && !names.some((one) => one.name === FILTER_NAME && one.sheet === id)
      ? [{ name: FILTER_NAME, formula: areaName(areaOf(range, true, { sheet: name })), sheet: id, hidden: true }]
      : [];
  });
  return [...names, ...filters].flatMap((name) => {
    const { formula, sheet, macro, extra } = name, localSheetId = sheet === undefined ? undefined : places.get(sheet);
    if (sheet !== undefined && localSheetId === undefined) return []; // of a sheet that is gone
    return [
      mergeExtra(
        xml(
          'x:definedName',
          { ...writeFields(name, NAME), localSheetId, ...(macro && !extra && { xlm: true }) },
          escape(writeReadable(namedArray(formula, '#N/A'), {
            tables, onUnreadable, macros, customCalendar, fromOdf: workbook.dialect === 'opendocument', date1904: workbook.calculation.date1904 === true,
          })),
        ),
        extra,
      ),
    ];
  });
}

