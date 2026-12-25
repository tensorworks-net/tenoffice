// A BIFF stream: records one after another, each with its number, its length and up to 8224 bytes. What is longer goes on
// in CONTINUE records. A workbook is several streams of records (BOF to EOF) in one: first what holds for all of it, then
// each sheet; a chart in a sheet is a stream within that of the sheet.
import { Reader, Writer } from './bytes.ts';

// The numbers of the records that are read or written here, by their names in MS-XLS. Those of Excel 2 to 4 that have
// the same content under another number are in `OLDER`.
export const RECORD = {
  Formula: 0x06, EOF: 0x0a, CalcCount: 0x0c, CalcMode: 0x0d, CalcPrecision: 0x0e, CalcRefMode: 0x0f, CalcDelta: 0x10,
  CalcIter: 0x11,
  Protect: 0x12, Password: 0x13, Header: 0x14, Footer: 0x15, ExternCount: 0x16, ExternSheet: 0x17, Lbl: 0x18, WinProtect: 0x19,
  VerticalPageBreaks: 0x1a, HorizontalPageBreaks: 0x1b, Note: 0x1c, Selection: 0x1d, Date1904: 0x22, ExternName: 0x23,
  ColWidth: 0x24,
  LeftMargin: 0x26, RightMargin: 0x27, TopMargin: 0x28, BottomMargin: 0x29, PrintRowCol: 0x2a, PrintGrid: 0x2b, FilePass: 0x2f,
  Font: 0x31,
  PrintSize: 0x33, Continue: 0x3c, Window1: 0x3d, Backup: 0x40, Pane: 0x41, CodePage: 0x42, IXFE: 0x44, FontColor: 0x45,
  Pls: 0x4d,
  DCon: 0x50, DConRef: 0x51, DConName: 0x52, DefColWidth: 0x55, XCT: 0x59, CRN: 0x5a, FileSharing: 0x5b, WriteAccess: 0x5c,
  Obj: 0x5d,
  Uncalced: 0x5e, CalcSaveRecalc: 0x5f, Template: 0x60, Intl: 0x61, ObjProtect: 0x63, ColInfo: 0x7d, Guts: 0x80, WsBool: 0x81,
  GridSet: 0x82,
  HCenter: 0x83, VCenter: 0x84, BoundSheet: 0x85, WriteProtect: 0x86, Country: 0x8c, HideObj: 0x8d, BundleHeader: 0x8f,
  Sort: 0x90, Palette: 0x92,
  Sync: 0x97, LPr: 0x98, DxGCol: 0x99, FilterMode: 0x9b, FnGroupCount: 0x9c, AutoFilterInfo: 0x9d, AutoFilter: 0x9e, Scl: 0xa0,
  Setup: 0xa1,
  ScenMan: 0xae, Scenario: 0xaf, SxView: 0xb0, Sxvd: 0xb1, SXVI: 0xb2, SxIvd: 0xb4, SXLI: 0xb5, SXPI: 0xb6, MulRk: 0xbd,
  MulBlank: 0xbe, Mms: 0xc1,
  SXDI: 0xc5, SXDB: 0xc6, SXFDB: 0xc7, SXDBB: 0xc8, SXNum: 0xc9, SxBool: 0xca, SxErr: 0xcb, SXInt: 0xcc, SXString: 0xcd,
  SXDtr: 0xce, SxNil: 0xcf, SXRng: 0xd8, SxIsxoper: 0xd9, SXFormula: 0x103,
  SXTbl: 0xd0, ObProj: 0xd3, SXStreamID: 0xd5, RString: 0xd6, DBCell: 0xd7, BookBool: 0xda, ScenarioProtect: 0xdd,
  OleObjectSize: 0xde, XF: 0xe0,
  InterfaceHdr: 0xe1, InterfaceEnd: 0xe2, SXVS: 0xe3, MergeCells: 0xe5, BkHim: 0xe9, MsoDrawingGroup: 0xeb, MsoDrawing: 0xec,
  MsoDrawingSelection: 0xed,
  PhoneticInfo: 0xef, SxRule: 0xf0, SXEx: 0xf1, SxFilt: 0xf2, SxDXF: 0xf4, SxItm: 0xf5, SxName: 0xf6, SxSelect: 0xf7,
  SXPair: 0xf8, SxFmla: 0xf9,
  SxFormat: 0xfb, SST: 0xfc, LabelSst: 0xfd, ExtSST: 0xff, SXVDEx: 0x100, SXDBEx: 0x122, RRTabId: 0x13d, LRng: 0x15f,
  UsesELFs: 0x160, DSF: 0x161,
  UserBView: 0x1a9, UserSViewBegin: 0x1aa, UserSViewEnd: 0x1ab, Qsi: 0x1ad, SupBook: 0x1ae, Prot4Rev: 0x1af, CondFmt: 0x1b0,
  CF: 0x1b1,
  DVal: 0x1b2, DConBin: 0x1b5, TxO: 0x1b6, RefreshAll: 0x1b7, HLink: 0x1b8, SXFDBType: 0x1bb, Prot4RevPass: 0x1bc,
  CodeName: 0x1ba, Dv: 0x1be,
  Excel9File: 0x1c0, RecalcId: 0x1c1, Dimensions: 0x200, Blank: 0x201, Number: 0x203, Label: 0x204, BoolErr: 0x205, String: 0x207,
  Row: 0x208,
  Index: 0x20b, Array: 0x221, DefaultRowHeight: 0x225, Table: 0x236, Window2: 0x23e, RK: 0x27e, Style: 0x293, BigName: 0x418,
  Format: 0x41e,
  ShrFmla: 0x4bc, HLinkTooltip: 0x800, WebPub: 0x801, QsiSXTag: 0x802, DBQueryExt: 0x803, ExtString: 0x804, SXViewEx: 0x80c,
  SXTH: 0x80d,
  SXPIEx: 0x80e, SXVDTEx: 0x80f, SXViewEx9: 0x810, ContinueFrt: 0x812, RealTimeData: 0x813, SheetExt: 0x862, BookExt: 0x863,
  SXAddl: 0x864,
  CrErr: 0x865, HFPicture: 0x866, FeatHdr: 0x867, Feat: 0x868, CellWatch: 0x86c, FeatHdr11: 0x871, Feature11: 0x872,
  DropDownObjIds: 0x874,
  ContinueFrt11: 0x875, DConn: 0x876, List12: 0x877, Feature12: 0x878, CondFmt12: 0x879, CF12: 0x87a, CFEx: 0x87b, XFCRC: 0x87c,
  XFExt: 0x87d,
  AutoFilter12: 0x87e, ContinueFrt12: 0x87f, PLV: 0x88b, Compat12: 0x88c, DXF: 0x88d, TableStyles: 0x88e, TableStyle: 0x88f,
  TableStyleElement: 0x890, StyleExt: 0x892, NamePublish: 0x893, NameCmt: 0x894, SortData: 0x895, Theme: 0x896,
  NameFnGrp12: 0x899,
  MTRSettings: 0x89a, CompressPictures: 0x89b, HeaderFooter: 0x89c, ForceFullCalculation: 0x8a3, BOF: 0x809,
} as const;

// What a stream of records holds, as its BOF says.
export const GLOBALS = 0x05, MODULE = 0x06, WORKSHEET = 0x10, CHART = 0x20, MACRO_SHEET = 0x40, WORKSPACE = 0x100;

// The number a record of an older version has in later ones. Records of the same number that differ are read by version.
const OLDER: Readonly<Record<number, number>> = {
  0x00: 0x200, 0x01: 0x201, 0x03: 0x203, 0x04: 0x204, 0x05: 0x205, 0x07: 0x207, 0x08: 0x208, 0x0b: 0x20b, 0x1e: 0x41e,
  0x21: 0x221, 0x25: 0x225,
  0x3e: 0x23e, 0x206: 0x06, 0x406: 0x06, 0x218: 0x18, 0x223: 0x23, 0x231: 0x31, 0x43: 0xe0, 0x243: 0xe0, 0x443: 0xe0, 0xbc: 0x4bc,
};
const BOFS: ReadonlySet<number> = new Set([0x09, 0x209, 0x409, 0x809]);
export const isBof = (type: number): boolean => BOFS.has(type);

// Goes from record to record. `type`, `at` and `end` are those of the one it is on.
export class Records {
  readonly data: Uint8Array;
  readonly view: DataView;
  type = 0;
  number = 0;                              // as the file has it
  at = 0;
  end = 0;
  next = 0;                                // where the next record begins

  constructor(data: Uint8Array, start = 0) {
    this.data = data;
    this.view = new DataView(data.buffer, data.byteOffset, data.byteLength);
    this.next = start;
  }

  // False at the end of the data. A record that goes beyond it is taken as far as it is there.
  move(): boolean {
    if (this.next + 4 > this.data.length) return false;
    this.number = this.view.getUint16(this.next, true);
    this.type = OLDER[this.number] ?? this.number;
    this.at = this.next + 4;
    this.next = this.end = Math.min(this.at + this.view.getUint16(this.next + 2, true), this.data.length);
    return true;
  }

  // The number of the record that comes next.
  get following(): number {
    if (this.next + 4 > this.data.length) return -1;
    const number = this.view.getUint16(this.next, true);
    return OLDER[number] ?? number;
  }

  // The content of the record, together with those that continue it, which are passed over. Those of later versions
  // (ContinueFrt and the like) begin with a header that is not part of the content.
  reader(continued: number = RECORD.Continue, header = 0): Reader {
    if (this.following !== continued) return new Reader(this.data, this.at, this.end);
    const parts = [this.data.subarray(this.at, this.end)], breaks: number[] = [];
    let length = this.end - this.at;
    const { type, number } = this;
    while (this.following === continued && this.move()) {
      breaks.push(length);
      parts.push(this.data.subarray(Math.min(this.at + header, this.end), this.end));
      length += parts.at(-1)!.length;
    }
    this.type = type;
    this.number = number;
    const all = new Uint8Array(length);
    let at = 0;
    for (const part of parts) {
      all.set(part, at);
      at += part.length;
    }
    return new Reader(all, 0, length, breaks);
  }

  // To the end of the stream of records that this is in or at the beginning of.
  leave(): void {
    for (let depth = isBof(this.number) ? 0 : 1; ; ) {
      if (isBof(this.number)) depth++;
      if (this.type === RECORD.EOF && --depth <= 0) return;
      if (!this.move()) return;
    }
  }
}

// ---- writing ----

export const MOST = 8224;                  // bytes in a record

export class RecordWriter {
  readonly out = new Writer(1 << 16);

  // `write` puts the content behind the header, which gets its length afterwards. What is too long is cut up.
  record(type: number, write?: (out: Writer) => void): void {
    const { out } = this, start = out.length;
    out.u16(type).u16(0);
    write?.(out);
    const length = out.length - start - 4;
    if (length <= MOST) return out.setU16(start + 2, length);
    const content = out.done.slice(start + 4);
    out.length = start;
    this.pieces(type, content);
  }

  // Content that may be cut anywhere, or only at some places.
  pieces(type: number, content: Uint8Array, cuts?: readonly number[]): void {
    const { out } = this;
    let at = 0, next = 0;
    do {
      let end = Math.min(at + MOST, content.length);
      if (cuts && end < content.length) {
        while (next + 1 < cuts.length && cuts[next + 1]! <= end) next++;
        if (cuts[next]! > at && cuts[next]! <= end) end = cuts[next]!;
      }
      out.u16(at ? RECORD.Continue : type).u16(end - at).bytes(content.subarray(at, end));
      at = end;
    } while (at < content.length);
  }

  // A record of one number, as many are.
  value(type: number, value: number): void {
    this.out.u16(type).u16(2).u16(value);
  }
}

const BUILD = 0x0dbb, YEAR = 0x07cc;       // as Excel 2003 says
export const writeBof = (records: RecordWriter, kind: number): void =>
  records.record(RECORD.BOF, (out) => out.u16(0x0600).u16(kind).u16(BUILD).u16(YEAR).u32(0x100c1).u32(0x0406));
