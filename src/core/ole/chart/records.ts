// The records of charts, which form a tree: what is between a Begin and its End belongs to the record before.
import { Reader } from '../biff/bytes.ts';
import { RECORD, type Records } from '../biff/records.ts';

export const C = {
  Units: 0x1001, Chart: 0x1002, Series: 0x1003, DataFormat: 0x1006, LineFormat: 0x1007, MarkerFormat: 0x1009, AreaFormat: 0x100a,
  PieFormat: 0x100b, AttachedLabel: 0x100c, SeriesText: 0x100d,
  ChartFormat: 0x1014, Legend: 0x1015, SeriesList: 0x1016, Bar: 0x1017, Line: 0x1018, Pie: 0x1019, Area: 0x101a, Scatter: 0x101b,
  CrtLine: 0x101c, Axis: 0x101d, Tick: 0x101e, ValueRange: 0x101f,
  CatSerRange: 0x1020, AxisLine: 0x1021, CrtLink: 0x1022, DefaultText: 0x1024, Text: 0x1025, FontX: 0x1026, ObjectLink: 0x1027,
  Frame: 0x1032, Begin: 0x1033, End: 0x1034, PlotArea: 0x1035,
  Chart3d: 0x103a, PicF: 0x103c, DropBar: 0x103d, Radar: 0x103e, Surf: 0x103f, RadarArea: 0x1040, AxisParent: 0x1041,
  LegendException: 0x1043, ShtProps: 0x1044, SerToCrt: 0x1045, AxesUsed: 0x1046,
  SBaseRef: 0x1048, SerParent: 0x104a, SerAuxTrend: 0x104b, IFmtRecord: 0x104e, Pos: 0x104f, AlRuns: 0x1050, BRAI: 0x1051,
  SerAuxErrBar: 0x105b, ClrtClient: 0x105c, SerFmt: 0x105d,
  Chart3DBarShape: 0x105f, Fbi: 0x1060, BopPop: 0x1061, AxcExt: 0x1062, Dat: 0x1063, PlotGrowth: 0x1064, SIIndex: 0x1065,
  GelFrame: 0x1066, BopPopCustom: 0x1067,
  ChartFrtInfo: 0x850, StartBlock: 0x852, EndBlock: 0x853, CatLab: 0x856, YMult: 0x857, FrtWrapper: 0x851, DataLabExt: 0x86a,
  DataLabExtContents: 0x86b, CrtLayout12: 0x89d, CrtMlFrt: 0x89e,
  ShapePropsStream: 0x8a4, TextPropsStream: 0x8a5, RichTextStream: 0x8a6, CrtLayout12A: 0x8a7,
} as const;

export interface Node {
  readonly type: number;
  readonly data: () => Reader;             // a new one each time
  readonly children: Node[];
}

const DEEPEST = 60;
const OWN_CONTINUED: ReadonlySet<number> = new Set([C.GelFrame]); // a second record of the same number goes on with the first

export class ChartTree {
  readonly root: Node = { type: 0, data: () => new Reader(new Uint8Array()), children: [] };
  readonly #open: Node[] = [this.root];
  #last: Node = this.root;

  // Takes the record if it is one of charts.
  read(records: Records): boolean {
    const { type } = records;
    if (type === C.Begin) {
      if (this.#open.length < DEEPEST) this.#open.push(this.#last);
    } else if (type === C.End) {
      if (this.#open.length > 1) this.#last = this.#open.pop()!;
    } else if ((type >= 0x1000 && type < 0x1100) || (type >= 0x850 && type < 0x870)
      || (type >= 0x89d && type < 0x8a8 && type !== RECORD.ForceFullCalculation)) {
      const reader = records.reader(OWN_CONTINUED.has(type) && records.following === type ? type : RECORD.Continue);
      const { data, at, end, breaks } = reader;
      this.#last = { type, data: () => new Reader(data, at, end, breaks), children: [] };
      this.#open.at(-1)!.children.push(this.#last);
    } else return false;
    return true;
  }
}

export const inside = (node: Node | undefined, type: number): Node | undefined => node?.children.find((one) => one.type === type);
export const allInside = (node: Node | undefined, type: number): Node[] =>
  node?.children.filter((one) => one.type === type) ?? [];
