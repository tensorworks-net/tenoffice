// What a presentation has besides text and shapes (MS-PPT 2.10 and 2.4.16): embedded documents, controls, links, videos
// and sounds. They are in lists of the document; shapes and texts refer to them by number.
import type { Media, Warning } from '../../core/document/document.ts';
import { DOCUMENT_SUMMARY, readHyperlinkData } from '../../core/document/ole-properties.ts';
import type { ObjectFrame } from '../../core/drawing/model.ts';
import { Reader } from '../../core/image/reader.ts';
import { urlOf } from '../../core/ole/addresses.ts';
import { ArtPictures } from '../../core/ole/art/index.ts';
import { findRecord, readUtf16, records, type OleRecord } from '../../core/ole/records.ts';
import { isCfb, readCfb, readStream } from '../../core/package/cfb.ts';
import { adler32 } from '../../core/package/checksum.ts';
import { Room } from '../../core/package/room.ts';
import type { Hyperlink } from '../../core/text/properties.ts';
import type { PptFile } from './file.ts';
import { T } from './names.ts';
import { added, stringAt } from './tags.ts';

export interface EmbeddedObject {
  readonly program?: string;
  readonly label?: string;                 // what it is called in menus
  readonly data?: string;                  // id of the media
  readonly storage?: Uint8Array;           // the compound file it is, for charts
  readonly icon?: boolean;
  readonly follows?: ObjectFrame['follows'];
  readonly linked?: boolean;
}

export interface MediaObject {
  readonly kind: 'video' | 'audio';
  readonly url?: string;
  readonly media?: string;                 // a sound in the file
  readonly loop?: boolean;
  readonly rewind?: boolean;
}

export interface Sound { readonly media: string; readonly name?: string }

interface Link extends Hyperlink {
  readonly slide?: number;
  readonly label?: string;                 // PowerPoint 97, when only the display text is in the record
}

export interface Objects {
  readonly links: ReadonlyMap<number, Link>;
  readonly namedSlides?: ReadonlyMap<string, number | undefined>;
  readonly embedded: ReadonlyMap<number, EmbeddedObject>;
  readonly media: ReadonlyMap<number, MediaObject>;
  readonly sounds: ReadonlyMap<number, Sound>;
}

const u32 = ({ data }: OleRecord, at: number): number => (at + 4 <= data.length ? new DataView(data.buffer, data.byteOffset).getUint32(at, true) : 0);

export function readObjects(document: readonly OleRecord[], file: PptFile, pictures: ArtPictures, warn: (warning: Warning) => void): Objects {
  const list = findRecord(document, T.ExObjList), found = list ? records(list) : [];
  const links = new Map<number, Link>(), embedded = new Map<number, EmbeddedObject>(), media = new Map<number, MediaObject>();
  const sounds = readSounds(findRecord(document, T.SoundCollection), pictures);
  const tips = readTips(document);
  for (const record of found) {
    const parts = records(record);
    switch (record.type) {
      case T.ExHyperlink: {
        const atom = findRecord(parts, T.ExHyperlinkAtom);
        if (atom) links.set(u32(atom, 0), { ...readLink(parts), ...(tips.get(u32(atom, 0)) && { tooltip: tips.get(u32(atom, 0))! }) });
        break;
      }
      case T.ExOleEmbed: case T.ExOleLink: case T.ExControl: {
        const atom = findRecord(parts, T.ExOleObj);
        if (atom) embedded.set(u32(atom, 8), readEmbedded(record.type, parts, atom, file, pictures, warn));
        break;
      }
      default: {
        const read = MEDIA[record.type]?.(parts, sounds);
        if (read) media.set(read.id, read.object);
      }
    }
  }
  const namedSlides = [...links.values()].some((link) => link.label) ? slideNames(file) : undefined;
  return { links, namedSlides, embedded, media, sounds };
}

// ---- links ----

// Where in the presentation: the slide's id, its number and its title. Elsewhere it is a place in the file.
const SLIDE = /^(-?\d+),(-?\d+),/;

function readLink(parts: readonly OleRecord[]): Link {
  const target = stringAt(parts, 1), location = stringAt(parts, 3), slide = SLIDE.exec(location ?? '');
  if (!target && slide) return { slide: Number(slide[1]) };
  if (!target) return location ? { anchor: location } : target === undefined ? { label: stringAt(parts, 0) } : {};
  return { url: urlOf(target) + (location ? `#${location}` : '') };
}

// MS-OSHARED §2.3.3.1.18–19. Match only unambiguous names of local slide destinations.
function slideNames(file: PptFile): ReadonlyMap<string, number | undefined> {
  const data = readHyperlinkData(file.stream(DOCUMENT_SUMMARY)), names = new Map<string, number | undefined>();
  if (!data) return names;
  const reader = new Reader(data), I4 = 3, LPWSTR = 31;
  const integer = () => {
    if (reader.u32() !== I4) throw new RangeError('Expected a hyperlink integer');
    return reader.u32();
  };
  const readString = () => {
    if (reader.u32() !== LPWSTR) throw new RangeError('Expected a Unicode hyperlink string');
    const length = reader.u32(), value = readUtf16(reader.bytes(length * 2));
    if (length % 2) reader.skip(2);
    return value;
  };
  try {
    const count = reader.u32();
    if (count % 6 || count / 6 > reader.left / 48) return names;
    for (let i = 0; i < count; i += 6) {
      integer(); integer(); integer(); // hash, application, Office Art shape
      const removed = integer() >>> 16 === 2, target = readString(), location = readString(), slide = SLIDE.exec(location);
      if (removed || target || !slide) continue;
      const name = location.slice(slide[0].length), id = Number(slide[1]);
      names.set(name, names.has(name) && names.get(name) !== id ? undefined : id);
    }
  } catch (error) {
    if (!(error instanceof RangeError)) throw error;
    names.clear();
  }
  return names;
}

// PowerPoint 97 has only the text for what was typed as an address.
const addressIn = (text = ''): string | undefined =>
  (/^[a-z][a-z0-9+.-]*:/i.test(text) ? text : /^[^@\s/]+@[^@\s/]+$/.test(text) ? `mailto:${text}` : /^www\.\S+$/i.test(text) ? `http://${text}` : text || undefined);

function readTips(document: readonly OleRecord[]): Map<number, string> {
  const list = findRecord(document, T.List), tips = new Map<number, string>();
  for (const record of list ? added(records(list), 9) : []) {
    if (record.type !== T.ExHyperlink9) continue;
    const parts = records(record), atom = findRecord(parts, T.ExHyperlinkAtom), tip = stringAt(parts, 0);
    if (atom && tip) tips.set(u32(atom, 0), tip);
  }
  return tips;
}

// ---- actions (2.6.10) ----

export const JUMPS = [undefined, 'nextslide', 'previousslide', 'firstslide', 'lastslide', 'lastslideviewed', 'endshow'];
export const TO = { next: 0, previous: 1, first: 2, last: 3, customShow: 6, slide: 7, url: 8, presentation: 9, file: 10 } as const;
export const LINKED_JUMPS: Readonly<Record<number, string>> = { [TO.next]: 'nextslide', [TO.previous]: 'previousslide', [TO.first]: 'firstslide', [TO.last]: 'lastslide' };

const NAME = 2;                            // of a macro, a program or a show

export interface Places {
  slide(id: number): string | undefined;   // the slide's id in the model
  show(name: string): string | undefined;  // a custom show's
}

export function readAction(interactive: OleRecord, { links, namedSlides }: Objects, places: Places): Hyperlink | undefined {
  const parts = records(interactive), atom = findRecord(parts, T.InteractiveAtom);
  if (!atom || atom.data.length < 13) return undefined;
  const link = links.get(u32(atom, 4)), action = atom.data[8]!, verb = atom.data[9]!, jump = JUMPS[atom.data[10]!], flags = atom.data[11]!, to = atom.data[12]!;
  const name = stringAt(parts, NAME) ?? stringAt(parts, 0), { slide: number, label, ...plain } = link ?? {};
  switch (action) {
    case 1: return name ? { action: `ppaction://macro?name=${encodeURI(name)}` } : undefined;
    case 2: return name ? { url: urlOf(name), action: 'ppaction://program' } : undefined;
    case 3: return jump ? { action: jump } : undefined;
    case 4: {
      if (LINKED_JUMPS[to]) return { ...(plain.tooltip && { tooltip: plain.tooltip }), action: LINKED_JUMPS[to] };
      if (number !== undefined || (to === TO.slide && label)) {
        const id = number ?? (label === undefined ? undefined : namedSlides?.get(label));
        const anchor = id === undefined ? undefined : places.slide(id);
        return anchor === undefined ? undefined : { ...plain, anchor };
      }
      if (label) {
        const address = addressIn(label);
        if (address) plain.url = urlOf(address);
      }
      if (!link || (!plain.url && !plain.anchor)) return undefined;
      return { ...plain, ...(to === TO.presentation && { action: 'ppaction://hlinkpres' }), ...(to === TO.file && { action: 'ppaction://hlinkfile' }) };
    }
    case 5: return { action: `ppaction://ole?verb=${verb}` };
    case 6: return { action: 'ppaction://media' };
    case 7: {
      const show = name === undefined ? undefined : places.show(name);
      return show === undefined ? undefined : { action: `ppaction://customshow?id=${show}${flags & 4 ? '&return=true' : ''}` };
    }
    default: return undefined;
  }
}

// ---- embedded documents ----

export const ICON = 4, FOLLOWS = [undefined, 'scheme', 'text'] as const; // by the number (exColorFollow)
const OLE = 'application/vnd.openxmlformats-officedocument.oleObject';
// Programs whose files are compound files themselves, so that what is embedded is such a file.
const DOCUMENTS: readonly (readonly [program: RegExp, type: string, extension: string])[] = [
  [/^Excel\.(Sheet|Chart)\.[5-8]$/, 'application/vnd.ms-excel', 'xls'], [/^Word\.Document\.[68]$/, 'application/msword', 'doc'],
  [/^PowerPoint\.(Show|Slide)\.[78]$/, 'application/vnd.ms-powerpoint', 'ppt'],
];
const PACKAGES: readonly (readonly [program: RegExp, type: string])[] = [
  [/^Excel\.Sheet\.12/, 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'], [/^Excel\.SheetMacroEnabled/, 'application/vnd.ms-excel.sheet.macroEnabled.12'],
  [/^Word\.Document\.12/, 'application/vnd.openxmlformats-officedocument.wordprocessingml.document'],
  [/^PowerPoint\.Show\.12/, 'application/vnd.openxmlformats-officedocument.presentationml.presentation'],
];

export function readStorage(record: OleRecord | undefined, room = new Room()): Uint8Array | undefined {
  if (!record) return undefined;
  if (record.instance === 0) return record.data;
  const size = u32(record, 0);
  return room.unzlib(record.data.subarray(4), Math.min(size, 1 << 28));
}

// What the file had of an embedded document, packed, by its content: to pack one again that nobody has changed can take most of
// the time of saving.
const PACKED = new WeakMap<Uint8Array, Uint8Array>();
export const packedAs = (data: Uint8Array): Uint8Array | undefined => PACKED.get(data);
// Not if its length or its checksum at the end is wrong: PowerPoint calls the whole file corrupted then. That of 487 in 500 is right.
const isSound = (record: OleRecord, storage: Uint8Array): boolean => {
  const { instance, data } = record;
  return instance === 1 && storage.length === u32(record, 0) && adler32(storage) === new DataView(data.buffer, data.byteOffset).getUint32(data.length - 4);
};

function readEmbedded(type: number, parts: readonly OleRecord[], atom: OleRecord, file: PptFile, pictures: ArtPictures, warn: (warning: Warning) => void): EmbeddedObject {
  const program = stringAt(parts, 2), label = stringAt(parts, 1);
  const follows = FOLLOWS[findRecord(parts, T.ExOleEmbedAtom)?.data[0] ?? 0];
  let storage: Uint8Array | undefined, medium: Media | undefined;
  try {
    const record = file.part(u32(atom, 16), T.ExOleObjStg);
    storage = readStorage(record, pictures.room);
    if (storage) medium = mediumOf(storage, program);
    if (medium && storage && record && isSound(record, storage)) PACKED.set(medium.data, record.data.slice());
  } catch (error) {
    if (!(error instanceof Error)) throw error;
    warn({ message: `An embedded object could not be read: ${error.message}` });
  }
  return {
    ...(program && { program }), ...(label && { label }), ...(medium && { data: pictures.put(medium, 'oleObject') }), ...(storage && { storage }),
    ...(u32(atom, 0) === ICON && { icon: true }), ...(follows && { follows }), ...(type === T.ExOleLink && { linked: true }),
  };
}

function mediumOf(storage: Uint8Array, program = ''): Media {
  if (isCfb(storage)) {
    const content = readStream(readCfb(storage), 'Package'), known = PACKAGES.find(([name]) => name.test(program));
    if (content && known) return { type: known[1], data: content };
  }
  return { type: DOCUMENTS.find(([name]) => name.test(program))?.[1] ?? OLE, data: storage.slice() };
}

// ---- videos and sounds ----

type ReadMedia = (parts: readonly OleRecord[], sounds: ReadonlyMap<number, Sound>) => { readonly id: number; readonly object: MediaObject } | undefined;

const linked = (kind: MediaObject['kind']): ReadMedia => (list) => {
  const inner = kind === 'video' ? findRecord(list, T.ExVideo) : undefined, parts = inner ? records(inner) : list;
  const atom = findRecord(parts, T.ExMedia), path = findRecord(parts, T.String) && stringAt(parts, findRecord(parts, T.String)!.instance);
  return atom && { id: u32(atom, 0), object: { kind, ...(path && { url: urlOf(path) }), ...flagsOf(atom) } };
};
const flagsOf = (atom: OleRecord): Pick<MediaObject, 'loop' | 'rewind'> => ({ ...(atom.data[4]! & 1 && { loop: true }), ...(atom.data[4]! & 2 && { rewind: true }) });

const MEDIA: Readonly<Record<number, ReadMedia>> = {
  [T.ExAviMovie]: linked('video'), [T.ExMciMovie]: linked('video'), [T.ExVideo]: linked('video'), [T.ExMidi]: linked('audio'), [T.ExWavLink]: linked('audio'),
  [T.ExCdAudio]: (parts) => {
    const atom = findRecord(parts, T.ExMedia);
    return atom && { id: u32(atom, 0), object: { kind: 'audio', ...flagsOf(atom) } };
  },
  [T.ExWavEmbedded]: (parts, sounds) => {
    const atom = findRecord(parts, T.ExMedia), sound = findRecord(parts, T.ExWavEmbeddedAtom), found = sound && sounds.get(u32(sound, 0));
    return atom && { id: u32(atom, 0), object: { kind: 'audio', ...(found && { media: found.media }), ...flagsOf(atom) } };
  },
};

const AIFF = /^\.?aif/i;

function readSounds(collection: OleRecord | undefined, pictures: ArtPictures): Map<number, Sound> {
  const sounds = new Map<number, Sound>();
  for (const record of collection ? records(collection) : []) {
    if (record.type !== T.Sound) continue;
    const parts = records(record), data = findRecord(parts, T.SoundData)?.data, id = Number(stringAt(parts, 2));
    if (!data?.length || !id) continue;
    const name = stringAt(parts, 0), type = AIFF.test(stringAt(parts, 1) ?? '') ? 'audio/aiff' : 'audio/wav';
    sounds.set(id, { media: pictures.put({ type, data: data.slice(), ...(name && { name }) }, 'audio'), ...(name && { name }) });
  }
  return sounds;
}
