// {\*\passwordhash …}: how the password is checked that lifts the protection of a document. The specification shows only an
// example. It is a head of ten numbers, two of which are places in memory that once were, then the hash and its salt. In our
// model it stands as Word's XML has it.
import { fromBase64, toBase64 } from '../../core/base64.ts';
import { entryOf } from '../../core/entries.ts';
import { bytes, concat } from '../../core/ole/records.ts';

const HEAD = 40, HASHES = 0x8000;
const RSA_FULL = 1, RSA_AES = 24, SHA1 = 4;
const NAMES: Readonly<Record<string, number>> = { MD5: 3, 'SHA-1': 4, 'SHA-256': 12, 'SHA-384': 13, 'SHA-512': 14 };

export function readHash(data: Uint8Array): string | undefined {
  if (data.length < HEAD) return undefined;
  const view = new DataView(data.buffer, data.byteOffset), [provider, algorithm, rounds, hashSize, saltSize] = [8, 12, 16, 20, 24].map((at) => view.getUint32(at, true)) as [number, number, number, number, number];
  if (!hashSize || HEAD + hashSize + saltSize > data.length) return undefined;
  const hash = data.subarray(HEAD, HEAD + hashSize), salt = data.subarray(HEAD + hashSize, HEAD + hashSize + saltSize);
  return `<w:documentProtection w:cryptProviderType="${provider === RSA_AES ? 'rsaAES' : 'rsaFull'}" w:cryptAlgorithmClass="hash" w:cryptAlgorithmType="typeAny" w:cryptAlgorithmSid="${algorithm & 0xfff}"`
    + ` w:cryptSpinCount="${rounds}" w:hash="${toBase64(hash)}" w:salt="${toBase64(salt)}"/>`;
}

export function writeHash(xml: string): Uint8Array | undefined {
  const said = (...names: string[]): string | undefined => names.map((name) => new RegExp(` w:${name}="([^"]*)"`).exec(xml)?.[1]).find((value) => value !== undefined);
  const hash = fromBase64(said('hash', 'hashValue') ?? ''), salt = fromBase64(said('salt', 'saltValue') ?? ''), algorithm = Number(said('cryptAlgorithmSid') ?? entryOf(NAMES, said('algorithmName') ?? 'SHA-1'));
  if (!hash.length || !algorithm) return undefined;
  const size = HEAD + hash.length + salt.length, provider = algorithm > SHA1 ? RSA_AES : RSA_FULL;
  return concat([bytes('u4', 1, size, provider, HASHES | algorithm, Number(said('cryptSpinCount', 'spinCount') ?? 0), hash.length, salt.length, 0, 0, 0), hash, salt]);
}
