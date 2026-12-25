// The fixed parts of slides: which there are (SlideListWithText, MS-PPT 2.4.14), and what each says about its layout
// and what it takes from its master (SlideAtom, 2.5.10).
import { findRecord, records, type OleRecord } from '../../core/ole/records.ts';
import { T } from './names.ts';

export interface SlideAtom {
  readonly geometry: number;
  readonly kinds: readonly number[];       // PlaceholderEnum of the arrangement's placeholders
  readonly master: number;
  readonly notes: number;
  readonly masterShapes: boolean;
  readonly ownScheme: boolean;
  readonly masterBackground: boolean;
}

const FLAGS = { shapes: 1, scheme: 2, background: 4 } as const;
const MOST = 8;

export function readAtom(list: readonly OleRecord[]): SlideAtom {
  const data = findRecord(list, T.SlideAtom)?.data;
  if (!data || data.length < 22) return { geometry: 16, kinds: [], master: 0, notes: 0, masterShapes: true, ownScheme: false, masterBackground: true };
  const view = new DataView(data.buffer, data.byteOffset), flags = view.getUint16(20, true);
  return {
    geometry: view.getUint32(0, true), kinds: [...data.subarray(4, 4 + MOST)], master: view.getUint32(12, true), notes: view.getUint32(16, true),
    masterShapes: (flags & FLAGS.shapes) !== 0, ownScheme: (flags & FLAGS.scheme) === 0, masterBackground: (flags & FLAGS.background) !== 0,
  };
}

const LISTS = { slides: 0, masters: 1, notes: 2 } as const;

export interface Listed {
  readonly part: number;
  readonly id: number;
  readonly texts: readonly (readonly OleRecord[])[];           // the outline, which shapes take text from
}

export function readSlideList(document: readonly OleRecord[], which: keyof typeof LISTS): Listed[] {
  const list = findRecord(document, T.SlideListWithText, LISTS[which]), found: { part: number; id: number; texts: OleRecord[][] }[] = [];
  for (const record of list ? records(list) : []) {
    const { type, data } = record;
    if (type === T.SlidePersistAtom && data.length >= 16) {
      const view = new DataView(data.buffer, data.byteOffset);
      found.push({ part: view.getUint32(0, true), id: view.getUint32(12, true), texts: [] });
    } else if (type === T.TextHeader) found.at(-1)?.texts.push([record]);
    else found.at(-1)?.texts.at(-1)?.push(record);
  }
  return found;
}
