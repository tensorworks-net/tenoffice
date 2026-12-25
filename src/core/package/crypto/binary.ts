// The encryption of .doc, .xls and .ppt files (MS-OFFCRYPTO 2.3.5 to 2.3.7). Unlike an OOXML file, only some streams of
// the compound file are encrypted, and parts of those are not. There are three ways: RC4 with a 40-bit key, of Office
// 97; RC4 with a key of up to 128 bits, "CryptoAPI", of Office XP; and XOR with the password, from before.
//
// A stream is encrypted in blocks, each with a key made of the password and the block's number. How long a block is,
// the format says: 512 bytes for Word, 1024 for Excel, an object for PowerPoint.
import { DamagedError, DocumentError } from '../../error.ts';
import { md5, sha1 } from './hash.ts';
import { concat, EXCEL_DEFAULT, POWERPOINT_DEFAULT, random, same, uint32, unknownWay, unlock, utf16 } from './password.ts';

// The same for encrypting and decrypting.
export function rc4(key: Uint8Array, data: Uint8Array): Uint8Array<ArrayBuffer> {
  const state = Uint8Array.from({ length: 256 }, (_, i) => i), out = new Uint8Array(data.length);
  for (let i = 0, j = 0; i < 256; i++) {
    const swapped = state[i]!;
    j = (j + swapped + key[i % key.length]!) & 255;
    state[i] = state[j]!;
    state[j] = swapped;
  }
  for (let at = 0, i = 0, j = 0; at < data.length; at++) {
    i = (i + 1) & 255;
    const a = state[i]!;
    j = (j + a) & 255;
    const b = state[i] = state[j]!;
    state[j] = a;
    out[at] = data[at]! ^ state[(a + b) & 255]!;
  }
  return out;
}

export class Rc4Cipher {
  readonly #keyOf: (block: number) => Uint8Array;

  constructor(keyOf: (block: number) => Uint8Array) {
    this.#keyOf = keyOf;
  }

  // Data that is one block, whatever its length.
  block(data: Uint8Array, number = 0): Uint8Array<ArrayBuffer> {
    return rc4(this.#keyOf(number), data);
  }

  // A stream, from its beginning.
  stream(data: Uint8Array, blockSize: number): Uint8Array<ArrayBuffer> {
    const out = new Uint8Array(data.length);
    for (let at = 0, number = 0; at < data.length; at += blockSize, number++) out.set(this.block(data.subarray(at, at + blockSize), number), at);
    return out;
  }
}

const fortyBits = (password: string, salt: Uint8Array): Rc4Cipher => {
  const start = concat(md5(utf16(password)).subarray(0, 5), salt);
  const key = md5(concat(...new Array<Uint8Array>(16).fill(start))).subarray(0, 5);
  return new Rc4Cipher((block) => md5(concat(key, uint32(block))));
};

function cryptoApi(password: string, salt: Uint8Array, keySize: number): Rc4Cipher {
  const start = sha1(concat(salt, utf16(password)));
  return new Rc4Cipher((block) => {
    const key = sha1(concat(start, uint32(block))).subarray(0, keySize);
    return keySize === 5 ? concat(key, new Uint8Array(11)) : key;
  });
}

// From the encryption header, which begins with a version: 1.1 is 40-bit RC4, x.2 is CryptoAPI. It is in the FilePass
// record of a workbook, at the start of the table stream of a Word document, in the CryptSession10Container of a presentation.
export function openRc4(header: Uint8Array, password?: string): Rc4Cipher {
  const view = new DataView(header.buffer, header.byteOffset, header.length);
  if (header.length < 52) throw new DamagedError('The description of the encryption is damaged');
  const major = view.getUint16(0, true), minor = view.getUint16(2, true);
  let make: (password: string) => Rc4Cipher, verifier: Uint8Array, hash = md5;
  if (major === 1 && minor === 1) {
    make = (candidate) => fortyBits(candidate, header.subarray(4, 20));
    verifier = header.subarray(20, 52);
  } else if (minor === 2 && major >= 2 && major <= 4) {
    const at = 12 + view.getUint32(8, true), algorithm = view.getUint32(20, true), keySize = (view.getUint32(28, true) || 40) / 8;
    if (algorithm !== 0x6801 && algorithm !== 0) throw unknownWay(`0x${algorithm.toString(16)}`);
    if (at + 60 > header.length || keySize < 5 || keySize > 16) throw new DamagedError('The description of the encryption is damaged');
    make = (candidate) => cryptoApi(candidate, header.subarray(at + 4, at + 20), keySize);
    verifier = concat(header.subarray(at + 20, at + 36), header.subarray(at + 40, at + 60));
    hash = sha1;
  } else throw unknownWay(`${major}.${minor}`);

  return unlock(password, [EXCEL_DEFAULT, POWERPOINT_DEFAULT], (candidate) => {
    const cipher = make(candidate), opened = cipher.block(verifier);
    return same(hash(opened.subarray(0, 16)), opened.subarray(16)) ? cipher : undefined;
  });
}

// For writing: a cipher with a 128-bit key, and the header that lets the password open it again.
export function newRc4(password: string): { header: Uint8Array<ArrayBuffer>; cipher: Rc4Cipher } {
  const salt = random(16), verifier = random(16), cipher = cryptoApi(password, salt, 16);
  const sealed = cipher.block(concat(verifier, sha1(verifier)));
  const provider = concat(...[4, 0, 0x6801, 0x8004, 128, 1, 0, 0].map(uint32), utf16('Microsoft Enhanced Cryptographic Provider v1.0\0'));
  const header = concat(Uint8Array.of(4, 0, 2, 0), uint32(4), uint32(provider.length), provider,
    uint32(16), salt, sealed.subarray(0, 16), uint32(20), sealed.subarray(16));
  return { cipher, header };
}

// The streams inside the "encrypted summary" stream, where CryptoAPI hides the properties of the document (2.3.5.4).
// It begins with the place of the list of them, which is encrypted as well, each time with the cipher as new.
export function readEncryptedSummary(data: Uint8Array, cipher: Rc4Cipher): Map<string, Uint8Array<ArrayBuffer>> {
  const found = new Map<string, Uint8Array<ArrayBuffer>>();
  if (data.length < 8) return found;
  const place = new DataView(cipher.block(data.subarray(0, 8)).buffer), listAt = place.getUint32(0, true);
  const list = cipher.block(data.subarray(listAt, listAt + place.getUint32(4, true))), entries = new DataView(list.buffer);
  for (let at = 4; at + 16 <= list.length; ) {
    const start = entries.getUint32(at, true), length = entries.getUint32(at + 4, true), block = entries.getUint16(at + 8, true);
    const nameLength = entries.getUint8(at + 10) * 2;
    const name = new TextDecoder('utf-16le').decode(list.subarray(at + 16, at + 16 + nameLength));
    found.set(name, cipher.block(data.subarray(start, start + length), block));
    at += 16 + nameLength + 2;
  }
  return found;
}

// ---- XOR ----

// Of characters that need two bytes, the lower one counts, unless it is zero.
const singleBytes = (password: string): Uint8Array =>
  Uint8Array.from([...password.slice(0, 15)], (character) => character.charCodeAt(0) & 255 || character.charCodeAt(0) >> 8);

// A 16-bit hash of a password. Excel also keeps it for the protection of sheets and workbooks.
export function passwordVerifier(password: string): number {
  const bytes = singleBytes(password);
  let verifier = 0;
  for (const byte of [...bytes].reverse().concat(bytes.length)) verifier = (((verifier >> 14) & 1) | ((verifier << 1) & 0x7fff)) ^ byte;
  return verifier ^ 0xce4b;
}

// The specification has a table with a number for each bit of each character. They are what CRC-16 makes of it.
function xorKey(password: string): number {
  let crc = 0xffff;
  for (const byte of singleBytes(password)) {
    crc ^= (byte & 0x7f) << 8;
    for (let bit = 0; bit < 8; bit++) crc = ((crc << 1) ^ (crc & 0x8000 ? 0x1021 : 0)) & 0xffff;
  }
  return crc;
}

const PADDING = [0xbb, 0xff, 0xff, 0xba, 0xff, 0xff, 0xb9, 0x80, 0x00, 0xbe, 0x0f, 0x00, 0xbf, 0x0f, 0x00];

// The 16 bytes that are applied over and over. The two methods of the specification come to the same.
function xorArray(password: string): Uint8Array {
  const key = xorKey(password), bytes = [...singleBytes(password), ...PADDING].slice(0, 16);
  return Uint8Array.from(bytes, (byte, i) => {
    const mixed = byte ^ (i % 2 ? key >> 8 : key & 255);
    return (mixed >> 1) | (mixed << 7);
  });
}

function openXor(key: number, verifier: number, password: string | undefined): Uint8Array {
  return unlock(password, [EXCEL_DEFAULT], (candidate) => (xorKey(candidate) === key && passwordVerifier(candidate) === verifier ? xorArray(candidate) : undefined));
}

// ---- workbooks ----

const FILE_PASS = 0x2f, BOUND_SHEET = 0x85;
// BOF of each version, FilePass, UsrExcl, FileLock, InterfaceHdr, RRDInfo, RRDHead.
const NEVER_ENCRYPTED: ReadonlySet<number> = new Set([0x09, 0x209, 0x409, 0x809, FILE_PASS, 0x194, 0x195, 0xe1, 0x196, 0x138]);

export interface OpenWorkbook {
  (stream: Uint8Array): Uint8Array<ArrayBuffer>;
  readonly cipher?: Rc4Cipher;             // for the stream with the properties of the document, unless it is XOR
}

// What decrypts the streams of records in a workbook, given the main one, or undefined if it has no password. The
// other streams with records (pivot caches, revisions) are encrypted the same way.
export function openWorkbook(workbook: Uint8Array, password?: string): OpenWorkbook | undefined {
  const pass = findPass(workbook);
  if (!pass) return undefined;
  const info = workbook.subarray(pass.at, pass.at + pass.length);
  if (info.length < 4) throw new DamagedError('The description of the encryption is damaged');
  const view = new DataView(info.buffer, info.byteOffset, info.length);
  if (info.length > 6 && view.getUint16(0, true) === 1) {
    const cipher = openRc4(info.subarray(2), password);
    return Object.assign((stream: Uint8Array) => sealWorkbook(stream, cipher), { cipher });
  }
  // Before Excel 97 there was no choice, so the record does not say.
  const at = info.length >= 6 ? 2 : 0, array = openXor(view.getUint16(at, true), view.getUint16(at + 2, true), password);
  return (stream) => {
    const opened = new Uint8Array(stream);
    for (const { at, length } of records(stream)) {
      for (let i = at; i < at + length; i++) {
        const mixed = stream[i]! ^ array[(i + length) & 15]!;
        opened[i] = (mixed >> 5) | (mixed << 3);
      }
    }
    return overRecords(stream, opened);
  };
}

// Encrypts such a stream, or decrypts it: with RC4 that is the same. The main one has its FilePass record already.
export const sealWorkbook = (stream: Uint8Array, cipher: Rc4Cipher): Uint8Array<ArrayBuffer> => overRecords(stream, cipher.stream(stream, 1024));

interface RecordAt {
  readonly type: number;
  readonly at: number; // of its data
  readonly length: number;
}

function* records(stream: Uint8Array): Generator<RecordAt> {
  const view = new DataView(stream.buffer, stream.byteOffset, stream.length);
  for (let at = 4; at <= stream.length; ) {
    const type = view.getUint16(at - 4, true), length = Math.min(view.getUint16(at - 2, true), stream.length - at);
    yield { type, at, length };
    at += length + 4;
  }
}

function findPass(stream: Uint8Array): RecordAt | undefined {
  for (const record of records(stream)) if (record.type === FILE_PASS) return record;
  return undefined;
}

// The stream with the data of its records decrypted. Headers never are encrypted, nor some records, nor what is before FilePass.
function overRecords(stream: Uint8Array, opened: Uint8Array): Uint8Array<ArrayBuffer> {
  const out = new Uint8Array(stream);
  const from = findPass(stream)?.at ?? 0;
  for (const { type, at, length } of records(stream)) {
    if (at < from || NEVER_ENCRYPTED.has(type)) continue;
    const plain = type === BOUND_SHEET ? 4 : 0; // where the sheet begins
    out.set(opened.subarray(at + plain, at + length), at + plain);
  }
  return out;
}

// ---- Word documents ----

const WORD_HEADER = 68; // so much of the main stream is never encrypted
const ENCRYPTED = 0x100, OBFUSCATED = 0x8000, WORD_97 = 0xc1;

export interface WordStreams {
  readonly main: Uint8Array;                 // WordDocument
  readonly table: Uint8Array;                // 0Table or 1Table. Before Word 97, the main stream again
  readonly data?: Uint8Array | undefined;    // Data
}

export const isEncryptedWord = (main: Uint8Array): boolean => main.length >= WORD_HEADER && (wordFlags(main) & ENCRYPTED) !== 0;
const wordFlags = (main: Uint8Array): number => main[10]! | (main[11]! << 8);

// The streams of a document that `isEncryptedWord`, in the clear. The cipher is there for the "encryption" stream.
export function decryptWord({ main, table, data }: WordStreams, password?: string): WordStreams & { readonly cipher?: Rc4Cipher } {
  const view = new DataView(main.buffer, main.byteOffset, main.length), key = view.getUint32(14, true);
  const obfuscated = (wordFlags(main) & OBFUSCATED) !== 0 || view.getUint16(2, true) < WORD_97;
  let decrypt: (stream: Uint8Array) => Uint8Array<ArrayBuffer>, plain = 0, cipher: Rc4Cipher | undefined;
  if (obfuscated) {
    const array = openXor(key >>> 16, key & 0xffff, password);
    decrypt = (stream) => new Uint8Array(stream).map((byte, i) => (byte && byte !== array[i & 15] ? byte ^ array[i & 15]! : byte));
  } else {
    plain = key; // the length of the header in the table stream
    const opened = cipher = openRc4(table.subarray(0, plain), password);
    decrypt = (stream) => opened.stream(stream, 512);
  }
  const opened = decrypt(main), openedTable = table === main ? opened : decrypt(table);
  opened.set(main.subarray(0, WORD_HEADER));
  if (table !== main) openedTable.set(table.subarray(0, plain));
  return { main: opened, table: openedTable, ...(data && { data: decrypt(data) }), ...(cipher && { cipher }) };
}
