// An xlsb's parts are records, each with its number and its length in front, both in as few bytes as they need.
import { Reader, Writer } from '../../core/ole/biff/bytes.ts';

export class Records {
  readonly data: Uint8Array;
  readonly view: DataView;
  type = -1;
  at = 0;                                  // where the record's content begins
  end = 0;

  constructor(data: Uint8Array) {
    this.data = data;
    this.view = new DataView(data.buffer, data.byteOffset, data.byteLength);
  }

  // Goes on to the next record. One that is cut off is not there.
  move(): boolean {
    const { data } = this, { length } = data;
    let at = this.end;
    if (at + 2 > length) return false;
    let type = data[at++]!;
    if (type & 0x80) type = (type & 0x7f) | ((data[at++]! & 0x7f) << 7);
    let size = 0, shift = 0, byte = 0x80;
    for (; byte & 0x80 && shift < 28 && at < length; shift += 7) {
      byte = data[at++]!;
      size |= (byte & 0x7f) << shift;
    }
    if (at + size > length) return false;
    this.type = type;
    this.at = at;
    this.end = at + size;
    return true;
  }

  // The number of the next record, or -1.
  get following(): number {
    const { data, end } = this, first = data[end];
    if (first === undefined || end + 2 > data.length) return -1;
    return first & 0x80 ? (first & 0x7f) | ((data[end + 1]! & 0x7f) << 7) : first;
  }

  reader(): Reader { return new Reader(this.data, this.at, this.end); }
}

export class RecordWriter {
  readonly out: Writer;
  readonly #content = new Writer();

  constructor(room = 1024) {
    this.out = new Writer(room);
  }

  record(type: number, write?: (out: Writer) => unknown): void {
    const { out } = this, content = this.#content;
    content.length = 0;
    write?.(content);
    if (type < 0x80) out.u8(type);
    else out.u8((type & 0x7f) | 0x80).u8(type >> 7);
    let size = content.length;
    for (; size >= 0x80; size >>>= 7) out.u8((size & 0x7f) | 0x80);
    out.u8(size).bytes(content.done);
  }
}

// Those that are not just another form of an element, by their numbers.
export const RECORD = {
  RowHdr: 0, CellBlank: 1, CellRk: 2, CellError: 3, CellBool: 4, CellReal: 5, CellSt: 6, CellIsst: 7, FmlaString: 8, FmlaNum: 9,
  FmlaBool: 10, FmlaError: 11, SSTItem: 19,
  FRTBegin: 35, FRTEnd: 36, ACBegin: 37, ACEnd: 38, Name: 39, CellMeta: 49, ValueMeta: 50, ColInfo: 60, CellRString: 62,
  BeginSheet: 129, EndSheet: 130, BeginSheetData: 145, EndSheetData: 146, BundleSh: 156, BeginSst: 159, EndSst: 160,
  BeginList: 343, BeginListCol: 347,
  BeginPivotCacheRecords: 193, EndPivotCacheRecords: 194, PCRRecord: 33, PCRRecordDt: 34,
  BeginExternals: 353, EndExternals: 354, SupBookSrc: 355, SupSelf: 357, SupSame: 358, PlaceholderName: 361, ExternSheet: 362,
  SupAddin: 667,
  SupTabs: 359, BeginSupBook: 360, ExternTableStart: 363, ExternTableEnd: 364, ExternRowHdr: 366, ExternCellBlank: 367,
  ExternCellString: 371,
  SupNameStart: 577, SupNameValueStart: 578, SupNameValueEnd: 579, SupNameNum: 580, SupNameErr: 581, SupNameSt: 582,
  SupNameNil: 583, SupNameBool: 584, SupNameFmla: 585,
  SupNameBits: 586, SupNameEnd: 587, EndSupBook: 588,
  ArrFmla: 426, ShrFmla: 427, Table: 428, DValList: 681,
} as const;
