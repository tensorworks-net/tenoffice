// A presentation of PowerPoint 95 as one of PowerPoint 97, so that the same code reads both. What there is not: sounds.
// One of PowerPoint 4 comes here too, as the records of PowerPoint 95 that would say the same.
import { DocumentError, type Warning } from '../../../core/document/document.ts';
import { ArtNumbers, ArtPictureStore } from '../../../core/ole/art/index.ts';
import { patternBitmap } from '../../../core/ole/art/patterns.ts';
import { isPict } from '../../../core/image/pict-header.ts';
import { isWmf } from '../../../core/image/wmf-header.ts';
import { findStorage, writeCfb, type CfbStorage } from '../../../core/package/cfb.ts';
import { bytes, concat, recordAt, utf16, writeContainer, writeRecord, type OleRecord } from '../../../core/ole/records.ts';
import { T } from '../names.ts';
import { transitionOf } from './show.ts';
import { readTexts, writeFonts, writeStyle } from './text.ts';
import { placeOf, sameBackground, writeDrawing, type Middle, type OldDeck } from './shapes.ts';
import { allInside, i32, inside, O, u8, type OldRecord } from './records.ts';

export interface Converted {
  readonly document: OleRecord;
  readonly parts: ReadonlyMap<number, OleRecord>;
}

const LISTS = { slides: 10, masters: 11 } as const, BLANK = 16, UNITS = { width: 5760, height: 4320 } as const;

// `file`: where the presentation is stored, beside the documents embedded in it.
export function convert(document: OldRecord | undefined, file: CfbStorage, warn: (warning: Warning) => void): Converted {
  if (!document) throw new DocumentError('damaged', 'There is no presentation in the file');
  const environment = inside(document, O.Environment), atom = inside(document, O.DocumentAtom);
  if (!atom) throw new DocumentError('damaged', 'Nothing of the presentation can be read');
  const texts = readTexts(environment), collection = readCollection(inside(environment, O.Pictures));
  const store = new ArtPictureStore({}), known = new Map<number, number | undefined>(), numbers = new ArtNumbers();
  const embedded: Uint8Array[] = [];
  let lost = false;                        // whether there is something embedded that is not in the file
  const deck: OldDeck = {
    texts, numbers,
    picture: (index) => {
      if (!known.has(index)) known.set(index, collection[index] && store.addMedium(collection[index]));
      return known.get(index);
    },
    object: (record) => {
      const ole = inside(record, O.ObjectOf, O.Ole), [name] = ole ? namesOf(ole) : [], storage = name ? findStorage(file, name) : undefined;
      lost ||= ole !== undefined && !storage;
      if (!ole || !storage) return undefined;
      embedded.push(writeEmbedded(ole, embedded.length + 1, add(writeRecord(T.ExOleObjStg, writeCfb(storage)))));
      return embedded.length;
    },
    pattern: (preset) => store.addMedium({ type: 'image/bmp', data: patternBitmap(preset) }),
  };
  const parts = new Map<number, OleRecord>();
  const add = (part: Uint8Array): number => { parts.set(parts.size + 1, recordAt(part, 0)!); return parts.size; };
  const size = (at: number, usual: number): number => { const value = i32(atom, at); return value > 0 && value <= 32767 ? value : usual; };
  const page = { width: size(0, UNITS.width), height: size(4, UNITS.height) }, notes = { width: size(8, UNITS.height), height: size(12, UNITS.width) };
  const middle: Middle = { x: Math.floor(page.width / 2), y: Math.floor(page.height / 2) }, notesMiddle: Middle = { x: Math.floor(notes.width / 2), y: Math.floor(notes.height / 2) };

  const listed = (instance: number): readonly OldRecord[] => document.children.find(({ type, instance: own }) => type === O.List && own === instance)?.children ?? [];
  const persisted = (part: number, id: number): Uint8Array => writeRecord(T.SlidePersistAtom, bytes('u4', part, 4, 0, id, 0));

  // ---- masters ----

  const masters = new Map<number, OldRecord>(), masterList: Uint8Array[] = [];
  for (const master of listed(LISTS.masters)) {
    if (master.type !== O.MainMaster && master.type !== O.Slide) continue;
    const slide = inside(master, O.SlideAtom), id = slide ? i32(slide, 0) >>> 0 : 0;
    masters.set(id, master);
    const own = master.type === O.MainMaster ? texts.styles.flatMap((_, kind) => writeStyle(kind, texts) ?? []) : [];
    masterList.push(persisted(add(writeContainer(master.type === O.MainMaster ? T.MainMaster : T.Slide, [
      slideAtom(master, undefined, 0), ...own, writeDrawing(master, middle, deck), ...footersOf(master), schemeOf(master),
    ])), id));
  }

  // ---- slides and notes ----

  const slideList: Uint8Array[] = [], notesList: Uint8Array[] = [];
  for (const slide of listed(LISTS.slides)) {
    if (slide.type !== O.Slide) continue;
    const id = i32(inside(slide, O.SlideAtom) ?? slide, 0) >>> 0, master = masters.get(i32(inside(slide, O.SlideAtom) ?? slide, 4) >>> 0), note = inside(slide, O.Notes);
    if (note) notesList.push(persisted(add(writeContainer(T.Notes, [notesAtom(note, id), writeDrawing(note, notesMiddle, deck), ...footersOf(note), schemeOf(note)])), id));
    slideList.push(persisted(add(writeContainer(T.Slide, [slideAtom(slide, master, note ? id : 0), writeDrawing(slide, middle, deck), ...footersOf(slide), schemeOf(slide), transitionOf(slide)])), id));
  }
  if (lost) warn({ message: 'Some embedded documents are not in the file, only their pictures' });
  const notesMaster = inside(document, O.Notes), handout = inside(document, O.Handout);
  const special = ([[notesMaster, T.Notes], [handout, T.Handout]] as const).map(([record, type]) => (record
    ? add(writeContainer(type, [...(type === T.Notes ? [notesAtom(record, 0)] : []), writeDrawing(record, notesMiddle, deck), ...footersOf(record), schemeOf(record)])) : 0));

  const container = writeContainer(T.Document, [
    writeRecord(T.DocumentAtom, bytes('i4 i4 i4 i4 u4 u4 u4 u4 u2 u2 u1 u1 u1 u1', page.width, page.height, notes.width, notes.height, 1, 2, special[0]!, special[1]!, 1, 0, 0, 0, 0, 1), { version: 1 }),
    writeContainer(T.Environment, [writeFonts(texts), writeStyle(OTHER, texts)]),
    writeContainer(T.DrawingGroup, [writeContainer(DGG_CONTAINER, [numbers.record(), store.write().store])]),
    writeContainer(T.SlideListWithText, masterList, 1), slideList.length > 0 && writeContainer(T.SlideListWithText, slideList), notesList.length > 0 && writeContainer(T.SlideListWithText, notesList, 2),
    embedded.length > 0 && writeContainer(T.ExObjList, [writeRecord(T.ExObjListAtom, bytes('u4', embedded.length)), ...embedded]),
    writeRecord(T.EndDocument, new Uint8Array()),
  ]);
  return { document: recordAt(container, 0)!, parts };
}
const OTHER = 4, DGG_CONTAINER = 0xf000;

// ---- embedded documents ----

// Each is in a storage of its own. Its name stands before those of its kind and of its program.
const namesOf = (ole: OldRecord): readonly string[] => allInside(ole, O.String).map(({ data }) => Array.from(data.subarray(0, LONGEST), (byte) => String.fromCharCode(byte)).join(''));
const LONGEST = 255;

const ASPECT = 0, SUBTYPE = 16, AS_CONTENT = 1;
function writeEmbedded(ole: OldRecord, id: number, part: number): Uint8Array {
  const atom = inside(ole, O.OleAtom);
  return writeContainer(T.ExOleEmbed, [
    writeRecord(T.ExOleEmbedAtom, bytes('u4 u4', 0, 1)), writeRecord(T.ExOleObj, bytes('u4', (atom && i32(atom, ASPECT)) || AS_CONTENT, 0, id, atom ? i32(atom, SUBTYPE) : 0, part, 0), { version: 1 }),
    ...namesOf(ole).slice(1, 4).map((name, i) => writeRecord(T.String, utf16(name), { instance: i + 1 })),
  ]);
}

// ---- what pages say ----

const FOLLOWS = { shapes: 1, scheme: 2, background: 4 } as const, FLAGS_AT = 16;

function slideAtom(slide: OldRecord, master: OldRecord | undefined, notes: number): Uint8Array {
  const page = inside(slide, O.PageAtom), layout = inside(slide, O.LayoutAtom), kinds = Array.from({ length: 8 }, (_, i) => (layout ? placeOf(u8(layout, 4 + i)) : 0));
  const flags = (!page || u8(page, FLAGS_AT) ? FOLLOWS.shapes : 0) | (!page || u8(page, FLAGS_AT + 1) ? FOLLOWS.scheme : 0) | (sameBackground(slide, master) ? FOLLOWS.background : 0);
  return writeRecord(T.SlideAtom, bytes('u4 u1 u1 u1 u1 u1 u1 u1 u1 u4 u4 u2 u2', layout ? i32(layout, 0) : BLANK, ...kinds, i32(inside(slide, O.SlideAtom) ?? slide, 4) >>> 0, notes, flags, 0), { version: 2 });
}

const notesAtom = (notes: OldRecord, slide: number): Uint8Array => {
  const page = inside(notes, O.PageAtom);
  return writeRecord(T.NotesAtom, bytes('u4 u2 u2', slide, (!page || u8(page, FLAGS_AT) ? FOLLOWS.shapes : 0) | FOLLOWS.scheme | FOLLOWS.background, 0), { version: 1 });
};

const COLORS = 8, schemeData = (page: OldRecord | undefined): Uint8Array | undefined => inside(page, O.SchemeOf, O.Scheme)?.data.subarray(4, 4 + COLORS * 4);
const schemeOf = (page: OldRecord): Uint8Array | undefined => {
  const data = schemeData(page);
  return data?.length === COLORS * 4 ? writeRecord(T.ColorScheme, data, { instance: 1 }) : undefined;
};

// Which of the date, the number, the header and the footer a page shows, and their texts: as in the newer half of files that have both.
const SHOWN = [[0, 1], [5, 8], [6, 0x10], [7, 0x20]] as const, TODAY = 2, FIXED = 4, IS_FIXED_AT = 4, FORMAT_AT = 1, FIRST_TEXT = 46;

function footersOf(page: OldRecord): Uint8Array[] {
  const holder = inside(page, O.HeadersFooters), atom = inside(holder, O.HeadersFootersAtom);
  if (!holder || !atom) return [];
  const flags = SHOWN.reduce((all, [at, bit]) => all | (u8(atom, at) ? bit : 0), u8(atom, IS_FIXED_AT) ? FIXED : TODAY);
  const texts = allInside(holder, O.String).flatMap(({ instance, children }) => {
    const text = children.find(({ type }) => type === O.RunData)?.data;
    return text?.length ? [writeRecord(T.String, bytes('u2', ...text), { instance: instance - FIRST_TEXT })] : [];
  });
  return [writeContainer(T.HeadersFooters, [writeRecord(T.HeadersFootersAtom, bytes('u2 u2', Math.max(0, u8(atom, FORMAT_AT) - 1), flags)), ...texts], 3)];
}

// ---- pictures ----

type Picture = { readonly type: string; readonly data: Uint8Array };
const PER_INCH = 576, PLACEABLE = 0x9ac6cdd7, PICT_HEAD = 512; // which files have, of zeros

// All are in one collection, and shapes give their number there. Where one was deleted there is something empty.
function readCollection(collection: OldRecord | undefined): readonly (Picture | undefined)[] {
  const found: (Picture | undefined)[] = [];
  for (const entry of collection?.children ?? []) {
    if (entry.type === O.Number || entry.type === O.End) continue;
    const holder = entry.type === O.Metafile ? entry.children.find((one) => inside(one, O.MetafileData)) : undefined, bitmap = entry.type === O.Bitmap ? inside(entry, O.Dib)?.data : undefined;
    found.push(holder ? metafile(holder) : bitmap?.length ? { type: 'image/bmp', data: withFileHeader(bitmap) } : undefined);
  }
  return found;
}

function metafile(holder: OldRecord): Picture | undefined {
  const atom = inside(holder, O.MetafileAtom), data = inside(holder, O.MetafileData)?.data;
  if (!atom || !data?.length) return undefined;
  if (!isWmf(data) && isPict(data)) return { type: 'image/x-pict', data: concat([new Uint8Array(PICT_HEAD), data]) };
  const bounds = [4, 8, 12, 16].map((at) => Math.max(-32768, Math.min(32767, i32(atom, at)))), header = bytes('u4 u2 i2 i2 i2 i2 u2 u4', PLACEABLE, 0, ...bounds, PER_INCH, 0);
  let checksum = 0;
  for (let i = 0; i < header.length; i += 2) checksum ^= header[i]! | (header[i + 1]! << 8);
  return { type: 'image/x-wmf', data: concat([header, bytes('u2', checksum), data]) };
}

const withFileHeader = (dib: Uint8Array): Uint8Array => {
  const view = new DataView(dib.buffer, dib.byteOffset, dib.length), bits = dib.length >= 40 ? view.getUint16(14, true) : 0, used = dib.length >= 40 ? view.getUint32(32, true) : 0;
  return concat([bytes('u2 u4 u4 u4', 0x4d42, dib.length + 14, 0, 14 + 40 + (bits <= 8 ? Math.min(256, used || 1 << bits) * 4 : 0)), dib]);
};
