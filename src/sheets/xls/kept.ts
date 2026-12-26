// What xls files have that the model has no place for: pivot tables, scenarios, custom views, queries, macros. It is kept
// as it is, and put back when the same workbook is written as xls again: records in groups that stay together, by the
// sheet they were in, and streams of the compound file.
import type { KeptPart } from '../../core/document/document.ts';
import { concat } from '../../core/ole/records.ts';
import { RECORD, Records, RecordWriter } from '../../core/ole/biff/records.ts';
import { UNICODE, writeLong } from '../../core/ole/biff/text.ts';
import { isElement, serialize } from '../../core/package/xml.ts';
import type { CellFont } from '../model.ts';
import { builtinId } from '../number/builtin.ts';
import { parseExtra } from '../xlsx/extra.ts';
import { readFont, writeFont } from '../xlsx/font.ts';

export const FORMAT = 'xls';

// Where records are in the file decides where they go again; each group has one place there.
export type SheetGroup = 'scenarios' | 'pivots' | 'consolidation' | 'views' | 'queries' | 'phonetics' | 'web';
export type BookGroup = 'sharing' | 'macros' | 'caches' | 'bookViews' | 'links' | 'connections';
export type Group = SheetGroup | BookGroup;

const { DCon, DConRef, DConName, DConBin, SXAddl, QsiSXTag, DBQueryExt, ExtString, SXString } = RECORD;
const DbQuery = 0xdc, SxTbpg = 0xd2, SXTBRGIITM = 0xd1, OleDbConn = 0x80a, TxtQry = 0x805, Qsir = 0x806, Qsif = 0x807;
const ObNoMacros = 0x1bd;

const groupsOf = <G extends Group>(groups: Readonly<Record<G, readonly number[]>>): ReadonlyMap<number, G> =>
  new Map((Object.entries(groups) as [G, readonly number[]][]).flatMap(([group, numbers]) =>
    numbers.map((number) => [number, group] as const)));

export const IN_SHEET = groupsOf<SheetGroup>({
  scenarios: [RECORD.ScenMan, RECORD.Scenario],
  pivots: [
    RECORD.SxView, RECORD.Sxvd, RECORD.SXVI, RECORD.SXVDEx, RECORD.SxIvd, RECORD.SXPI, RECORD.SXDI, RECORD.SXLI, RECORD.SXEx,
    RECORD.SxSelect, RECORD.SxRule, RECORD.SxFilt,
    RECORD.SxItm, RECORD.SxFormat, RECORD.SxDXF, RECORD.SXViewEx, RECORD.SXTH, RECORD.SXPIEx, RECORD.SXVDTEx, RECORD.SXViewEx9,
  ],
  consolidation: [DCon, DConRef, DConName, DConBin],
  views: [RECORD.UserSViewBegin],
  queries: [RECORD.Qsi],
  phonetics: [RECORD.PhoneticInfo],
  web: [RECORD.WebPub, RECORD.CellWatch],
});
export const IN_BOOK = groupsOf<BookGroup>({
  sharing: [RECORD.FileSharing],
  macros: [RECORD.ObProj, ObNoMacros, RECORD.CodeName],
  caches: [RECORD.SXStreamID, RECORD.SXVS, RECORD.SXTbl, DConRef, DConName, DConBin],
  bookViews: [RECORD.UserBView],
  links: [RECORD.RealTimeData],
  connections: [RECORD.DConn],
});
// These are of the group that was there before them.
export const MORE: ReadonlySet<number> = new Set([
  RECORD.Continue, RECORD.ContinueFrt, RECORD.ContinueFrt12, SXAddl, QsiSXTag, DBQueryExt, ExtString, SXString, DbQuery, SxTbpg,
  SXTBRGIITM, OleDbConn, TxtQry, Qsir, Qsif,
]);

export const partName = (group: Group, sheet?: string): string =>
  `${sheet === undefined ? 'workbook' : `sheet ${sheet}`}/${group}`;
export const keptRecords = (data: Uint8Array): KeptPart => ({ type: 'application/vnd.ms-excel', data });

// Of the storages beside the workbook.
export const STORAGES: Readonly<Record<string, string>> = {
  _VBA_PROJECT_CUR: 'application/vnd.ms-office.vbaProject', _SX_DB_CUR: 'application/octet-stream',
  Ctls: 'application/octet-stream', MsoDataStore: 'application/octet-stream',
};

// ---- number formats in pivot tables ----

// They say a format by its number in the file, and the next file has other numbers. So the formats that they use are kept
// in front of them, as records too.
const FORMAT_AT: Readonly<Record<number, number>> = { [RECORD.SXDI]: 10, [RECORD.SXVDEx]: 8 };
const FIRST_OWN = 164;                     // those before mean the same in every file

function* formatPlaces(records: Records): Generator<number> {
  while (records.move()) {
    const at = FORMAT_AT[records.type];
    if (at !== undefined && records.at + at + 2 <= records.end) yield records.at + at;
  }
}

export function withFormats(data: Uint8Array, code: (id: number) => string | undefined): Uint8Array {
  const records = new Records(data), used = new Set([...formatPlaces(records)].map((at) => records.view.getUint16(at, true)));
  const out = new RecordWriter();
  for (const id of used) {
    const text = code(id);
    if (text !== undefined && builtinId(text) !== id) out.record(RECORD.Format, (out) => writeLong(out.u16(id), text));
  }
  return out.out.length ? concat([out.out.done, data]) : data;
}

// These formats by their numbers, and the records behind them.
export function splitFormats(kept: Uint8Array): { readonly codes: ReadonlyMap<number, string>; readonly data: Uint8Array } {
  const codes = new Map<number, string>(), start = new Records(kept);
  while (start.following === RECORD.Format && start.move()) {
    const reader = start.reader();
    codes.set(reader.u16(), UNICODE.long(reader));
  }
  return { codes, data: kept.subarray(start.next) };
}

export function renumberFormats(data: Uint8Array, codes: ReadonlyMap<number, string>, idOf: (code: string) => number): Uint8Array {
  const out = data.slice(), records = new Records(out);
  for (const at of formatPlaces(records)) {
    const id = records.view.getUint16(at, true), code = codes.get(id);
    records.view.setUint16(at, code !== undefined ? idOf(code) : id < FIRST_OWN ? id : 0, true);
  }
  return out;
}

// ---- the font of what is above characters ----

// PhoneticInfo says it by its number too, first of all. So the font is kept in front of it, as text.
const hasFont = (records: Records): boolean =>
  records.move() && records.type === RECORD.PhoneticInfo && records.at + 2 <= records.end;

export function withFont(data: Uint8Array, fontOf: (id: number) => CellFont | undefined): Uint8Array {
  const records = new Records(data), font = hasFont(records) ? fontOf(records.view.getUint16(records.at, true)) : undefined;
  if (!font) return data;
  const out = new RecordWriter();
  out.record(RECORD.Font, (to) => writeLong(to, serialize(writeFont(font))));
  return concat([out.out.done, data]);
}

export function renumberFont(kept: Uint8Array, idOf: (font: CellFont) => number): Uint8Array {
  const start = new Records(kept);
  const isKnown = start.following === RECORD.Font && start.move();
  const id = isKnown ? idOf(readFont(parseExtra(UNICODE.long(start.reader()))?.children.find(isElement))) : 0;
  const data = kept.slice(start.next), records = new Records(data);
  if (hasFont(records)) records.view.setUint16(records.at, id, true);
  return data;
}
