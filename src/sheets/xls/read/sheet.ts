// One sheet: the records of its cells, and those of everything else, each to the part of the reader that knows them.
import { setEntry } from '../../../core/entries.ts';
import { GridBuilder } from '../../grid.ts';
import type { KeptPart } from '../../../core/document/document.ts';
import type { Allowance } from '../../../core/limits.ts';
import type { AutoFilter, CellFormat, CellValue, PivotCache, Sheet } from '../../model.ts';
import { soundMerges } from '../../edit/ranges.ts';
import { parseRange, rangeName } from '../../refs.ts';
import type { Reader } from '../../../core/ole/biff/bytes.ts';
import { readBackground } from '../bitmap.ts';
import type { HeaderPictureReader } from '../header-pictures.ts';
import { readHyperlink } from '../../../core/ole/hyperlink.ts';
import { partName, withFont, withFormats } from '../kept.ts';
import { CHART, isBof, MACRO_SHEET, RECORD, type Records } from '../../../core/ole/biff/records.ts';
import { CellReader } from './cells.ts';
import { conditionHandlers } from './conditions.ts';
import { attempt, handle, type Context, type Handlers } from './context.ts';
import { filterHandlers } from './filters.ts';
import { sheetAxes } from './axes.ts';
import type { SizedChart } from '../../../core/ole/chart/read.ts';
import { CHART_PAD } from '../../chart-print.ts';
import { readChart, type ChartNeeds } from './charts.ts';
import type { DrawingNeeds } from './drawings.ts';
import { RecordKeeper } from './kept.ts';
import type { LinkReader } from './links.ts';
import type { ReadFormula } from './objects.ts';
import { drawingReader } from './old-objects.ts';
import { pageHandlers } from './page.ts';
import { readPivotTables } from '../pivots/index.ts';
import type { StyleReader } from './styles.ts';
import { toEdges, viewHandlers, type SheetDraft } from './view.ts';

// What sheets need of the workbook.
export interface Shared {
  readonly room: Allowance;                                    // for the cells of all sheets
  readonly context: Context;
  readonly links: LinkReader;
  readonly styles: StyleReader;
  readonly formats: readonly (CellFormat | undefined)[];
  readonly strings: readonly CellValue[];
  readonly phonetics: ReadonlyMap<number, string>;
  readonly differentials: readonly CellFormat[];
  readonly filterRange: (sheet: number) => string | undefined;
  readonly drawings: DrawingNeeds;
  readonly headerPictures: HeaderPictureReader;
  readonly also: Handlers;                                     // records of the workbook that are in the sheets
  readonly kept: Record<string, KeptPart>;                     // goes in here
  readonly pivotCaches: Readonly<Record<string, PivotCache>>;
  readonly differential: (format: CellFormat) => number;       // its place among those of the workbook
}

type Mutable<T> = { -readonly [K in keyof T]: T[K] };

// `records` is on the BOF of the sheet, and at the end on its EOF.
export function readSheet(
  records: Records, kind: number, index: number, { id, name, state }: Pick<Sheet, 'id' | 'name' | 'state'>, shared: Shared,
): Sheet {
  const { context, formats, strings, styles, phonetics, differentials } = shared;
  const sheet: SheetDraft = { view: {}, page: {} }, grid = new GridBuilder(shared.room), linkReader = shared.links.ofSheet(index);
  const links = linkReader.links(index);
  if (kind === CHART) sheet.type = 'chartsheet';
  if (kind === MACRO_SHEET) sheet.type = 'macro';
  const cells = new CellReader(context, {
    grid, links, styles, strings, formats, phonetics, where: name, hidesRows: () => sheet.defaults?.zeroHeight === true,
  });
  const parts = [
    viewHandlers(sheet, context), pageHandlers(sheet, context), conditionHandlers(sheet, context, links, linkReader, name),
    filterHandlers(sheet, context, links, linkReader, differentials, () => shared.filterRange(index)),
    contentHandlers(sheet),
  ];
  const headers: Uint8Array[] = [], pictureHandlers: Handlers = {
    [RECORD.HFPicture]: (reader) => { headers.push(reader.bytes(reader.left)); },
    [RECORD.BkHim]: (reader) => {
      const medium = readBackground(reader);
      if (medium) sheet.background = shared.drawings.pictures.put(medium);
    },
  };
  const own = context.biff < 8 ? linkReader.handlers : {}, others = [...parts, own, pictureHandlers, shared.also];
  const other = (records: Records): void => { for (const handlers of others) handle(records, handlers, context, name); };
  const formula: ReadFormula = (reader, size) => linkReader.formula(reader, size, links);
  const chartNeeds: ChartNeeds = { ...shared.drawings, formula };
  const drawings = drawingReader(context, shared.drawings, formula, (records) => readChart(records, context, chartNeeds)?.chart);
  const keeper = new RecordKeeper('sheet');
  let chart: SizedChart | undefined;
  if (kind === CHART) chart = readChart(records, context, chartNeeds, other);
  else while (records.move()) {
    if (records.type === RECORD.EOF) break;
    if (cells.read(records) || drawings.read(records, name) || (context.biff >= 5 && keeper.take(records))) continue;
    if (isBof(records.number)) records.leave();
    else other(records);
  }
  cells.end();
  const built = grid.build();
  if (built.columnInfos.some(({ info }) => info.format)) sheet.defaults = { ...sheet.defaults, heightFromColumns: true };
  for (const part of parts) part.end(built);
  const code = (number: number): string | undefined => styles.code(number);
  const { pivotCaches, differential } = shared;
  const pivots = readPivotTables(keeper.get('pivots'), { context, code, caches: pivotCaches, differential });
  if (context.biff === 8) {
    for (const [part, { type, data }] of keeper.parts(id)) {
      const isOfSounds = part === partName('phonetics', id);
      setEntry(shared.kept, part, { type, data: isOfSounds ? withFont(data, (at) => styles.font(at)) : withFormats(data, code) });
    }
  }
  const found = drawings.finish(sheetAxes(built, sheet.defaults, styles.font(0)));
  if (sheet.filter) sheet.filter = withHiddenButtons(sheet.filter, found.hiddenButtons);
  const { view, page, isDialog, ...rest } = sheet;
  if (chart) {
    const pad = page.chartSize ? CHART_PAD : 0;
    const anchor = { x: chart.x ?? 0, y: chart.y ?? 0, width: Math.max(0, chart.width - pad), height: Math.max(0, chart.height - pad) };
    found.drawings.push({
      anchor,
      drawing: {
        type: 'chart', id: '1', name: 'Chart 1', frame: anchor,
        chart: chart.chart,
      },
    });
  }
  const { headerPictures, drawings: { pictures } } = shared;
  const inHeader = headers.length
    ? attempt(context, 'The pictures of the header are damaged', name,
      () => headerPictures.read(headers, (medium) => pictures.put(medium))) : undefined;
  if (inHeader && Object.keys(inHeader).length) page.headerFooter = { ...page.headerFooter, pictures: inHeader };
  return {
    id, name, ...(state && { state }), ...rest, ...(isDialog && { type: 'dialog' }), grid: built,
    ...(found.drawings.length && { drawings: found.drawings }), ...(found.comments.length && { comments: found.comments }),
    ...(pivots.length && { pivots }),
    ...(Object.keys(view).length && { view }), ...(Object.keys(page).length && { page }),
  };
}

function contentHandlers(sheet: SheetDraft): Handlers & { readonly end: () => void } {
  const merges: string[] = [], links: Mutable<NonNullable<Sheet['links']>[number]>[] = [];
  return {
    [RECORD.MergeCells]: (reader) => {
      for (let count = reader.u16(); count > 0 && reader.left >= 8; count--) merges.push(readRange(reader));
    },
    [RECORD.HLink]: (reader) => {
      const range = readRange(reader), { link, name } = readHyperlink(reader);
      links.push({ range, link, ...(name && { text: name }) });
    },
    [RECORD.HLinkTooltip]: (reader) => {
      const range = readRange(reader.skip(2)), text = reader.text().replace(/\0.*$/s, '');
      const link = links.findLast((one) => one.range === range);
      if (link && text) link.link = { ...link.link, tooltip: text };
    },
    end: () => {
      if (merges.length) sheet.merges = soundMerges(merges);
      if (links.length) sheet.links = links;
    },
  };
}

function readRange(reader: Reader): string {
  const top = reader.u16(), bottom = reader.u16(), left = reader.u16() & 0xff, right = reader.u16() & 0xff;
  return rangeName(toEdges({ top, bottom, left, right }));
}

// Excel says only of the button itself, a drawing, that it is hidden.
function withHiddenButtons(filter: AutoFilter, buttons: readonly number[]): AutoFilter {
  const range = parseRange(filter.range), hidden = buttons.filter((column) => range && column >= range.left && column <= range.right);
  const columns = hidden.map((column) => column - range!.left).map((at) => [at, { type: 'none', ...filter.columns?.[at], hiddenButton: true }] as const);
  return columns.length ? { ...filter, columns: { ...filter.columns, ...Object.fromEntries(columns) } } : filter;
}
