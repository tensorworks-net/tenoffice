import { argon2Sync, createCipheriv, createHash } from 'node:crypto';
import { expect, test } from 'vitest';
import { Aes } from './aes.ts';
import { argon2id, blake2b } from './argon2.ts';
import { rc4 } from './binary.ts';
import { decryptBlowfish, encryptBlowfish } from './blowfish.ts';
import { hashes, type HashName } from './hash.ts';

const bytes = (length: number) => Uint8Array.from({ length }, (_, i) => (i * 7 + (i >> 3)) & 255);
const hex = (data: Uint8Array) => Buffer.from(data).toString('hex');

test('hashes, for messages of every length around the size of a block', () => {
  for (const [name, hash] of Object.entries(hashes)) {
    for (const length of [0, 1, 55, 56, 57, 63, 64, 65, 111, 112, 113, 119, 120, 127, 128, 129, 1000]) {
      expect(hex(hash(bytes(length))), `${name} of ${length}`).toBe(createHash(name as HashName).update(bytes(length)).digest('hex'));
    }
  }
});

test('AES, block by block and chained, with keys of all sizes', () => {
  const data = bytes(160), iv = bytes(16);
  for (const size of [16, 24, 32]) {
    const key = bytes(size), aes = new Aes(key);
    const block = createCipheriv(`aes-${size * 8}-ecb`, key, null).setAutoPadding(false), chain = createCipheriv(`aes-${size * 8}-cbc`, key, iv).setAutoPadding(false);
    expect(hex(aes.encrypt(data))).toBe(block.update(data, undefined, 'hex'));
    expect(hex(aes.encryptChain(data, iv))).toBe(chain.update(data, undefined, 'hex'));
    expect(aes.decrypt(aes.encrypt(data))).toEqual(data);
    expect(aes.decryptChain(aes.encryptChain(data, iv), iv)).toEqual(data);
  }
});

test('RC4', () => {
  expect(hex(rc4(Buffer.from('Key'), Buffer.from('Plaintext')))).toBe('bbf316e8d940af0ad3');
});

test('Blowfish: the vectors of its author, and there and back', () => {
  // In feedback mode, zeros encrypt to what the cipher makes of the initialization vector.
  const encrypt = (key: string, block: string) => hex(encryptBlowfish(Buffer.from(key, 'hex'), Buffer.from(block, 'hex'), new Uint8Array(8)));
  expect(encrypt('0000000000000000', '0000000000000000')).toBe('4ef997456198dd78');
  expect(encrypt('0123456789abcdef', '1111111111111111')).toBe('61f9c3802281b096');
  const data = bytes(100);
  expect(decryptBlowfish(bytes(16), bytes(8), encryptBlowfish(bytes(16), bytes(8), data))).toEqual(data);
});

test('BLAKE2b and Argon2id', () => {
  for (const length of [0, 3, 128, 129, 300]) expect(hex(blake2b(bytes(length), 64))).toBe(createHash('blake2b512').update(bytes(length)).digest('hex'));
  for (const [memory, passes, lanes] of [[32, 1, 1], [64, 3, 4], [1024, 2, 2], [4099, 1, 3]] as const) {
    const ours = argon2id(bytes(32), bytes(16), { memory, passes, lanes, length: 32 });
    expect(hex(ours), `${memory} kB`).toBe(argon2Sync('argon2id', { message: bytes(32), nonce: bytes(16), memory, passes, parallelism: lanes, tagLength: 32 }).toString('hex'));
  }
});
