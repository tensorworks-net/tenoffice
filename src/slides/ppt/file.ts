// The container of a .ppt (MS-PPT 2.1–2.3): the streams, and where in the main one the parts of the presentation are.
// A file may be saved by writing only what has changed behind what was there. So its parts have numbers, and each save
// adds a table of where those are that it has written; the last table that has a number counts.
import type { ReadOptions, Warning } from '../../core/document/document.ts';
import { DocumentError } from '../../core/error.ts';
import { findRecord, recordAt, records, type OleRecord } from '../../core/ole/records.ts';
import { findStorage, isCfb, isEncryptedOoxml, readCfb, readStream, type CfbStorage } from '../../core/package/cfb.ts';
import { openRc4, readEncryptedSummary, type Rc4Cipher } from '../../core/package/crypto/binary.ts';
import { DOCUMENT_SUMMARY, SUMMARY } from '../../core/document/ole-properties.ts';
import { T } from './names.ts';
import { convert } from './ppt95/convert.ts';
import { isPowerPoint95, readPowerPoint95, type OldRecord } from './ppt95/records.ts';
import { readPowerPoint4 } from './ppt4/convert.ts';
import { isStream, STREAM } from './ppt4/parts.ts';

export const MAIN = 'PowerPoint Document', PICTURES = 'Pictures', USER = 'Current User', HIDDEN = 'EncryptedSummary';

export interface PptFile {
  readonly document: OleRecord;
  readonly pictures: Uint8Array | undefined;
  readonly storage: CfbStorage;
  readonly encrypted: boolean;
  // The part with a number, if it is there and of one of these types.
  part(id: number, ...types: readonly number[]): OleRecord | undefined;
  // All parts of a type in the order of the file, for files whose lists are damaged.
  all(type: number): readonly OleRecord[];
  stream(name: string): Uint8Array | undefined;                // of the properties, decrypted
}

// Files that PowerPoint 95 and 97 both can read have the presentation twice. The newer one is in a storage of its own.
const DUAL = 'PP97_DUALSTORAGE';

export function openFile(data: Uint8Array, { password, onWarning: warn = () => {} }: ReadOptions): PptFile {
  if (isStream(data)) return converted(readPowerPoint4(data, warn), { entries: new Map() }, warn);
  if (!isCfb(data)) throw new DocumentError('damaged', 'The file is not a PowerPoint presentation');
  const root = readCfb(data), storage = findStorage(root, DUAL) ?? root;
  if (isEncryptedOoxml(root)) throw new DocumentError('unsupported', 'The file is a presentation of PowerPoint 2007 or later under another name');
  const stored = readStream(storage, MAIN), older = stored ? undefined : readStream(root, STREAM);
  if (older) return converted(readPowerPoint4(older, warn), root, warn);
  if (!stored) throw new DocumentError('damaged', 'There is no presentation in the file');
  if (isPowerPoint95(stored)) return converted(readPowerPoint95(stored), storage, warn);
  const edits = findEdits(stored, readStream(storage, USER)), directory = readDirectory(stored, edits, warn);

  const cipher = openCipher(stored, edits, directory, password);
  const main = cipher ? decrypt(stored, directory, cipher) : stored;
  const top = once(() => records(main));
  const at = (offset: number | undefined): OleRecord | undefined => (offset === undefined ? undefined : recordAt(main, offset));
  const part = (id: number, ...types: readonly number[]): OleRecord | undefined => {
    const found = at(directory.get(id));
    return found && types.includes(found.type) ? found : undefined;
  };
  let document = part(edits[0]?.document ?? 1, T.Document);
  if (!document) {
    document = top().findLast(({ type }) => type === T.Document);
    if (!document) throw new DocumentError('damaged', 'There is no presentation in the file');
    warn({ message: 'The list of the parts of the presentation is damaged' });
  }
  const pictures = readStream(storage, PICTURES);
  const properties = once(() => (cipher ? readEncryptedSummary(readStream(storage, HIDDEN) ?? new Uint8Array(), cipher) : new Map<string, Uint8Array>()));
  return {
    document, part, storage, encrypted: cipher !== undefined,
    all: (type) => top().filter((record) => record.type === type),
    pictures: pictures && cipher ? cipherPictures(pictures, document, cipher) : pictures,
    stream: (name) => properties().get(name) ?? readStream(storage, name),
  };
}

// What the versions before PowerPoint 97 stored.
function converted(old: OldRecord | undefined, storage: CfbStorage, warn: (warning: Warning) => void): PptFile {
  const { document, parts } = convert(old, storage, warn), all = [...parts.values()];
  return {
    document, pictures: new Uint8Array(), storage, encrypted: false, stream: (name) => readStream(storage, name), all: (type) => all.filter((record) => record.type === type),
    part: (id, ...types) => { const found = parts.get(id); return found && types.includes(found.type) ? found : undefined; },
  };
}

export const readProperties = (file: PptFile): readonly [Uint8Array | undefined, Uint8Array | undefined] => [file.stream(SUMMARY), file.stream(DOCUMENT_SUMMARY)];

function once<T>(make: () => T): () => T {
  let made: { readonly value: T } | undefined;
  return () => (made ??= { value: make() }).value;
}

// ---- edits and their directories ----

interface Edit {
  readonly before: number;                 // where the edit before it is, 0 for none
  readonly directory: number;
  readonly document: number;
  readonly crypto?: number;                // the part that tells how the file is encrypted
}

function readEdit(record: OleRecord | undefined): Edit | undefined {
  if (record?.type !== T.UserEdit || record.data.length < 28) return undefined;
  const { data } = record, view = new DataView(data.buffer, data.byteOffset);
  return {
    before: view.getUint32(8, true), directory: view.getUint32(12, true), document: view.getUint32(16, true),
    ...(data.length >= 32 && { crypto: view.getUint32(28, true) }),
  };
}

// The newest first. The stream about the user tells where that is.
function findEdits(main: Uint8Array, user: Uint8Array | undefined): Edit[] {
  const said = user && user.length >= 20 ? new DataView(user.buffer, user.byteOffset).getUint32(16, true) : undefined;
  let edit = said === undefined ? undefined : readEdit(recordAt(main, said));
  edit ??= readEdit(records(main).findLast(({ type }) => type === T.UserEdit));
  const found: Edit[] = [], seen = new Set<number>();
  while (edit) {
    found.push(edit);
    if (!edit.before || seen.has(edit.before)) break;
    seen.add(edit.before);
    edit = readEdit(recordAt(main, edit.before));
  }
  return found;
}

function readDirectory(main: Uint8Array, edits: readonly Edit[], warn: (warning: Warning) => void): Map<number, number> {
  const found = new Map<number, number>();
  for (const { directory } of edits) {
    const record = recordAt(main, directory);
    if (record?.type !== T.PersistDirectory) {
      warn({ message: 'A list of the parts of the presentation is missing' });
      continue;
    }
    const { data } = record, view = new DataView(data.buffer, data.byteOffset);
    for (let at = 0; at + 4 <= data.length;) {
      const head = view.getUint32(at, true), first = head & 0xfffff, count = head >>> 20;
      at += 4;
      for (let i = 0; i < count && at + 4 <= data.length; i++, at += 4) if (!found.has(first + i)) found.set(first + i, view.getUint32(at, true));
    }
  }
  return found;
}

// ---- encryption (2.3.7) ----

function openCipher(main: Uint8Array, edits: readonly Edit[], directory: ReadonlyMap<number, number>, password: string | undefined): Rc4Cipher | undefined {
  const place = edits[0]?.crypto === undefined ? undefined : directory.get(edits[0].crypto);
  const record = place === undefined ? undefined : recordAt(main, place);
  return record?.type === T.CryptSession ? openRc4(record.data, password) : undefined;
}

// Every part is encrypted for itself, header and all, with its number for the block.
function decrypt(main: Uint8Array, directory: ReadonlyMap<number, number>, cipher: Rc4Cipher): Uint8Array {
  const result = main.slice();
  for (const [id, at] of directory) {
    if (at + 8 > main.length || recordAt(main, at)?.type === T.CryptSession) continue;
    const head = cipher.block(main.subarray(at, at + 8), id), length = new DataView(head.buffer).getUint32(4, true);
    result.set(cipher.block(main.subarray(at, Math.min(main.length, at + 8 + length)), id), at);
  }
  return result;
}

const STORE = 0xf001, ENTRY = 0xf007, FIRST_METAFILE = 0xf01a, LAST_METAFILE = 0xf01c;

// In pictures it is every field: the header, one or two identifiers, a tag or the header of a metafile, and the data.
// Encrypting is the same, but that the headers, which tell what follows, can be read before and not after.
export function cipherPictures(pictures: Uint8Array, document: OleRecord, cipher: Rc4Cipher, encrypting = false): Uint8Array {
  const result = pictures.slice(), plain = encrypting ? pictures : result, group = findRecord(records(document), T.DrawingGroup), container = group && records(group)[0];
  const store = container && findRecord(records(container), STORE);
  for (const { type, data } of store ? records(store) : []) {
    if (type !== ENTRY || data.length < 36) continue;
    let at = new DataView(data.buffer, data.byteOffset).getUint32(28, true);
    const open = (length: number, end = pictures.length): void => {
      result.set(cipher.block(pictures.subarray(at, Math.min(at + length, end))), at);
      at = Math.min(at + length, end);
    };
    if (at + 8 > pictures.length) continue;
    open(8);
    const record = recordAt(plain, at - 8)!, end = at + record.data.length;
    open(16, end);
    if (record.instance & 1 || record.instance === 0x46b || record.instance === 0x6e3) open(16, end);
    open(record.type >= FIRST_METAFILE && record.type <= LAST_METAFILE ? 34 : 1, end);
    open(end - at, end);
  }
  return result;
}
