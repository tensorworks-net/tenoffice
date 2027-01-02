// One sheet: its part, and the parts that belong to it (comments, drawings, tables, pivot tables).
import type { Keeper } from '../../core/document/kept.ts';
import { forPart, readTarget, type ReadContext } from '../../core/drawing/ooxml/context.ts';
import { ShapeIds } from '../../core/drawing/ooxml/ids.ts';
import { entryOf, setEntry } from '../../core/entries.ts';
import type { Allowance } from '../../core/limits.ts';
import type { Hyperlink } from '../../core/text/properties.ts';
import { attribute, child, decodeXml, elements, isElement, type XmlElement } from '../../core/package/xml.ts';
import { soundMerges } from '../edit/ranges.ts';
import { EMPTY_GRID, GridBuilder } from '../grid.ts';
import type { CellComment, CellFormat, ExternalBook, PivotCacheField, PivotTable, Sheet, SheetTable, SlicerItems } from '../model.ts';
import type { CellSink } from './cells.ts';
import { parseVml, readBoxes, readNotes, readThreads, withoutNotes, writeVml } from './comments.ts';
import { CONDITIONS, readConditions } from './conditions.ts';
import { readControls, readSheetDrawings } from './drawings.ts';
import { keepCodes, keepFonts } from './codes.ts';
import { extension, leftover, type Known } from './extra.ts';
import { flagOn, readColor, readFields, refs, unescape, type Fields } from './fields.ts';
import { readFilter, readSort } from './filters.ts';
import { sheetPart, tablePart } from './names.ts';
import { readHeaderPictures } from './header-pictures.ts';
import { knownOfPage, readPage } from './page.ts';
import { readPivotTable, withSliced } from './pivots.ts';
import type { PartSource } from './read.ts';
import { inCapitals, IN_SHEET, readSlicers, withSlicers } from './slicers.ts';
import { readSparklines, SPARKLINES } from './sparklines.ts';
import { readTable } from './tables.ts';
import { readValidations, VALIDATIONS } from './validations.ts';
import {
  KNOWN_OF_VIEW, readColumns, readDefaults, readIgnoredErrors, readProtectedRanges, readProtection, readView,
} from './view.ts';

// What sheets need to know of the workbook they are in.
export interface SheetContext {
  readonly source: PartSource;
  readonly externals: readonly ExternalBook[];
  readonly drawing: ReadContext;
  readonly keeper: Keeper;
  readonly sink: Omit<CellSink, 'grid'>;
  readonly room: Allowance;                // for the cells of all sheets
  readonly differentials: readonly CellFormat[];
  readonly code: (id: number) => string | undefined; // of a number format
  readonly cacheOf: (part: string | undefined, id: string | undefined) =>
    { readonly id: string; readonly fields: readonly PivotCacheField[] } | undefined;
  readonly tableId: (wanted: string | undefined) => string; // gives each table a number of its own
  readonly slicerCaches: ReadonlyMap<string, SlicerItems>;
  readonly oldControls: typeof import('./old-controls.ts') | undefined; // if there is VML
  readonly slicedFields: ReadonlyMap<string, readonly string[]>; // of pivot tables: by `id of the sheet!name`
  // Reads something that may be damaged, which is then told and left out.
  readonly attempt: <T>(what: string, part: string, read: () => T) => T | undefined;
  readonly load: (what: string, part: string | undefined) => XmlElement | undefined;
}

type Basics = Pick<Sheet, 'id' | 'name' | 'type' | 'state'>;
const OUTLINE: Fields<NonNullable<Sheet['outline']>> = {
  summaryBelow: ['summaryBelow', flagOn],
  summaryRight: ['summaryRight', flagOn],
};

const KNOWN: Known = {
  attributes: ['mc:Ignorable'],
  extensions: [CONDITIONS, VALIDATIONS, SPARKLINES, ...inCapitals(IN_SHEET)],
  children: {
    ...KNOWN_OF_VIEW,
    'x:sheetPr': {
      attributes: ['codeName', 'filterMode'],
      children: {
        'x:tabColor': true,
        'x:outlinePr': { attributes: ['summaryBelow', 'summaryRight'] },
        'x:pageSetUpPr': { attributes: ['fitToPage'] },
      },
    },
    'x:dimension': true, 'x:mergeCells': true, 'x:conditionalFormatting': true, 'x:dataValidations': true, 'x:autoFilter': true,
    'x:sortState': true, 'x:hyperlinks': true, 'x:drawing': true, 'x:picture': true, 'x:tableParts': true, 'x:sheetData': true,
    'x:row': true,
    'x:c': true, // the last two have no place here, but there are files
  },
};
// Relationships of a sheet that lead to what the model has, or to what is stale once anything changes.
const MODELED: ReadonlySet<string> = new Set([
  'comments', 'threadedComment', 'vmlDrawing', 'drawing', 'table', 'pivotTable', 'hyperlink', 'image', 'wsSortMap',
  'xlBinaryIndex', 'slicer', 'timeline',
]);

// Excel Strict puts its VML references in choices. Take the branch that we read and
// keep only that reference, so a later save cannot restore a second copy of the notes.
function withVml(root: XmlElement): XmlElement {
  if (!child(root, 'mc:AlternateContent')) return root;
  return { ...root, children: root.children.map((node) => {
    if (!isElement(node) || node.name !== 'mc:AlternateContent') return node;
    const choice = child(node, 'mc:Choice'), [one, more] = [...elements(choice)];
    return choice?.attributes['Requires'] === 'v' && !more && (one?.name === 'x:legacyDrawing' || one?.name === 'x:legacyDrawingHF') ? one : node;
  }) };
}

export function readSheet(basics: Basics, part: string, context: SheetContext): Sheet {
  const { source, keeper, differentials, attempt, load } = context,
    { package: file } = context.drawing,
    drawing = forPart(context.drawing, part),
    grid = new GridBuilder(context.room);
  attempt('links of the sheet', part, () => file.relationships(part));
  const xml = attempt('sheet', part, () => source.sheet(file, part, { ...context.sink, grid }));
  if (!xml) return { ...basics, grid: EMPTY_GRID };
  const root = withVml(xml);

  const properties = child(root, 'x:sheetPr'),
    tabColor = readColor(child(properties, 'x:tabColor')),
    code = attribute(properties, 'codeName');
  const outline = readFields(child(properties, 'x:outlinePr'), OUTLINE),
    defaults = readDefaults(root),
    protection = readProtection(root),
    protectedRanges = readProtectedRanges(root);
  const merges = soundMerges([...elements(child(root, 'x:mergeCells'), 'x:mergeCell')].flatMap(({ attributes: { ref } }) => (ref ? [refs.read(ref)] : [])));
  const conditions = readConditions(root, extension(root, CONDITIONS), differentials),
    validations = readValidations(root, extension(root, VALIDATIONS));
  const filter = readFilter(root, differentials),
    sort = readSort(root, differentials),
    sparklines = readSparklines(extension(root, SPARKLINES));
  const links = readLinks(root, drawing), ignoredErrors = readIgnoredErrors(root), page = readPage(root);
  readColumns(root, grid, context.sink.formats);

  const related = (type: string): string[] =>
    file
      .relationships(part)
      .filter((one) => one.type === type && !one.external)
      .map(({ target }) => target);
  const ofReference = (element: XmlElement | undefined): string | undefined =>
    file.relationship(part, attribute(element, 'r:id'))?.target;

  const tables = [...elements(child(root, 'x:tableParts'), 'x:tablePart')].flatMap((entry): SheetTable[] => {
    const name = ofReference(entry), table = load('table', name);
    if (!name || !table) return [];
    const id = context.tableId(attribute(table, 'id'));
    for (const { id: relationship, type, target, external, uri } of file.relationships(name)) {
      if (!external) keeper.part(target, { source: tablePart(id), id: relationship, type, ...(uri && { uri }) }); // the query it is filled by
    }
    return [readTable(table, id, differentials)];
  });
  const pivots = related('pivotTable').flatMap((name): PivotTable[] => {
    const pivot = load('pivot table', name);
    if (!pivot) return [];
    const cache = context.cacheOf(file.related(name, 'pivotCacheDefinition'), attribute(pivot, 'cacheId'));
    const read = readPivotTable(
      pivot,
      cache?.id,
      (element) => keeper.keep(keepCodes(element, context.code), name),
      context.code,
      cache?.fields ?? [],
    );
    return [withSliced(read, context.slicedFields.get(`${basics.id}!${read.name}`))];
  });

  const vmlPart = ofReference(child(root, 'x:legacyDrawing')),
    vml =
      vmlPart === undefined
        ? undefined
        : attempt('boxes of the notes', vmlPart, () => {
            const data = file.data(vmlPart);
            return data && parseVml(decodeXml(data));
          });
  const threads = related('threadedComment').flatMap((name) => {
    const list = load('comments', name);
    return list ? readThreads(list) : [];
  });
  const noteShapes = new Set<string>();
  const notes = related('comments').flatMap((name): CellComment[] => {
    const list = load('notes', name);
    return list ? readNotes(list, readBoxes(vml), threads, noteShapes) : [];
  });
  const comments = [...notes, ...threads];
  const controls = readControls(root, drawing), listed = [...elements(root, 'x:drawing')].flatMap((entry) => {
    const name = ofReference(entry), list = load('drawings', name);
    return !name || !list
      ? []
      : (attempt('drawings', name, () =>
          readSheetDrawings(list, { ...forPart(drawing, name), ids: new ShapeIds(list) }, controls, noteShapes),
        ) ?? []);
  });
  const withControls =
    (vmlPart !== undefined &&
      attempt('controls', vmlPart, () => context.oldControls?.withOldControls(listed, vml, controls, forPart(drawing, vmlPart)))) ||
    listed;
  const onLost = (name: string): void => context.drawing.warn?.({ message: `The slicer ${name} is left out: the file does not say what it filters`, where: part });
  const objects = child(root, 'x:oleObjects');
  const placed = objects && context.oldControls ? context.oldControls.withObjects(withControls, objects, context.externals, drawing) : withControls;
  const drawings = withSlicers(placed, readSlicers(file, part, load, context.slicerCaches), onLost);
  const background = readTarget(attribute(child(root, 'x:picture'), 'r:id'), drawing).media;

  const picturesPart = ofReference(child(root, 'x:legacyDrawingHF')),
    picturesVml =
      picturesPart === undefined
        ? undefined
        : attempt('pictures of headers', picturesPart, () => {
            const data = file.data(picturesPart);
            return data && parseVml(decodeXml(data));
          });
  const pictures =
    picturesPart === undefined
      ? undefined
      : readHeaderPictures(picturesVml, (id) => readTarget(id, forPart(drawing, picturesPart)).media);

  // Of the VML stays what is there beside notes, which are written anew
  const otherVml = vml && withoutNotes(vml), keepsVml = vmlPart !== undefined && (!vml || otherVml !== undefined);
  const rest = leftover(firstViewOnly(root), {
    ...KNOWN,
    children: {
      ...KNOWN.children,
      ...knownOfPage(root),
      ...(protection && { 'x:sheetProtection': true }),
      ...(!keepsVml && { 'x:legacyDrawing': true }),
      ...(pictures && { 'x:legacyDrawingHF': true }),
    },
  });
  const extra = rest && keeper.keep(keepFonts(keepCodes(rest, context.code), context.sink.fontOf), part),
    keptVml = vmlPart === undefined ? undefined : entryOf(keeper.parts, vmlPart);
  if (keptVml && otherVml) setEntry(keeper.parts, vmlPart!, { ...keptVml, data: new TextEncoder().encode(writeVml(otherVml)) });
  for (const { id, type, target, external, uri } of file.relationships(part)) {
    if (!external && !MODELED.has(type) && !entryOf(keeper.parts, target))
      keeper.part(target, { source: sheetPart(basics.type ?? 'worksheet', basics.id), id, type, ...(uri && { uri }) });
  }

  return {
    ...basics,
    ...(tabColor && { tabColor }),
    grid: grid.build(),
    ...(defaults && { defaults }),
    ...readView(root),
    ...(merges.length && { merges }),
    ...(conditions.length && { conditions }),
    ...(validations.length && { validations }),
    ...(filter && { filter }),
    ...(sort && { sort }),
    ...(tables.length && { tables }),
    ...(links.length && { links }),
    ...(comments.length && { comments }),
    ...(drawings.length && { drawings }),
    ...(sparklines.length && { sparklines }),
    ...(pivots.length && { pivots }),
    ...(Object.keys(outline).length && { outline }),
    ...(protection && { protection }),
    ...(protectedRanges && { protectedRanges }),
    ...(ignoredErrors && { ignoredErrors }),
    ...((page || pictures) && { page: { ...page, ...(pictures && { headerFooter: { ...page?.headerFooter, pictures } }) } }),
    ...(background !== undefined && { background }),
    ...(code && { code }),
    ...(extra && { extra }),
  };
}

// The view of the first window is in the model, and those of others are kept whole.
function firstViewOnly(root: XmlElement): XmlElement {
  const views = child(root, 'x:sheetViews'), [first] = elements(views, 'x:sheetView');
  return {
    ...root,
    children: root.children.flatMap((node) =>
      node !== views ? [node] : first ? [{ ...views, children: [first] } as XmlElement] : [],
    ),
  };
}

function readLinks(root: XmlElement, { package: file, source }: ReadContext): NonNullable<Sheet['links']>[number][] {
  return [...elements(child(root, 'x:hyperlinks'), 'x:hyperlink')].flatMap(({ attributes }) => {
    const { ref: range, location, tooltip, display, 'r:id': id } = attributes, target = file.relationship(source, id)?.target;
    const link: Hyperlink = {
      ...(target && { url: target }),
      ...(location && { anchor: unescape(location) }),
      ...(tooltip && { tooltip: unescape(tooltip) }),
    };
    return range && (target || location) ? [{ range: refs.read(range), link, ...(display && { text: unescape(display) }) }] : [];
  });
}

