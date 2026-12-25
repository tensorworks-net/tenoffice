// OOXML files with a password (MS-OFFCRYPTO 2.3.4): the package is encrypted as a whole, and is a stream in a compound
// file, beside one that says how. There are two ways: "standard", of Office 2007, and "agile", of Office 2010 and later,
// which describes itself in XML. In both the password goes through a hash many times over, to make guessing it slow.
import { DocumentError } from '../../error.ts';
import { fromBase64, toBase64 } from '../../base64.ts';
import { CfbError, readStream, writeCfb, type CfbSource, type CfbStorage } from '../cfb.ts';
import { child, elements, parseXml, writeXml, xml, type XmlElement } from '../xml.ts';
import { Aes } from './aes.ts';
import { hashes, sha1, type Hash, type HashName } from './hash.ts';
import { concat, EXCEL_DEFAULT, random, same, uint32, unknownWay, unlock, utf16, wrongPassword } from './password.ts';

const INFO = 'EncryptionInfo', PACKAGE = 'EncryptedPackage';

// The package inside.
export function decryptOoxml(file: CfbStorage, password?: string): Uint8Array<ArrayBuffer> {
  const info = readStream(file, INFO), data = readStream(file, PACKAGE);
  if (!info || info.length < 8 || !data || data.length < 8) throw new CfbError('The encrypted package is damaged');
  const view = new DataView(info.buffer), major = view.getUint16(0, true), minor = view.getUint16(2, true);
  const size = Number(new DataView(data.buffer).getBigUint64(0, true)), body = data.subarray(8);
  let content: Uint8Array<ArrayBuffer>;
  if (major === 4 && minor === 4) content = decryptAgile(parseXml(info.subarray(8)), body, password);
  else if (minor === 2 && major >= 2 && major <= 4) content = decryptStandard(info, body, password);
  else throw unknownWay(`${major}.${minor}`);
  return content.length > size ? content.slice(0, size) : content;
}

// ---- agile ----

const SEGMENT = 4096;                                          // each with an initialization vector of its own
const MOST_SPINS = 10_000_000;                                 // the limit in the specification
const MOST_SPINS_UNASKED = 1_000_000;                          // more takes many seconds: not without a password to try
const FOR = {                                                  // what goes into the hash to make a key for each purpose
  verifier: [0xfe, 0xa7, 0xd2, 0x76, 0x3b, 0x4b, 0x9e, 0x79],
  verifierHash: [0xd7, 0xaa, 0x0f, 0x6d, 0x30, 0x61, 0x34, 0x4e],
  key: [0x14, 0x6e, 0x0b, 0xe7, 0xab, 0xac, 0xd0, 0xd6],
  hmacKey: [0x5f, 0xb2, 0xad, 0x01, 0x0c, 0xb9, 0xe1, 0xf6],
  hmac: [0xa0, 0x67, 0x7f, 0x02, 0xb2, 0x2c, 0x84, 0x33],
} as const;

interface AgileCipher {
  readonly hash: Hash;
  readonly salt: Uint8Array;
  readonly keySize: number;
}

function readCipher(element: XmlElement): AgileCipher {
  const { cipherAlgorithm, cipherChaining, hashAlgorithm = '', keyBits, saltValue = '' } = element.attributes;
  const hashName = hashAlgorithm.replace('-', ''), keySize = Number(keyBits) / 8;
  const hash = Object.hasOwn(hashes, hashName) ? hashes[hashName as HashName] : undefined;
  if (!hash || cipherAlgorithm !== 'AES' || cipherChaining !== 'ChainingModeCBC' || ![16, 24, 32].includes(keySize)) {
    throw unknownWay(`${cipherAlgorithm} ${keyBits}, ${cipherChaining}, ${hashAlgorithm}`);
  }
  return { hash, salt: fromBase64(saltValue), keySize };
}

const fit = (data: Uint8Array, length: number): Uint8Array<ArrayBuffer> => {
  const out = new Uint8Array(length).fill(0x36);
  out.set(data.subarray(0, length));
  return out;
};
const padded = (data: Uint8Array): Uint8Array => (data.length % 16 ? concat(data, new Uint8Array(16 - (data.length % 16))) : data);

// The hash of the password, hashed again and again with a number that counts up.
function spin(hash: Hash, salt: Uint8Array, password: string, times: number): Uint8Array {
  const first = hash(concat(salt, utf16(password)));
  const round = concat(new Uint8Array(4), first), counter = new DataView(round.buffer);
  for (let i = 0; i < times; i++) {
    counter.setUint32(0, i, true);
    round.set(hash(round), 4);
  }
  return round.subarray(4);
}

function decryptAgile(info: XmlElement, body: Uint8Array, password?: string): Uint8Array<ArrayBuffer> {
  const keyData = child(info, 'enc:keyData');
  const encryptor = [...elements(child(info, 'enc:keyEncryptors'))].map((each) => child(each, 'encp:encryptedKey')).find(Boolean);
  if (!keyData) throw new CfbError('The description of the encryption is damaged');
  if (!encryptor) throw new DocumentError('unsupported', 'The file is encrypted with a certificate, not with a password');
  const { hash, salt, keySize } = readCipher(encryptor);
  const { encryptedVerifierHashInput = '', encryptedVerifierHashValue = '', encryptedKeyValue = '', spinCount } = encryptor.attributes;
  const spins = Number(spinCount);
  if (!(spins >= 0 && spins <= MOST_SPINS)) throw new CfbError('The description of the encryption is damaged');
  if (password === undefined && spins > MOST_SPINS_UNASKED) throw wrongPassword(password);

  const key = unlock(password, [EXCEL_DEFAULT], (candidate) => {
    const spun = spin(hash, salt, candidate, spins);
    const open = (purpose: readonly number[], value: string): Uint8Array =>
      new Aes(fit(hash(concat(spun, Uint8Array.from(purpose))), keySize)).decryptChain(fromBase64(value), fit(salt, 16));
    const verifier = hash(open(FOR.verifier, encryptedVerifierHashInput).subarray(0, Number(encryptor.attributes['saltSize']) || 16));
    return same(open(FOR.verifierHash, encryptedVerifierHashValue).subarray(0, verifier.length), verifier) ? open(FOR.key, encryptedKeyValue) : undefined;
  });
  const data = readCipher(keyData), aes = new Aes(fit(key, data.keySize));
  return inSegments(body, aes.decryptChain, data);
}

function inSegments(data: Uint8Array, run: (segment: Uint8Array, iv: Uint8Array) => Uint8Array, { hash, salt }: AgileCipher): Uint8Array<ArrayBuffer> {
  const out = new Uint8Array(data.length - (data.length % 16));
  for (let i = 0; i * SEGMENT < out.length; i++) {
    out.set(run(data.subarray(i * SEGMENT, Math.min((i + 1) * SEGMENT, out.length)), fit(hash(concat(salt, uint32(i))), 16)), i * SEGMENT);
  }
  return out;
}

function hmac(hash: Hash, key: Uint8Array, data: Uint8Array): Uint8Array {
  const block = new Uint8Array(hash === hashes.SHA512 || hash === hashes.SHA384 ? 128 : 64);
  block.set(key.length > block.length ? hash(key) : key);
  return hash(concat(block.map((byte) => byte ^ 0x5c), hash(concat(block.map((byte) => byte ^ 0x36), data))));
}

function encryptAgile(content: Uint8Array, password: string): { info: Uint8Array; body: Uint8Array } {
  const hash = hashes.SHA512, spins = 100_000, keySize = 32, salt = random(16), key = random(keySize);
  const common = {
    saltSize: 16, blockSize: 16, keyBits: keySize * 8, hashSize: 64, cipherAlgorithm: 'AES', cipherChaining: 'ChainingModeCBC', hashAlgorithm: 'SHA512',
  };
  const spun = spin(hash, salt, password, spins);
  const seal = (purpose: readonly number[], value: Uint8Array): string =>
    toBase64(new Aes(fit(hash(concat(spun, Uint8Array.from(purpose))), keySize)).encryptChain(padded(value), salt));
  const verifier = random(16);

  const cipher = { hash, salt: random(16), keySize }, aes = new Aes(key);
  const body = inSegments(padded(content), aes.encryptChain, cipher);
  const hmacKey = random(64);
  const sealData = (purpose: readonly number[], value: Uint8Array): string =>
    toBase64(aes.encryptChain(value, fit(hash(concat(cipher.salt, Uint8Array.from(purpose))), 16)));
  const root = xml('enc:encryption', null,
    xml('enc:keyData', { ...common, saltValue: toBase64(cipher.salt) }),
    xml('enc:dataIntegrity', {
      encryptedHmacKey: sealData(FOR.hmacKey, hmacKey),
      encryptedHmacValue: sealData(FOR.hmac, hmac(hash, hmacKey, concat(sizeOf(content), body))),
    }),
    xml('enc:keyEncryptors', null, xml('enc:keyEncryptor', { uri: 'http://schemas.microsoft.com/office/2006/keyEncryptor/password' }, xml('encp:encryptedKey', {
      spinCount: spins, ...common, saltValue: toBase64(salt),
      encryptedVerifierHashInput: seal(FOR.verifier, verifier),
      encryptedVerifierHashValue: seal(FOR.verifierHash, hash(verifier)),
      encryptedKeyValue: seal(FOR.key, key),
    }))));
  return { info: concat(Uint8Array.of(4, 0, 4, 0, 0x40, 0, 0, 0), new TextEncoder().encode(writeXml(root, { prefix: 'enc' }))), body };
}

// ---- standard ----

const STANDARD_SPINS = 50_000;
const AES_ALGORITHMS: Readonly<Record<number, number>> = { 0x660e: 16, 0x660f: 24, 0x6610: 32 }; // the length of the key

function standardKey(password: string, salt: Uint8Array, keySize: number): Uint8Array {
  const last = sha1(concat(spin(sha1, salt, password, STANDARD_SPINS), uint32(0)));
  const derive = (fill: number): Uint8Array => sha1(new Uint8Array(64).fill(fill).map((byte, i) => byte ^ (last[i] ?? 0)));
  return concat(derive(0x36), derive(0x5c)).subarray(0, keySize);
}

function decryptStandard(info: Uint8Array<ArrayBuffer>, body: Uint8Array, password?: string): Uint8Array<ArrayBuffer> {
  const view = new DataView(info.buffer);
  const headerSize = info.length >= 32 ? view.getUint32(8, true) : NaN, verifierAt = 12 + headerSize;
  if (!(verifierAt + 72 <= info.length)) throw new CfbError('The description of the encryption is damaged');
  const algorithm = view.getUint32(20, true), keySize = AES_ALGORITHMS[algorithm];
  if (!keySize) throw unknownWay(`0x${algorithm.toString(16)}`);
  const part = (at: number, length: number): Uint8Array => info.subarray(verifierAt + at, verifierAt + at + length);
  const salt = part(4, 16), verifier = part(20, 16), verifierHash = part(40, 32);
  const aes = unlock(password, [EXCEL_DEFAULT], (candidate) => {
    const cipher = new Aes(standardKey(candidate, salt, keySize));
    return same(sha1(cipher.decrypt(verifier)), cipher.decrypt(verifierHash).subarray(0, 20)) ? cipher : undefined;
  });
  return aes.decrypt(body);
}

function encryptStandard(content: Uint8Array, password: string): { info: Uint8Array; body: Uint8Array } {
  const salt = random(16), verifier = random(16), aes = new Aes(standardKey(password, salt, 16));
  const header = concat(...[0x24, 0, 0x660e, 0x8004, 128, 0x18, 0, 0].map(uint32), utf16('Microsoft Enhanced RSA and AES Cryptographic Provider\0'));
  return {
    info: concat(Uint8Array.of(4, 0, 2, 0), uint32(0x24), uint32(header.length), header,
      uint32(16), salt, aes.encrypt(verifier), uint32(20), aes.encrypt(padded(sha1(verifier)))),
    body: aes.encrypt(padded(content)),
  };
}

// ---- the compound file ----

function sizeOf(content: Uint8Array): Uint8Array {
  const out = new Uint8Array(8);
  new DataView(out.buffer).setBigUint64(0, BigInt(content.length), true);
  return out;
}

// A compound file that holds the package. Only something as old as Office 2007 needs the `standard` way.
export function encryptOoxml(content: Uint8Array, password: string, way: 'agile' | 'standard' = 'agile'): Uint8Array<ArrayBuffer> {
  const { info, body } = way === 'agile' ? encryptAgile(content, password) : encryptStandard(content, password);
  return writeCfb({ entries: [['\x06DataSpaces', dataSpaces()], [INFO, info], [PACKAGE, concat(sizeOf(content), body)]] });
}

// What says that the one stream is transformed by encryption (MS-OFFCRYPTO 2.1). It never varies.
function dataSpaces(): CfbSource {
  const text = (value: string): Uint8Array => { // with its length before it, filled up to four bytes
    const encoded = utf16(value);
    return concat(uint32(encoded.length), encoded, new Uint8Array(encoded.length % 4));
  };
  const versions = concat(uint32(1), uint32(1), uint32(1)); // to read, to update, of the writer: 1.0
  const entry = concat(uint32(1), uint32(0), text(PACKAGE), text('StrongEncryptionDataSpace'));
  const id = text('{FF9A3F03-56EF-4613-BDD5-5A41C1D07246}');
  return {
    entries: [
      ['Version', concat(text('Microsoft.Container.DataSpaces'), versions)],
      ['DataSpaceMap', concat(uint32(8), uint32(1), uint32(entry.length + 4), entry)],
      ['DataSpaceInfo', { entries: [['StrongEncryptionDataSpace', concat(uint32(8), uint32(1), text('StrongEncryptionTransform'))]] }],
      ['TransformInfo', { entries: [['StrongEncryptionTransform', { entries: [
        ['\x06Primary', concat(uint32(8 + id.length), uint32(1), id, text('Microsoft.Container.EncryptionTransform'), versions,
          uint32(0), uint32(0), uint32(0), uint32(4))],
      ] }]] }],
    ],
  };
}
