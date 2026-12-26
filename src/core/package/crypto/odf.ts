// OpenDocument files with a password (OpenDocument 1.4 part 2, 4.8 and 5). Each file in the package is compressed,
// encrypted and stored, and META-INF/manifest.xml says how, for each by itself:
//
//   until 1.1         Blowfish in feedback mode, the key made with PBKDF2 of the SHA-1 of the password
//   since 1.2         AES-256 in chains, PBKDF2 of the SHA-256 of the password
//   LibreOffice 24.8  the whole package once more in a package, with AES-256-GCM and Argon2id
import { fromBase64, toBase64 } from '../../base64.ts';
import { entryOf } from '../../entries.ts';
import { DocumentError } from '../../error.ts';
import { deflate } from '../deflate.ts';
import { Inflater, mostFrom } from '../inflate.ts';
import { Repeats } from '../room.ts';
import { child, elements, isElement, parseXml, writeXml, xml, type XmlElement } from '../xml.ts';
import { isZip, readZip, ZipError, type ZipEntry, type ZipFile } from '../zip.ts';
import { Aes } from './aes.ts';
import { decryptBlowfish } from './blowfish.ts';
import { sha1, sha256, staroffice } from './hash.ts';
import { random, same, unknownWay, wrongPassword } from './password.ts';

const MANIFEST = 'META-INF/manifest.xml', WHOLE = 'encrypted-package';
const AES_CBC = 'http://www.w3.org/2001/04/xmlenc#aes256-cbc', SHA256_START = 'http://www.w3.org/2000/09/xmldsig#sha256';
const SHA256_1K = 'urn:oasis:names:tc:opendocument:xmlns:manifest:1.0#sha256-1k';
const IV_LENGTHS = { 'aes256-cbc': 16, 'aes256-gcm': 12, blowfish: 8 };
const CHECKED = 1024;                      // so much of the compressed data goes into the checksum

// How much work the keys of a file may be, in rounds of PBKDF2, of which there are 100,000 for each of its parts in what
// LibreOffice has written. A kilobyte of Argon2 takes as long as some hundred of them; there are 200,000 of these in a file.
const MOST_WORK = 100_000_000, KILOBYTE = 100;

interface Encrypted {
  readonly name: string;
  readonly size: number;
  readonly algorithm: 'aes256-cbc' | 'aes256-gcm' | 'blowfish';
  readonly iv: Uint8Array;
  readonly derivation: XmlElement;
  readonly start: 'sha1' | 'sha256';
  readonly checksum: Uint8Array | undefined;
  readonly checksumType: 'sha1' | 'sha256';
}

// The entries of the package in the clear: the same ones if it has no password.
export async function decryptOdf(entries: ReadonlyMap<string, ZipEntry>, password?: string): Promise<ReadonlyMap<string, ZipEntry>> {
  const manifest = entries.get(MANIFEST);
  const encrypted = manifest ? [...elements(parseXml(manifest.read()), 'manifest:file-entry')].flatMap(readEntry) : [];
  if (!encrypted.length) return entries;
  if (password === undefined) throw wrongPassword(undefined);

  const attempts = encrypted.some(({ start }) => start === 'sha1') ? [sha1, staroffice] : [sha1];
  const derivations = new Map(encrypted.map(({ derivation: { attributes }, start }) => [idOf(attributes, start), derivationOf(attributes)]));
  if ([...derivations.values()].reduce((sum, { work }) => sum + work, 0) > MOST_WORK) throw new DocumentError('unsupported', 'The password would take too long to try');

  // What the parts come to, all together: no more than if they had not been encrypted.
  const repeats = new Repeats();
  let packed = 0, unpacked = 0;
  const unpack = (data: Uint8Array, size: number, counted = 0): Uint8Array<ArrayBuffer> => {
    const result = new Inflater(data, 0, size, mostFrom(packed) - unpacked + counted).run();
    unpacked += Math.max(0, result.length - counted);
    return result;
  };
  for (const first of attempts) {
    const keyOf = keyMaker(password, first, derivations);
    const opened = new Map(entries);
    let right = false;
    for (const each of encrypted) {
      const entry = entries.get(each.name);
      if (!entry) continue;
      const key = await keyOf(each), data = entry.read();
      packed += data.length;
      if (each.algorithm === 'aes256-gcm') {
        const content = await decryptGcm(key, each.iv, data);
        if (!content) break;
        const plain = isZip(content) ? content : unpack(content, each.size);
        if (each.name === WHOLE) return readZip(plain);
        opened.set(each.name, { name: each.name, size: plain.length, read: () => plain });
        right = true;
        continue;
      }
      const decrypt = (part: Uint8Array): Uint8Array =>
        (each.algorithm === 'blowfish' ? decryptBlowfish(key, each.iv, part) : new Aes(key).decryptChain(part, each.iv));
      right ||= matches(each, decrypt, data);
      let counted = 0;
      const read = (): Uint8Array<ArrayBuffer> => {
        const result = unpack(decrypt(data), each.size, counted);
        repeats.count(result.length, counted > 0);
        counted = Math.max(counted, result.length);
        return result;
      };
      opened.set(each.name, { name: each.name, size: each.size, read });
    }
    if (right) return opened;
  }
  throw wrongPassword(password);
}

function readEntry(entry: XmlElement): Encrypted[] {
  const data = child(entry, 'manifest:encryption-data');
  if (!data) return [];
  const algorithm = child(data, 'manifest:algorithm'), derivation = child(data, 'manifest:key-derivation');
  const algorithmName = algorithm?.attributes['manifest:algorithm-name'] ?? '';
  const known = (['aes256-cbc', 'aes256-gcm', 'blowfish'] as const).find((name) => algorithmName.toLowerCase().includes(name));
  const derivationName = derivation?.attributes['manifest:key-derivation-name'] ?? '';
  if (derivationName === 'PGP') throw new DocumentError('unsupported', 'The file is encrypted with an OpenPGP key, not with a password');
  if (!known || !derivation) throw unknownWay(`${algorithmName}, ${derivationName}`);
  const iv = fromBase64(algorithm?.attributes['manifest:initialisation-vector'] ?? '');
  if (iv.length !== IV_LENGTHS[known]) throw new ZipError('The description of the encryption is damaged');
  const hash = (name: string | undefined): 'sha1' | 'sha256' => (name?.toLowerCase().includes('sha256') ? 'sha256' : 'sha1');
  const checksum = data.attributes['manifest:checksum'];
  return [{
    name: entry.attributes['manifest:full-path'] ?? '',
    size: Number(entry.attributes['manifest:size']) || 0,
    algorithm: known,
    iv,
    derivation,
    start: hash(child(data, 'manifest:start-key-generation')?.attributes['manifest:start-key-generation-name']),
    checksum: checksum ? fromBase64(checksum) : undefined,
    checksumType: hash(data.attributes['manifest:checksum-type']),
  }];
}

// Whether the checksum is that of the compressed data. With AES a last block of padding follows the data.
function matches({ algorithm, checksum, checksumType }: Encrypted, decrypt: (part: Uint8Array) => Uint8Array, data: Uint8Array): boolean {
  if (!checksum) return false;
  let start = decrypt(data.length <= CHECKED + 16 ? data : data.subarray(0, CHECKED));
  if (algorithm === 'aes256-cbc' && data.length <= CHECKED + 16) start = start.subarray(0, Math.max(0, start.length - (start.at(-1) ?? 0)));
  start = start.subarray(0, CHECKED);
  return (checksumType === 'sha256' ? [sha256] : [sha1, staroffice]).some((hash) => same(hash(start), checksum));
}

// Keys are slow to make on purpose, so entries with the same salt share one.
function keyMaker(password: string, first: typeof sha1, derivations: ReadonlyMap<string, Derivation>): (entry: Encrypted) => Promise<Uint8Array<ArrayBuffer>> {
  const made = new Map<string, Promise<Uint8Array<ArrayBuffer>>>();
  const encoded = new TextEncoder().encode(password);
  return ({ derivation: { attributes }, start }) => {
    const id = idOf(attributes, start);
    let key = made.get(id);
    if (!key) made.set(id, key = derivations.get(id)!.derive(start === 'sha256' ? sha256(encoded) : first(encoded)));
    return key;
  };
}
const idOf = (attributes: XmlElement['attributes'], start: Encrypted['start']): string => JSON.stringify([attributes, start]);

interface Derivation { readonly work: number; readonly derive: (start: Uint8Array<ArrayBuffer>) => Promise<Uint8Array<ArrayBuffer>> }

function derivationOf(attributes: XmlElement['attributes']): Derivation {
  const name = attributes['manifest:key-derivation-name'] ?? '', salt = fromBase64(attributes['manifest:salt'] ?? '');
  const number = (key: string, most: number, usual?: number): number => { // the limits are far beyond what is in use
    const value = Number(entryOf(attributes, key) ?? usual);
    if (!(Number.isInteger(value) && value >= 1 && value <= most)) throw unknownWay(`${key} ${entryOf(attributes, key)}`);
    return value;
  };
  const length = number('manifest:key-size', 32, 16);
  if (name === 'PBKDF2') {
    const iterations = number('manifest:iteration-count', 10_000_000);
    return { work: iterations, derive: (start) => pbkdf2(start, salt, iterations, length) };
  }
  if (!name.endsWith('argon2id')) throw unknownWay(`${name}`);
  const memory = number('loext:argon2-memory', 2 ** 18), passes = number('loext:argon2-iterations', 20), lanes = number('loext:argon2-lanes', 64);
  return { work: memory * passes * KILOBYTE, derive: async (start) => (await import('./argon2.ts')).argon2id(start, salt, { memory, passes, lanes, length }) };
}

async function pbkdf2(password: Uint8Array<ArrayBuffer>, salt: Uint8Array<ArrayBuffer>, iterations: number, length: number): Promise<Uint8Array<ArrayBuffer>> {
  const key = await crypto.subtle.importKey('raw', password, 'PBKDF2', false, ['deriveBits']);
  return new Uint8Array(await crypto.subtle.deriveBits({ name: 'PBKDF2', hash: 'SHA-1', salt, iterations }, key, length * 8));
}

// Undefined if the seal behind the data does not fit, which is what a wrong password comes to.
async function decryptGcm(key: Uint8Array<ArrayBuffer>, iv: Uint8Array, data: Uint8Array<ArrayBuffer>): Promise<Uint8Array<ArrayBuffer> | undefined> {
  const start = same(data.subarray(0, iv.length), iv) ? iv.length : 0; // it is before the data once more
  try {
    const imported = await crypto.subtle.importKey('raw', key, 'AES-GCM', false, ['decrypt']);
    return new Uint8Array(await crypto.subtle.decrypt({ name: 'AES-GCM', iv: new Uint8Array(iv) }, imported, data.subarray(start)));
  } catch {
    return undefined;
  }
}

// ---- writing ----

const ITERATIONS = 100_000;

// The files of a package, its manifest among them, encrypted the way of OpenDocument 1.2 and later, which everything
// can read. The manifest and the `mimetype` stay as they are but for what the first has to say about it.
export async function encryptOdf(files: Iterable<ZipFile>, password: string): Promise<ZipFile[]> {
  const all = [...files], salt = random(16), key = await pbkdf2(sha256(new TextEncoder().encode(password)), salt, ITERATIONS, 32);
  const manifest = all.find(({ name }) => name === MANIFEST);
  if (!manifest) throw new ZipError(`There is no ${MANIFEST}`);
  const aes = new Aes(key), described = new Map<string, { size: number; data: XmlElement }>();
  const encrypted = all.map((file): ZipFile => {
    if (file.name === 'mimetype' || file.name.startsWith('META-INF/')) return file;
    const iv = random(16), compressed = deflate(file.data), padding = 16 - (compressed.length % 16);
    const padded = new Uint8Array(compressed.length + padding);
    padded.set(compressed);
    padded[padded.length - 1] = padding;
    described.set(file.name, {
      size: file.data.length,
      data: xml('manifest:encryption-data', { 'manifest:checksum-type': SHA256_1K, 'manifest:checksum': toBase64(sha256(compressed.subarray(0, CHECKED))) },
        xml('manifest:algorithm', { 'manifest:algorithm-name': AES_CBC, 'manifest:initialisation-vector': toBase64(iv) }),
        xml('manifest:start-key-generation', { 'manifest:start-key-generation-name': SHA256_START, 'manifest:key-size': 32 }),
        xml('manifest:key-derivation', {
          'manifest:key-derivation-name': 'PBKDF2', 'manifest:key-size': 32, 'manifest:iteration-count': ITERATIONS, 'manifest:salt': toBase64(salt),
        })),
    });
    return { name: file.name, data: aes.encryptChain(padded, iv), store: true };
  });

  const root = parseXml(manifest.data);
  const children = root.children.map((node) => {
    const about = isElement(node) ? described.get(node.attributes['manifest:full-path'] ?? '') : undefined;
    return isElement(node) && about ? { ...node, attributes: { ...node.attributes, 'manifest:size': String(about.size) }, children: [about.data] } : node;
  });
  const data = new TextEncoder().encode(writeXml({ ...root, children }));
  return encrypted.map((file) => (file.name === MANIFEST ? { name: MANIFEST, data } : file));
}
