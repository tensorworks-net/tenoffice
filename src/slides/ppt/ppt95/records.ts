// The records of PowerPoint 95. Microsoft never described that version; what is known here comes from looking at files.
// Its records are like those of PowerPoint 97, with many of the same numbers, but have a header of four words: the type,
// the version (0xffff for one that contains others), the length, and what is the instance later.
import { DocumentError } from '../../../core/document/document.ts';

export interface OldRecord {
  readonly type: number;
  readonly instance: number;
  readonly data: Uint8Array;
  readonly view: DataView;
  readonly children: readonly OldRecord[];
}

const HEADER = 16, CONTAINER = 0xffff, DEEPEST = 40, MOST = 1_000_000, FILE = 3;

// The names are those of PowerPoint 97 where it has the same thing.
export const O = {
  Document: 1000, DocumentAtom: 1001, PageAtom: 1005, Slide: 1006, SlideAtom: 1007, Notes: 1008, NotesAtom: 1009, Environment: 1010, SchemeOf: 1012, LayoutAtom: 1015,
  MainMaster: 1016, Transition: 1017, Bitmap: 1027, Styles: 1028, List: 2000, FontCollection: 2005, Pictures: 2006, Dib: 2012, Number: 2017, Fields: 2027, Runs: 2028, RunData: 2030, Scheme: 2031,
  Shapes: 3000, Group: 3001, Look: 3005, Arrowheads: 3007, Shape: 3008, ShapeAtom: 3009, PlaceholderShape: 3010, Placeholder: 3011, Line: 3014, LineAtom: 3015,
  Freeform: 3016, FreeformAtom: 3017, Arc: 3018, ArcAtom: 3019, Points: 3035, Build: 3036, Text: 4001, TextAtom: 4003, ObjectOf: 4014, Rulers: 4016, RulerAtom: 4019, RulerNumber: 4021, String: 4026,
  Metafile: 4028, MetafileData: 4033, OleAtom: 4035, PictureNumber: 4036, MetafileAtom: 4038, Handout: 4041, End: 4043, Ole: 4044, Style: 4052, FieldAtom: 4056, HeadersFooters: 4057, HeadersFootersAtom: 4058,
  FieldRun: 4065, CharacterRun: 4066, ParagraphRun: 4067, Tabs: 4070, Font: 4023, FontEntry: 4022, RulerEntry: 4017, TextMaster: 4002, TextHolder: 4064,
} as const;

// Those of PowerPoint 97 begin with a container of type 1000, whose number stands in the third byte.
export const isPowerPoint95 = (stream: Uint8Array): boolean => stream.length > HEADER && new DataView(stream.buffer, stream.byteOffset).getUint32(0, true) === FILE
  && new DataView(stream.buffer, stream.byteOffset).getUint32(4, true) === CONTAINER;

const viewOf = (data: Uint8Array): DataView => new DataView(data.buffer, data.byteOffset, data.length);

export const record = (type: number, data: Uint8Array, children: readonly OldRecord[] = [], instance = 0): OldRecord => ({ type, instance, data, view: viewOf(data), children });

export const readPowerPoint95 = (stream: Uint8Array): OldRecord | undefined => inside(record(0, stream, readTree(stream)), FILE, O.Document);

export function readTree(stream: Uint8Array): readonly OldRecord[] {
  let left = MOST;
  const read = (data: Uint8Array, depth: number): OldRecord[] => {
    const found: OldRecord[] = [], view = viewOf(data);
    for (let at = 0; at + HEADER <= data.length;) {
      if (--left < 0) throw new DocumentError('damaged', 'The presentation has too many records');
      const start = at + HEADER, end = Math.min(data.length, start + view.getUint32(at + 8, true)), content = data.subarray(start, end);
      found.push({
        type: view.getUint32(at, true), instance: view.getUint32(at + 12, true), data: content, view: viewOf(content),
        children: view.getUint32(at + 4, true) === CONTAINER && depth < DEEPEST ? read(content, depth + 1) : [],
      });
      at = end;
    }
    return found;
  };
  return read(stream, 0);
}

export const inside = (record: OldRecord | undefined, ...path: readonly number[]): OldRecord | undefined =>
  path.reduce<OldRecord | undefined>((from, type) => from?.children.find((one) => one.type === type), record);
export const allInside = (record: OldRecord | undefined, type: number): readonly OldRecord[] => record?.children.filter((one) => one.type === type) ?? [];

// Numbers from the data, 0 where it is shorter than it should be.
export const i32 = ({ view }: OldRecord, at: number): number => (at + 4 <= view.byteLength ? view.getInt32(at, true) : 0);
export const u16 = ({ view }: OldRecord, at: number): number => (at + 2 <= view.byteLength ? view.getUint16(at, true) : 0);
export const i16 = ({ view }: OldRecord, at: number): number => (at + 2 <= view.byteLength ? view.getInt16(at, true) : 0);
export const u8 = ({ data }: OldRecord, at: number): number => data[at] ?? 0;
