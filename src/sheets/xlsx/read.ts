// Reads a SpreadsheetML file: the workbook, what its sheets share (strings, formats, theme, caches), and the sheets. An xlsb
// has the same parts in a binary form, so where the elements come from is said by a `PartSource`.
import { DocumentError, type FontInfo, type ReadOptions, type Warning } from '../../core/document/document.ts';
import { Keeper } from '../../core/document/kept.ts';
import { PROPERTY_RELATIONSHIPS, readProperties } from '../../core/document/ooxml-properties.ts';
import { OFFICE_THEME } from '../../core/drawing/office-theme.ts';
import { chartsOf, forPart, hasVml, MediaReader, type ReadContext } from '../../core/drawing/ooxml/context.ts';
import { readTheme } from '../../core/drawing/ooxml/theme.ts';
import { entryOf, setEntry } from '../../core/entries.ts';
import { DamagedError } from '../../core/error.ts';
import { Allowance } from '../../core/limits.ts';
import { Package } from '../../core/package/opc.ts';
import {
  attribute, child, decodeXml, elements, scanXml, serialize, textContent, weightOf, writeXml, xml, type XmlElement, type XmlNode,
} from '../../core/package/xml.ts';
import { savedByExcel } from '../excel-version.ts';
import type { CalculationSettings, CellValue, DefinedName, ExternalBook, PivotCache, Sheet, Workbook } from '../model.ts';
import { rangeName, parseRange } from '../refs.ts';
import { readSheet as readCells, type CellSink } from './cells.ts';
import { BAGS, readBags } from './checkboxes.ts';
import { readPeople } from './comments.ts';
import { extension, keepText, leftover, type Known } from './extra.ts';
import { readExternal } from './externals.ts';
import { flag, integer, isYes, number, readFields, text, unescape, unless, words, type Fields } from './fields.ts';
import { readFormula } from './formula.ts';
import { readMetadata } from './metadata.ts';
import { readErrors, readPictures, type PictureLists } from './rich-values.ts';
import { cachePart, MODEL_PREFIX, SHEETS, sheetPart, WORKBOOK } from './names.ts';
import { inCapitals, IN_WORKBOOK, isNameOfCache, readSlicerCaches, slicedFields, withColumns } from './slicers.ts';
import { keepCodes } from './codes.ts';
import { readPivotCache } from './pivots.ts';
import { readSheet, type SheetContext } from './sheet-read.ts';
import { type Original, readOriginals } from './text-backup.ts';
import { readPhonetics, readText } from './strings.ts';
import { readStyles } from './styles.ts';
import { cellFontsOf, noteCellFonts, withFonts } from '../fonts.ts';

export interface PartSource {
  readonly format: 'xlsx' | 'xlsb';        // what parts that are kept belong to
  // The root of a part as SpreadsheetML has it.
  xml(file: Package, part: string): XmlElement | undefined;
  // The root of a sheet without its cells, which go into `cells`.
  sheet(file: Package, part: string, cells: CellSink): XmlElement | undefined;
}

const XML_SOURCE: PartSource = {
  format: 'xlsx',
  xml: (file, part) => file.xml(part),
  sheet: (file, part, cells) => readCells(file.text(part), cells, file.elements),
};

export const COMPATIBILITY_URI = '{D14903EA-33C4-47F7-8F05-3474C54BE107}';
export const COMPATIBILITY: Fields<CalculationSettings> = {
  compatibilityVersion: ['setVersion', integer],
  warnBelowVersion: ['warnBelowVersion', unless(integer, 0)],
};
export const CALCULATION: Fields<CalculationSettings> = {
  mode: [
    'calcMode',
    unless(
      words(['automatic', 'automaticExceptTables', 'manual'], { automatic: 'auto', automaticExceptTables: 'autoNoTable' }),
      'automatic',
    ),
  ],
  iterate: ['iterate', flag],
  maxIterations: ['iterateCount', unless(integer, 100)],
  maxChange: ['iterateDelta', unless(number, 0.001)],
  fullOnLoad: ['fullCalcOnLoad', flag],
  precisionAsDisplayed: [
    'fullPrecision',
    { read: (value) => (isYes(value) ? undefined : true), write: (is) => (is ? '0' : undefined) },
  ],
};
export const NAME: Fields<DefinedName> = { name: ['name', text], comment: ['comment', text], hidden: ['hidden', flag] };
export const PROTECTION: Fields<NonNullable<Workbook['protection']>> = {
  structure: ['lockStructure', flag],
  windows: ['lockWindows', flag],
};
export const FILTER_NAME = '_xlnm._FilterDatabase';

const KNOWN: Known = {
  attributes: ['conformance'],
  extensions: [...inCapitals(IN_WORKBOOK), COMPATIBILITY_URI],
  children: {
    'x:fileVersion': true,
    'x:workbookPr': { attributes: ['date1904', 'dateCompatibility'] },
    'x:workbookProtection': true, 'x:sheets': true, 'x:externalReferences': true, 'x:definedNames': true,
    'x:bookViews': { children: { 'x:workbookView': { attributes: ['activeTab'] } } },
    'x:calcPr': {
      attributes: [
        'calcId', 'calcMode', 'iterate', 'iterateCount', 'iterateDelta', 'fullCalcOnLoad', 'fullPrecision', 'calcCompleted',
      ],
    },
    'x:pivotCaches': true, 'x:revisionPtr': true,
    'mc:AlternateContent': true, // where the file was, on whose computer
  },
};
// Relationships of the workbook that lead to what the model has, or to what is stale once anything changes.
const MODELED: ReadonlySet<string> = new Set([
  ...Object.values(SHEETS).map(({ relationship }) => relationship),
  'xlIntlMacrosheet', 'styles', 'theme', 'sharedStrings', 'calcChain', 'pivotCacheDefinition', 'externalLink', 'person',
  'revisionHeaders', 'usernames', 'sheetMetadata', 'slicerCache', 'timelineCache',
  BAGS.relationship,
]);
const MODELED_BY_FILE: ReadonlySet<string> = new Set(['officeDocument', ...PROPERTY_RELATIONSHIPS, 'origin']); // origin: of signatures, which a change breaks
const SHEET_TYPES = new Map<string, NonNullable<Sheet['type']>>([
  ['xlIntlMacrosheet', 'macro'],
  ...Object.entries(SHEETS).map(([type, { relationship }]) => [relationship, type as NonNullable<Sheet['type']>] as const),
]);
const MEDIA = /^(image|audio|video)\//;

export async function readPackage(file: Package, options: ReadOptions = {}, source: PartSource = XML_SOURCE): Promise<Workbook> {
  const [charts, oldControls] = await Promise.all([chartsOf(file), hasVml(file) ? import('./old-controls.ts') : undefined]);
  const part = file.related('', 'officeDocument') ?? WORKBOOK, warn = options.onWarning ?? ((_: Warning) => {});
  const attempt = <T>(what: string, where: string, read: () => T): T | undefined => {
    try {
      return read();
    } catch (error) {
      if (!(error instanceof DamagedError || error instanceof DocumentError)) throw error;
      warn({ message: `The ${what} could not be read: ${error.message}`, where });
      return undefined;
    }
  };
  const load = (what: string, name: string | undefined): XmlElement | undefined => {
    if (name === undefined) return undefined;
    attempt(`links of the ${what}`, name, () => file.relationships(name));
    return attempt(what, name, () => source.xml(file, name));
  };
  file.relationships(part);                // without them there is nothing to read
  const workbook = load('workbook', part);
  if (workbook?.name !== 'x:workbook') throw new DocumentError('damaged', 'There is no workbook in the file');

  // The names under which parts will be written, for what is kept may refer to them
  const claim = claimer(),
    claimCache = claimer(),
    listed = (list: string, name: string): XmlElement[] => [...elements(child(workbook, list), name)];
  const targetOf = (element: XmlElement) => file.relationship(part, attribute(element, 'r:id'));
  const sheets = listed('x:sheets', 'x:sheet').map((element) => {
    const { name = 'Sheet', sheetId, state } = element.attributes,
      found = targetOf(element),
      type = SHEET_TYPES.get(found?.type ?? '') ?? 'worksheet',
      hidden = state === 'hidden' || state === 'veryHidden' ? (state as 'hidden' | 'veryHidden') : undefined;
    return {
      basics: {
        id: claim(sheetId),
        name: unescape(name),
        ...(type !== 'worksheet' && { type }),
        ...(hidden && { state: hidden }),
      } as const,
      type,
      part: found?.target,
    };
  });
  // Slicers and timelines have lists of their own for data that no pivot table shows.
  const cacheLists = [
    child(workbook, 'x:pivotCaches'), child(extension(workbook, IN_WORKBOOK.pivots.toUpperCase()), 'x14:pivotCaches'),
    child(extension(workbook, IN_WORKBOOK.timelinePivots.toUpperCase()), 'x15:timelineCachePivotCaches'),
  ];
  const caches = cacheLists.flatMap((list) => elements(list, 'x:pivotCache')).flatMap((element) => {
    const target = targetOf(element)?.target;
    return target ? [{ id: claimCache(attribute(element, 'cacheId')), part: target }] : [];
  });
  const names = new Map([
    [part.toLowerCase(), WORKBOOK],
    ...sheets.flatMap((one) => (one.part ? [[one.part.toLowerCase(), sheetPart(one.type, one.basics.id)] as const] : [])),
    ...caches.map((one) => [one.part.toLowerCase(), cachePart(one.id)] as const),
  ]);
  for (const [path, name] of names) {
    if (!names.has(name.toLowerCase()) && file.has(name)) names.set(path, MODEL_PREFIX + name);
  }
  const media = new MediaReader(file),
    keeper = new Keeper(
      file,
      (name) => names.has(name.toLowerCase()),
      (name) => names.get(name.toLowerCase()),
      warn,
    );
  const fonts: Record<string, FontInfo> = {},
    drawing: ReadContext = {
      package: file, source: part, media, warn, fonts, ...(charts && { charts }),
      keep: (name) => {
        if (MEDIA.test(file.type(name))) media.add(name);
        else keeper.part(name);
      },
    };

  // What the sheets share
  const styles = readStyles(
    load('formats', file.related(part, 'styles')),
    readBags(load('boxes to tick', file.related(part, BAGS.relationship))),
  );
  const stringsPart = file.related(part, 'sharedStrings'),
    { strings, phonetics, originals } = (stringsPart &&
      attempt('texts', stringsPart, () => readStrings(file, stringsPart, source, styles.font))) || {
      strings: [],
      phonetics: new Map<number, string>(),
      originals: new Map<string, Original>(),
    };
  const metadataPart = file.related(part, 'sheetMetadata'),
    metadataRoot = load('metadata', metadataPart),
    metadata = readMetadata(metadataRoot);
  const richParts = {
    metadata: metadataRoot,
    values: load('values', file.related(part, 'rdRichValue')),
    structures: load('values', file.related(part, 'rdRichValueStructure')),
  };
  const richValues = metadata.hasMore && {
    errors: readErrors(richParts),
    pictures: readPictures(richParts, picturesInCells(file, part, load, media)),
  };
  const themePart = file.related(part, 'theme'),
    themeRoot = themePart === undefined ? undefined : attempt('theme', themePart, () => file.xml(themePart));
  const theme = themeRoot ? readTheme(themeRoot, forPart(drawing, themePart!)) : OFFICE_THEME;
  const date1904 = isYes(attribute(child(workbook, 'x:workbookPr'), 'date1904')),
    fileVersion = child(workbook, 'x:fileVersion'),
    fromExcel = source === XML_SOURCE && attribute(fileVersion, 'appName') === 'xl';
  const pivotCaches: Record<string, PivotCache> = {},
    cacheIds = new Map<string, string | undefined>();
  const readCache = (cache: (typeof caches)[number], root: XmlElement): void => {
    const records = file.related(cache.part, 'pivotCacheRecords');
    const recordsText = records === undefined ? undefined : attempt('data of a pivot table', records, () => {
      if (source === XML_SOURCE) return decodeXml(file.data(records) ?? new Uint8Array());
      const element = source.xml(file, records);
      return element && writeXml(element, { prefix: 'x' });
    });
    setEntry(pivotCaches, cache.id, readPivotCache(
      root,
      (element) => keeper.keep(keepCodes(element, styles.code), cache.part),
      recordsText || undefined,
      styles.code,
      date1904,
    ));
  };
  for (const cache of caches) {
    const key = cache.part.toLowerCase();
    if (!cacheIds.has(key)) cacheIds.set(key, cache.id);
    const root = load('data of a pivot table', cache.part);
    if (root) readCache(cache, root);
  }

  // Worksheet OLE links use the same external reference numbers as cell formulas.
  const externals = listed('x:externalReferences', 'x:externalReference').map((element): ExternalBook => {
    const target = targetOf(element)?.target, root = load('values of another workbook', target);
    if (!target || !root) return { sheets: [] };
    return readExternal(
      root,
      (id) => file.relationship(target, id),
      (kept) => keeper.kept(kept, target),
    );
  });
  const slicerCaches = readSlicerCaches(file, part, load, pivotCaches);
  const context: SheetContext = {
    source, drawing, keeper, attempt, load, externals, differentials: styles.differentials, room: new Allowance('cells', options),
    sink: {
      strings, phonetics, originals, formats: styles.formats, fontOf: styles.font, dynamic: metadata.dynamic,
      keepsMetadata: metadata.hasMore,
      ...richValues,
      date1904, fromExcel,
    },
    code: styles.code,
    cacheOf(name, wanted) {
      // A cache is linked twice, by the table's own relationship and by the
      // workbook's list. Either can survive when the other has been lost.
      const key = name?.toLowerCase();
      let id = key ? cacheIds.get(key) : undefined;
      if (name && key && !cacheIds.has(key)) {
        const root = file.has(name) ? load('data of a pivot table', name) : undefined;
        if (root?.name === 'x:pivotCacheDefinition') {
          id = claimCache(wanted);
          const cache = { id, part: name };
          caches.push(cache);
          names.set(key, cachePart(id));
          readCache(cache, root);
        }
        cacheIds.set(key, id);
      }
      if (id === undefined && wanted !== undefined && entryOf(pivotCaches, wanted)) id = wanted;
      const found = id === undefined ? undefined : entryOf(pivotCaches, id);
      return id === undefined ? undefined : { id, fields: found?.fields ?? [] };
    },
    tableId: claimer(),
    slicerCaches, slicedFields: slicedFields(slicerCaches.values()), oldControls,
  };
  const activeSheet = Number(attribute(child(workbook, 'x:bookViews', 'x:workbookView'), 'activeTab') ?? 0);
  const read = sheets.map((one, i): Sheet => {
    if (one.part !== undefined && file.has(one.part))
      return i === (sheets[activeSheet] ? activeSheet : 0)
        ? unselected(readSheet(one.basics, one.part, context))
        : readSheet(one.basics, one.part, context);
    warn({ message: `The sheet ${one.basics.name} is missing`, where: part });
    return readSheet(one.basics, '', { ...context, attempt: () => undefined });
  });

  // The rest of the workbook
  noteCellFonts(fonts, cellFontsOf(styles.formats, styles.styles));
  const peoplePart = file.related(part, 'person'),
    peopleRoot = load('people', peoplePart),
    people = peopleRoot && readPeople(peopleRoot);
  const calcPr = child(workbook, 'x:calcPr');
  const calculation: CalculationSettings = {
    ...(date1904 && { date1904 }),
    ...readFields(calcPr, CALCULATION),
    ...readFields(child(extension(workbook, COMPATIBILITY_URI), 'xlwcv:version'), COMPATIBILITY),
  };
  const lock = child(workbook, 'x:workbookProtection');
  const [view, ...views] = listed('x:bookViews', 'x:workbookView'); // of further windows
  const rest = leftover(
    view && views.length
      ? {
          ...workbook,
          children: workbook.children.map((node) =>
            node === child(workbook, 'x:bookViews') ? xml('x:bookViews', null, view) : node,
          ),
        }
      : workbook,
    KNOWN,
  );
  const extra = [
    rest && keeper.keep(rest, part),
    styles.rest && keeper.keep(styles.rest, file.related(part, 'styles')!),
    peopleRoot && keepPeople(peopleRoot),
  ]
    .filter(Boolean)
    .join('');

  for (const { id, type, target, external, uri } of file.relationships(part)) {
    if (!external && !entryOf(keeper.parts, target) && (!MODELED.has(type) || (type === 'sheetMetadata' && metadata.hasMore)))
      keeper.part(target, { source: WORKBOOK, id, type, ...(uri && { uri }) });
  }
  // Written as the writer does, which may add to it
  const keptMetadata = metadataPart === undefined ? undefined : entryOf(keeper.parts, metadataPart);
  if (keptMetadata && metadataRoot && source === XML_SOURCE)
    setEntry(keeper.parts, metadataPart!, {
      ...keptMetadata,
      data: new TextEncoder().encode(writeXml(metadataRoot, { prefix: 'x' })),
    });
  for (const { id, type, target, external, uri } of file.relationships('')) {
    if (!external && !MODELED_BY_FILE.has(type)) keeper.part(target, { source: '', id, type, ...(uri && { uri }) });
  }

  // Some of what is kept has numbers of formats in it
  const isNumbered = [
    extra,
    ...read.flatMap(({ extra = '', pivots = [], tables = [] }) => [
      extra,
      ...pivots.map((one) => one.xml ?? ''),
      ...tables.map((one) => one.extra ?? ''),
    ]),
  ].some((kept) => /[dD]xfId=/.test(kept));
  const result: Workbook = {
    kind: 'sheets', sheets: withColumns(read),
    names: readNames(listed('x:definedNames', 'x:definedName'), read, date1904, fromExcel).filter((one) => !isNameOfCache(one, slicerCaches)),
    styles: styles.styles,
    ...(isNumbered && styles.differentials.length && { differentials: styles.differentials }),
    ...(styles.tableStyles && { tableStyles: styles.tableStyles }),
    ...(styles.defaultTableStyle && { defaultTableStyle: styles.defaultTableStyle }),
    theme,
    ...(styles.palette && { palette: styles.palette }),
    calculation,
    ...(externals.length && { externals }),
    ...(caches.length && { pivotCaches }),
    ...(people && Object.keys(people).length && { people }),
    ...(activeSheet > 0 && activeSheet < read.length && { activeSheet }),
    ...(lock && {
      protection: {
        ...readFields(lock, PROTECTION),
        ...keepText(leftover(lock, { attributes: ['lockStructure', 'lockWindows'] })),
      },
    }),
    ...withFonts(fonts),
    media: media.media,
    properties: readProperties(file, warn),
    ...(Object.keys(keeper.parts).length && { kept: { format: source.format, parts: keeper.parts } }),
    ...(extra && { extra }),
  };
  const calcId = Number(attribute(calcPr, 'calcId'));
  if (fileVersion && attribute(fileVersion, 'appName') === 'xl' && isYes(attribute(calcPr, 'calcCompleted') ?? '1')
      && Number.isInteger(calcId) && calcId > 0 && calcId <= 0xffffffff) {
    savedByExcel.set(result, { fileVersion, calcId });
  }
  return result;
}

// The active sheet is always selected.
function unselected({ view, ...sheet }: Sheet): Sheet {
  const { selected: _, ...rest } = view ?? {};
  return { ...sheet, ...(Object.keys(rest).length && { view: rest }) };
}

// Gives out ids: the one that is wanted if it is a number of its own, else the next that is free.
function claimer(): (wanted: string | undefined) => string {
  const used = new Set<string>();
  return (wanted) => {
    let id = wanted !== undefined && /^\d+$/.test(wanted) && !used.has(wanted) ? wanted : undefined;
    for (let next = 1; id === undefined; next++) if (!used.has(String(next))) id = String(next);
    used.add(id);
    return id;
  };
}

function readNames(list: readonly XmlElement[], sheets: readonly Sheet[], date1904: boolean, fromExcel: boolean): DefinedName[] {
  const tables = new Set(sheets.flatMap(({ tables: own = [] }) => own.map(({ name }) => name.toLowerCase())));
  return list.flatMap((element): DefinedName[] => {
    const sheet = sheets[Number(attribute(element, 'localSheetId') ?? -1)],
      formula = readFormula(unescape(textContent(element)), date1904, fromExcel);
    const { xlm, function: isFunction, vbProcedure } = element.attributes,
      own = readFields(element, NAME),
      rest = leftover(element, { attributes: ['name', 'comment', 'hidden', 'localSheetId'] });
    // Where a filter is, is said by the filter
    if (own.name === FILTER_NAME && sheet?.filter && sameRange(formula, sheet.filter.range)) return [];
    if (formula === '#NAME?' && tables.has(own.name?.toLowerCase() ?? '')) return []; // Excel's stand-in in an xlsb for a table without brackets
    return [
      {
        name: '',
        ...own,
        formula,
        ...(sheet && { sheet: sheet.id }),
        ...((isYes(xlm) || isYes(isFunction) || isYes(vbProcedure)) && { macro: true }),
        ...keepText(rest),
      },
    ];
  });
}

function sameRange(formula: string, range: string): boolean {
  const place = parseRange(formula.slice(formula.lastIndexOf('!') + 1).replaceAll('$', '')), other = parseRange(range);
  return place !== undefined && other !== undefined && rangeName(place) === rangeName(other);
}

// People have an address and where it is known, which is kept unless it is only their name again.
const keepPeople = (root: XmlElement): string =>
  [...elements(root)].some(
    ({ attributes: { displayName, userId = displayName, providerId = 'None' } }) =>
      userId !== displayName || providerId !== 'None',
  )
    ? serialize(
        xml(
          'xltc:personList', null,
          [...elements(root)].map((person) => ({
            ...person,
            attributes: { userId: '', providerId: 'None', ...person.attributes },
          })),
        ),
      )
    : '';

// ---- pictures in cells ----

// Parts of the workbook have lists of them, the one for those placed there and the other for what IMAGE() found.
export function picturesInCells(
  file: Package, workbook: string,
  load: (what: string, part: string | undefined) => XmlElement | undefined,
  media: { add(part: string): string | undefined },
): PictureLists {
  const list = (relationship: string, idOf: (element: XmlElement) => string | undefined) => {
    const part = file.related(workbook, relationship),
      entries = [...elements(load('pictures in cells', part))];
    return (index: number): string | undefined => {
      const entry = entries[index],
        target = part !== undefined && entry ? file.relationship(part, idOf(entry)) : undefined;
      return target && !target.external ? media.add(target.target) : undefined;
    };
  };
  return {
    placed: list('richValueRel', (entry) => attribute(entry, 'r:id')),
    found: list('rdRichValueWebImage', (entry) => attribute(child(entry, 'xlrdwi:blip'), 'r:id')),
  };
}

// ---- shared strings ----

function readStrings(
  file: Package, part: string, source: PartSource,
  fontOf: CellSink['fontOf'],
): Pick<CellSink, 'strings' | 'phonetics' | 'originals'> {
  const strings: CellValue[] = [],
    originals = new Map<string, Original>(),
    phonetics = new Map<number, string>();
  const add = (item: XmlElement): void => {
    const sounds = readPhonetics(item, fontOf);
    if (sounds) phonetics.set(strings.length, sounds);
    strings.push(readText(item));
  };
  if (source !== XML_SOURCE) {
    for (const item of elements(source.xml(file, part), 'x:si')) add(item);
    return { strings, phonetics, originals };
  }
  // One by one as the text goes by, for there may be a million; most are a single x:t
  type Building = { readonly name: string; readonly attributes: Record<string, string>; readonly children: XmlNode[] };
  let current: Building | undefined;
  const stack: Building[] = [];
  scanXml(file.text(part), {
    open(name, attributes, count) {
      const element = { name, attributes, children: [] };
      if (current) {
        if ((!stack.length && name === 'x:t') || file.elements.take(weightOf(count))) current.children.push(element); // most texts are only that, and small
        stack.push(current);
        current = element;
      } else if (name === 'x:si' || name === 'x:extLst') current = element;
    },
    close(name) {
      if (!current) return;
      const done = current;
      current = stack.pop();
      if (!current && name === 'x:si') add(done);
      else if (!current && name === 'x:extLst') readOriginals(done, originals);
    },
    text(value) {
      current?.children.push(value);
    },
  });
  return { strings, phonetics, originals };
}

