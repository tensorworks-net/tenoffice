// One sheet with the parts that belong to it, into a package.
import type { ColorContext } from '../../core/color.ts';
import type { Warning } from '../../core/document/document.ts';
import type { Drawing } from '../../core/drawing/model.ts';
import { forPart, relateMedia, type WriteContext } from '../../core/drawing/ooxml/context.ts';
import { ShapeNumbers } from '../../core/drawing/ooxml/ids.ts';
import { attribute, child, decodeXml, isElement, writeXml, xml, type XmlElement } from '../../core/package/xml.ts';
import { printedChart } from '../chart-print.ts';
import { parseRange, rangeName } from '../refs.ts';
import type { CellFont, ExternalBook, PivotCache, PivotTable, Sheet } from '../model.ts';
import type { CellSource } from './cells.ts';
import { parseVml, writeBoxes, writeNotes, writeThreads, writeVml } from './comments.ts';
import { CONDITIONS, writeConditions } from './conditions.ts';
import { writeSheetDrawings } from './drawings.ts';
import { mergeExtra, ORDER, sorted, writeExtensions } from './extra.ts';
import { escapeInline, refs, writeColor } from './fields.ts';
import { writeFilter, writeSort } from './filters.ts';
import { SHEETS, sheetPart, tablePart, THREADS_URI, TYPES } from './names.ts';
import { fitsPage, writePage } from './page.ts';
import { writeHeaderPictures } from './header-pictures.ts';
import { originalObjects, splitDrawings, withoutControls } from './old-controls.ts';
import { appendObjects, writeObjects, type AddLink } from './objects.ts';
import { writePivotTable } from './pivot-write.ts';
import { writeViews, type SheetSlicers } from './slicers-write.ts';
import { SPARKLINES, writeSparklines } from './sparklines.ts';
import type { StyleWriter } from './styles.ts';
import { writeTable } from './tables.ts';
import { writeValidations } from './validations.ts';
import { writeColumns, writeIgnoredErrors, writeProtectedRanges, writeProtection, writeView } from './view.ts';
import type { PartTarget } from './write.ts';

export interface SheetWriteContext {
  readonly target: PartTarget;
  readonly linkObject: AddLink;
  readonly externals: readonly ExternalBook[];
  readonly drawing: WriteContext;
  readonly styles: StyleWriter;
  readonly cells: Omit<CellSource, 'grid' | 'tableAt'>;
  readonly colors: ColorContext;
  readonly number: number; // of the sheet, for the names of its part
  readonly index: number; // of the sheet, for the names of the others
  readonly isActive: boolean;
  readonly normal: CellFont | undefined; // of the style Normal
  readonly tableNumber: (id: string) => number;
  readonly pivot: (
    pivot: PivotTable,
  ) => { readonly cacheId: number; readonly cachePart: string; readonly part: string; readonly cache: PivotCache } | undefined;
  readonly restore: (extra: string | undefined, source: string) => XmlElement | undefined;
  readonly slicers: SheetSlicers;
  readonly onWarning?: ((warning: Warning) => void) | undefined;
}

const OTHER_IDS = 2048;                     // sheets have the thousand after their number for the ids of shapes in VML

export function writeSheet(sheet: Sheet, context: SheetWriteContext): void | Promise<void> {
  const { target, styles, number, index, restore } = context,
    type = sheet.type ?? 'worksheet',
    { root } = SHEETS[type],
    { package: file } = context.drawing;
  const part = sheetPart(type, number, target.extension),
    drawing = forPart(context.drawing, part),
    differential = (format: Parameters<StyleWriter['differential']>[0]): number => styles.differential(format);
  const { grid, filter, defaults, page, comments = [], tables = [] } = sheet,
    before = restore(sheet.extra, part),
    vmlPart = file.relationship(part, attribute(child(child(before, root), 'x:legacyDrawing'), 'r:id'))?.target;
  const placed = originalObjects(sheet.drawings ?? [], child(before, root, 'x:oleObjects'), context.externals, drawing);
  const oldVml = vmlOf(vmlPart), split = splitDrawings(placed, oldVml, number, context.colors);
  const kept = before && withoutControls(before, split.gone, split.moved);

  // Names go by the number of the sheet, unless a chart's own drawing or a part that is kept has that name.
  const free = (name: string, extension: string): string => {
    let at = index;
    while (file.has(`/xl/${name}${at}.${extension}`)) at++;
    return `/xl/${name}${at}.${extension}`;
  };
  const vmlName = vmlPart ?? free('drawings/vmlDrawing', 'vml');
  const { drawn: drawings, vml, listed } = ORDER[root]!.includes('x:oleObjects') && split.drawn.some(({ drawing }) => drawing.type === 'object')
    ? writeObjects(split.drawn, split.vml, sheet, number, context.normal, drawing, (id) => relateMedia(id, forPart(drawing, vmlName)), context.linkObject)
    : { ...split, listed: [] };
  const relate = (name: string, kind: string, contentType: string, element: XmlElement, uri?: string): string => {
    target.put(file, name, contentType, element);
    return file.relate(part, kind, name, uri ? { uri } : {});
  };
  const conditions = writeConditions(sheet.conditions, number, differential),
    extensions = writeExtensions([
      [CONDITIONS, conditions.extension],
      [SPARKLINES, writeSparklines(sheet.sparklines)],
      ...writeViews(file, part, context.slicers, target, free),
    ]);
  const isFiltered = Object.values(filter?.columns ?? {}).some((column) => column.type !== 'none');
  const outline = {
    summaryBelow: sheet.outline?.summaryBelow === false ? false : undefined,
    summaryRight: sheet.outline?.summaryRight === false ? false : undefined,
  };
  const properties = xml(
    'x:sheetPr',
    { codeName: sheet.code, filterMode: isFiltered || undefined },
    writeColor(sheet.tabColor, 'x:tabColor'),
    sheet.outline && xml('x:outlinePr', outline),
    fitsPage(page) && xml('x:pageSetUpPr', { fitToPage: true }),
  );

  const drawingId = drawings.length ? writeDrawings() : undefined, vmlId = writeVmlPart();
  if (comments.length) relate(free('comments', target.extension), 'comments', TYPES.comments, writeNotes(comments));
  const threads = comments.filter(({ threaded }) => threaded);
  if (threads.length) {
    const name = free('threadedComments/threadedComment', 'xml');
    file.set(name, TYPES.threads, writeXml(writeThreads(threads), { prefix: 'xltc' }));
    file.relate(part, 'threadedComment', name, { uri: THREADS_URI });
  }
  const tableIds = tables.map((table) => {
    const id = context.tableNumber(table.id);
    return relate(
      tablePart(id, target.extension),
      'table',
      TYPES.table,
      writeTable(table, id, differential, restore(table.extra, tablePart(id, target.extension)), context.cells.tables),
    );
  });
  for (const pivot of sheet.pivots ?? []) {
    const place = context.pivot(pivot),
      element =
        place &&
        writePivotTable(pivot, place.cache, {
          cacheId: place.cacheId,
          kept: restore(pivot.xml, place.part),
          idOf: (code) => styles.code(code),
        });
    if (!place || !element) {
      context.onWarning?.({
        message: `The pivot table ${pivot.name} was written as plain cells, for it is not known what it is of`,
        where: sheet.name,
      });
      continue;
    }
    relate(place.part, 'pivotTable', TYPES.pivotTable, element);
    file.relate(place.part, 'pivotCacheDefinition', place.cachePart);
  }
  const links = (sheet.links ?? []).map(({ range, link: { url, anchor, tooltip }, text }) =>
    xml('x:hyperlink', {
      'ref': refs.write(range),
      'r:id': url === undefined ? undefined : file.relate(part, 'hyperlink', url, { external: true }),
      'location': anchor && escapeInline(anchor),
      'tooltip': tooltip && escapeInline(tooltip),
      'display': text && escapeInline(text),
    }),
  );
  const picture = relateMedia(sheet.background, drawing),
    headerId = page?.headerFooter?.pictures && writeHeaders(page.headerFooter.pictures),
    used = grid.used;

  const element = xml(
    root, null,
    (Object.keys(properties.attributes).length > 0 || properties.children.length > 0) && properties,
    xml('x:dimension', { ref: used ? refs.write(rangeName(used)) : 'A1' }),
    writeView(sheet, context.isActive),
    writeColumns(grid, defaults, context.normal, (format) => styles.format(format)),
    xml('x:sheetData'),
    writeProtection(sheet.protection),
    writeProtectedRanges(sheet.protectedRanges),
    writeFilter(filter, differential),
    writeSort(sheet.sort, differential),
    sheet.merges &&
      sheet.merges.length > 0 &&
      xml(
        'x:mergeCells',
        { count: sheet.merges.length },
        sheet.merges.map((range) => xml('x:mergeCell', { ref: refs.write(range) })),
      ),
    conditions.elements,
    writeValidations(sheet.validations, context.onWarning),
    links.length > 0 && xml('x:hyperlinks', null, links),
    writePage(page, root),
    writeIgnoredErrors(sheet.ignoredErrors),
    drawingId !== undefined && xml('x:drawing', { 'r:id': drawingId }),
    headerId !== undefined && xml('x:legacyDrawingHF', { 'r:id': headerId }),
    picture !== undefined && xml('x:picture', { 'r:id': picture }),
    tableIds.length > 0 &&
      xml(
        'x:tableParts',
        { count: tableIds.length },
        tableIds.map((id) => xml('x:tablePart', { 'r:id': id })),
      ),
    extensions,
  );
  // What a kind of sheet cannot have is left out: a chart has no cells
  const allowed = {
    ...element,
    children: element.children.filter((node) => isElement(node) && ORDER[root]!.includes(node.name)),
  };
  const merged = appendObjects(mergeExtra(allowed, kept), listed),
    others = merged.children.filter((node) => !isElement(node) || node.name !== 'x:legacyDrawing');
  const whole = { ...merged, children: vmlId === undefined ? others : [...others, xml('x:legacyDrawing', { 'r:id': vmlId })] };
  return target.sheet(file, part, TYPES[type], sorted(whole), { ...context.cells, grid, macros: type === 'macro', tableAt: tableFinder(tables) });

  function writeDrawings(): string {
    const name = free('drawings/drawing', 'xml'), ids = new ShapeNumbers(allIds(drawings.map((one) => one.drawing)));
    file.set(name, TYPES.drawing, ''); // takes the name: the charts are written first
    const placed = type === 'chartsheet' && page?.chartSize ? drawings.map((item) =>
      (item.drawing.type === 'chart' && 'x' in item.anchor ? { ...item, anchor: printedChart(item.anchor, page) } : item)) : drawings;
    file.set(name, TYPES.drawing, writeXml(writeSheetDrawings(placed, { ...forPart(drawing, name), ids }, context.slicers)));
    return file.relate(part, 'drawing', name);
  }

  function writeHeaders(pictures: Parameters<typeof writeHeaderPictures>[0]): string | undefined {
    const name = free('drawings/vmlDrawing', 'vml'),
      vml = writeHeaderPictures(pictures, OTHER_IDS + number, (media) => relateMedia(media, forPart(drawing, name)));
    if (vml) file.set(name, TYPES.vml, writeVml(vml));
    return vml && file.relate(part, 'vmlDrawing', name);
  }

  // The boxes of notes, together with other things of VML that the file had: they are in one part.
  function writeVmlPart(): string | undefined {
    if (!comments.length && vml === oldVml) return vmlPart === undefined ? undefined : file.relate(part, 'vmlDrawing', vmlPart);
    if (!comments.length && !vml) return void file.delete(vmlPart!);
    file.set(vmlName, TYPES.vml, writeVml(writeBoxes(comments, vml, number)));
    return file.relate(part, 'vmlDrawing', vmlName);
  }

  function vmlOf(name: string | undefined): XmlElement | undefined {
    const data = name === undefined ? undefined : file.data(name);
    return data && parseVml(decodeXml(data));
  }
}

function* allIds(drawings: readonly Drawing[]): Generator<string> {
  for (const drawing of drawings) {
    if (drawing.id) yield drawing.id;
    if ('children' in drawing) yield* allIds(drawing.children);
  }
}

function tableFinder(tables: NonNullable<Sheet['tables']>): (row: number, column: number) => string | undefined {
  const places = tables.flatMap(({ name, range }) => { const place = parseRange(range); return place ? [{ name, place }] : []; });
  return (row, column) =>
    places.find(({ place }) => row >= place.top && row <= place.bottom && column >= place.left && column <= place.right)?.name;
}

