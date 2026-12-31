// A workbook as an Excel 97 file: a compound file with the stream of records. The sheets are written first, because what
// stands in front of them (texts, formats, names) is known only then.
import type { WriteOptions } from '../../../core/document/document.ts';
import { writeOleProperties } from '../../../core/document/ole-properties.ts';
import { writeCustomXml } from '../../../core/document/write-custom-xml.ts';
import { writeHiddenProperties } from '../../../core/ole/encrypted-summary.ts';
import { writeCfb, type CfbSource } from '../../../core/package/cfb.ts';
import { newRc4, sealWorkbook } from '../../../core/package/crypto/binary.ts';
import { ArtNumbers, ArtPictureStore, writeGroupContainer } from '../../../core/ole/art/index.ts';
import { xlsRecalcIds } from '../../excel-version.ts';
import { GridBuilder } from '../../grid.ts';
import type { SheetTable, Workbook } from '../../model.ts';
import { writeEmbedded } from '../embedded.ts';
import { HeaderPictureWriter } from '../header-pictures.ts';
import { codeNameOf, hasNewerSignature, macrosOf, macroSignatureOf } from '../macros.ts';
import { HIDDEN_PROPERTIES } from '../names.ts';
import { GLOBALS, RECORD, RecordWriter, writeBof } from '../../../core/ole/biff/records.ts';
import { writeLong, writeShort } from '../../../core/ole/biff/text.ts';
import { Kept } from './kept.ts';
import { LinkTable } from './links.ts';
import { sheetOfKind } from './kinds.ts';
import { countLosses, Losses } from './losses.ts';
import { Palette } from './palette.ts';
import { STORAGE } from '../pivots/shapes.ts';
import { PivotWriter, type PivotStreams } from './pivots.ts';
import { writeChartStream } from './charts.ts';
import { writeSheet, type SheetTarget } from './sheet.ts';
import { StringTable } from './strings.ts';
import { future, StyleTable } from './styles.ts';
import { writeThemeRecord } from './theme.ts';
import { inDigits } from '../../widths.ts';

const EXCEL = '00020820-0000-0000-C000-000000000046';
const UNICODE = 1200, NAME_ROOM = 112, FUNCTION_GROUPS = 14;
const ART_DEFAULTS = { fillColor: 0x08000041, lineColor: 0x08000040 };
const STATES = ['visible', 'hidden', 'veryHidden'];

// Excel opens no workbook without a sheet, or with one shown that is not there.
function whole(workbook: Workbook, losses: Losses): Workbook {
  const { activeSheet = 0 } = workbook, sheets = workbook.sheets.map((sheet) => {
    losses.where = sheet.name;
    return sheetOfKind(sheet, losses);
  });
  return {
    ...workbook, sheets: sheets.length ? sheets : [{ id: 'sheet1', name: 'Sheet1', grid: new GridBuilder().build() }],
    activeSheet: sheets[activeSheet] ? activeSheet : 0,
  };
}

export function writeWorkbook(given: Workbook, { password, onWarning }: WriteOptions = {}): Uint8Array<ArrayBuffer> {
  const losses = new Losses(), workbook = whole(inDigits(given), losses), lock = password ? newRc4(password) : undefined;
  const embedded: [name: string, content: CfbSource][] = [];
  const { stream, storages, pivotStreams } = writeStream(workbook, losses, lock?.header, xlsRecalcIds.get(given), (data, program) => {
    embedded.push([`MBD${(embedded.length + 1).toString(16).toUpperCase().padStart(8, '0')}`, writeEmbedded(data, program)]);
    return embedded.length;
  });
  const { kept, properties } = workbook, macros = macrosOf(kept), signature = macros && macroSignatureOf(kept);
  // Native XLS storages are already included, with their original stream names.
  const customXml = kept?.format === 'xls' ? [] : writeCustomXml(kept);
  if (lock && (customXml.length || Object.keys(kept?.parts ?? {}).some((name) => name.startsWith('MsoDataStore/')))) losses.add('customXml');
  if (lock && macros) losses.add('macros');
  if (macros && hasNewerSignature(kept)) losses.add('signatures');
  if (onWarning) losses.tell(onWarning);
  const summaries = lock ? writeHiddenProperties(properties, HIDDEN_PROPERTIES, lock.cipher, signature) : writeOleProperties(properties, signature);
  const seal = (data: Uint8Array): Uint8Array => (lock ? sealWorkbook(data, lock.cipher) : data);
  const pivots = pivotStreams.map(([name, data]) => [name, seal(data)] as const);
  return writeCfb({
    clsid: EXCEL,
    entries: [
      ['Workbook', seal(stream)], ...embedded, ...storages, ...customXml, ...summaries,
      ...(pivots.length ? [[STORAGE[8], { entries: pivots }] as const] : []),
    ],
  });
}

// `encryption` says how the stream is going to be encrypted.
function writeStream(
  workbook: Workbook, losses: Losses, encryption: Uint8Array | undefined, recalcId: number | undefined, embed: SheetTarget['embed'],
): { readonly stream: Uint8Array; readonly storages: CfbSource['entries']; readonly pivotStreams: PivotStreams } {
  const { sheets, activeSheet = 0, calculation, protection } = workbook;
  const palette = new Palette(workbook), styles = new StyleTable(workbook, palette, losses), strings = new StringTable();
  const links = new LinkTable(workbook, sheets, losses);
  const tables = new Map<SheetTable, number>();
  for (const table of sheets.flatMap(({ tables = [] }) => tables)) tables.set(table, tables.size + 1);
  const body = new RecordWriter(), places: SheetTarget['places'] = [], starts: number[] = [];
  const lost = (): void => losses.add('pictures');
  const pictures = new ArtPictureStore(workbook.media, lost), numbers = new ArtNumbers();
  const kept = new Kept(workbook), pivots = new PivotWriter(workbook, { kept, styles, links, losses });
  const headerPictures = new HeaderPictureWriter(workbook.media, lost);
  const target: SheetTarget = {
    records: body, styles, strings, links, losses, palette, workbook, places, tableNumber: (table) => tables.get(table) ?? 0,
    art: { pictures, numbers }, kept, pivots, headerPictures, embed,
    chart: (chart, frame, sheet) => writeChartStream(target, chart, frame, sheet),
  };
  sheets.forEach((sheet, i) => {
    starts.push(body.out.length);
    losses.where = sheet.name;
    countLosses(losses, sheet);
    writeSheet(target, sheet, i);
  });
  losses.where = undefined;

  // The names may still ask for fonts, colors and other sheets, so their records are made before the lists of those
  const caches = pivots.writeCaches(), names = new RecordWriter();
  links.write(names);

  const records = new RecordWriter(), { out } = records;
  writeBof(records, GLOBALS);
  if (encryption) records.record(RECORD.FilePass, (out) => out.u16(1).bytes(encryption));
  records.value(RECORD.InterfaceHdr, UNICODE);
  records.value(RECORD.Mms, 0);
  records.record(RECORD.InterfaceEnd);
  records.record(RECORD.WriteAccess, (out) => out.u16(0).u8(0).latin(' '.repeat(NAME_ROOM - 3)));
  kept.write(records, 'sharing');
  records.value(RECORD.CodePage, UNICODE);
  records.value(RECORD.DSF, 0);
  records.record(RECORD.Excel9File);
  records.record(RECORD.RRTabId, (out) => { for (let i = 1; i <= sheets.length; i++) out.u16(i); });
  const { hasMacros } = kept, codeName = codeNameOf(workbook.extra) ?? (hasMacros ? 'ThisWorkbook' : undefined);
  if (hasMacros && !kept.write(records, 'macros')) records.record(RECORD.ObProj);
  if (codeName) records.record(RECORD.CodeName, (out) => writeLong(out, codeName));
  records.value(RECORD.FnGroupCount, FUNCTION_GROUPS);
  records.value(RECORD.WinProtect, protection?.windows ? 1 : 0);
  records.value(RECORD.Protect, protection?.structure ? 1 : 0);
  records.value(RECORD.Password, 0);
  records.value(RECORD.Prot4Rev, 0);
  records.value(RECORD.Prot4RevPass, 0);
  records.record(RECORD.Window1,
    (out) => out.u16(0).u16(0).u16(0x5dc0).u16(0x32a0).u16(0x38).u16(activeSheet).u16(0).u16(Math.max(1,
      sheets.filter(({ view }) => view?.selected).length)).u16(600));
  records.value(RECORD.Backup, 0);
  records.value(RECORD.HideObj, 0);
  records.value(RECORD.Date1904, calculation.date1904 ? 1 : 0);
  records.value(RECORD.CalcPrecision, calculation.precisionAsDisplayed ? 0 : 1);
  records.value(RECORD.RefreshAll, 0);
  records.value(RECORD.BookBool, 0);
  styles.write(records);
  palette.write(records);
  out.bytes(caches.records);
  kept.write(records, 'bookViews');
  records.value(RECORD.UsesELFs, 0);
  const sheetNames = sheets.map(({ name }) => name);
  const sheetPlaces = sheets.map(({ state = 'visible', type = 'worksheet' }, i) => {
    const at = out.length + 4;
    records.record(RECORD.BoundSheet,
      (out) => writeShort(out.u32(0).u8(STATES.indexOf(state)).u8(type === 'chartsheet' ? 2 : type === 'macro' ? 1 : 0),
        sheetNames[i]!));
    return at;
  });
  if (calculation.fullOnLoad) future(records, RECORD.ForceFullCalculation, (out) => out.u32(1));
  records.record(RECORD.Country, (out) => out.u16(1).u16(1));
  out.bytes(names.out.done);
  kept.write(records, 'links');
  headerPictures.writeBook(records);
  if (sheets.some(({ drawings, comments, filter }) => drawings?.length || comments?.length || filter)) {
    records.pieces(RECORD.MsoDrawingGroup, writeGroupContainer({ numbers, pictures }, { defaults: ART_DEFAULTS }).container);
  }
  if (recalcId) records.record(RECORD.RecalcId, (out) => out.u16(RECORD.RecalcId).u16(0).u32(recalcId));
  strings.write(records);
  kept.write(records, 'connections');
  writeThemeRecord(records, workbook);
  records.record(RECORD.EOF);

  // Now it is known where the sheets begin
  const base = out.length, all = body.out;
  sheetPlaces.forEach((at, i) => out.setU32(at, base + starts[i]!));
  for (const [at, position] of places) all.setU32(at, position + base);
  return { stream: out.bytes(all.done).done, storages: kept.storages, pivotStreams: caches.streams };
}
