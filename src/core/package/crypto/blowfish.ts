// Blowfish in cipher feedback mode, which is how OpenDocument files were encrypted until version 1.2. The cipher starts
// from the first 33344 bits of pi behind the point, computed here, and has itself stir the key into them.

const ROUNDS = 16, WORDS = ROUNDS + 2 + 4 * 256;

let digits: Uint32Array | undefined;

// By Machin's formula: pi = 16 arctan 1/5 - 4 arctan 1/239.
function piDigits(): Uint32Array {
  const bits = BigInt(WORDS * 32 + 64);
  const arctan = (inverse: bigint): bigint => {
    let power = (1n << bits) / inverse, sum = 0n;
    for (let n = 1n; power; n += 2n, power /= inverse * inverse) sum += n % 4n === 1n ? power / n : -(power / n);
    return sum;
  };
  const text = (((16n * arctan(5n) - 4n * arctan(239n)) >> 64n) & ((1n << BigInt(WORDS * 32)) - 1n)).toString(16).padStart(WORDS * 8, '0');
  return Uint32Array.from({ length: WORDS }, (_, i) => parseInt(text.slice(i * 8, i * 8 + 8), 16));
}

export function decryptBlowfish(key: Uint8Array, iv: Uint8Array, data: Uint8Array): Uint8Array<ArrayBuffer> {
  return feedback(key, iv, data, false);
}
export function encryptBlowfish(key: Uint8Array, iv: Uint8Array, data: Uint8Array): Uint8Array<ArrayBuffer> {
  return feedback(key, iv, data, true);
}

// Each 8 bytes are mixed with what the cipher makes of the encrypted ones before.
function feedback(key: Uint8Array, iv: Uint8Array, data: Uint8Array, encrypt: boolean): Uint8Array<ArrayBuffer> {
  const words = keySchedule(key), out = new Uint8Array(data.length), encrypted = encrypt ? out : data;
  const pair = new Uint32Array(2), register = new DataView(new ArrayBuffer(8));
  for (let i = 0; i < 8; i++) register.setUint8(i, iv[i] ?? 0);
  for (let at = 0; at < data.length; at += 8) {
    pair[0] = register.getUint32(0);
    pair[1] = register.getUint32(4);
    encipher(words, pair);
    for (let i = 0; i < 8 && at + i < data.length; i++) {
      out[at + i] = data[at + i]! ^ (pair[i >> 2]! >>> (24 - (i & 3) * 8));
      register.setUint8(i, encrypted[at + i]!);
    }
  }
  return out;
}

function keySchedule(key: Uint8Array): Uint32Array {
  const words = (digits ??= piDigits()).slice();
  for (let i = 0; i < ROUNDS + 2; i++) {
    for (let j = 0; j < 4; j++) words[i]! ^= key[(i * 4 + j) % key.length]! << (24 - j * 8);
  }
  const pair = new Uint32Array(2);
  for (let i = 0; i < WORDS; i += 2) {
    encipher(words, pair);
    words.set(pair, i);
  }
  return words;
}

// The round keys are the first words, the four boxes the rest.
function encipher(words: Uint32Array, pair: Uint32Array): void {
  const box = ROUNDS + 2;
  let left = pair[0]!, right = pair[1]!;
  for (let round = 0; round < ROUNDS; round++) {
    left ^= words[round]!;
    right ^= ((words[box + (left >>> 24)]! + words[box + 256 + ((left >>> 16) & 255)]!) ^ words[box + 512 + ((left >>> 8) & 255)]!) + words[box + 768 + (left & 255)]!;
    [left, right] = [right, left];
  }
  pair[0] = right ^ words[ROUNDS + 1]!;
  pair[1] = left ^ words[ROUNDS]!;
}
