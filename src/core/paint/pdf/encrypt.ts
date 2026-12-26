// A PDF that asks for a password, or that says what may be done with it (ISO 32000-2, 7.6): AES with keys of 256 bits, the only
// way that PDF 2.0 still has. Readers know it since 2008. What may not be done is a request to them: whoever can open the file
// has all that is in it.
import { concat } from '../../package/bytes.ts';
import { Aes } from '../../package/crypto/aes.ts';
import { sha256, sha384, sha512 } from '../../package/crypto/hash.ts';
import { random } from '../../package/crypto/password.ts';
import { name, type PdfDictionary, raw } from './file.ts';

export interface Permissions {
  readonly password?: string;              // with which everything may be done. Absent: nobody has it
  readonly print?: boolean | 'draft';      // 'draft': only coarsely. Default true
  readonly change?: 'nothing' | 'pages' | 'fields' | 'comments' | 'all'; // put pages in and take them out; fill in forms; that and add comments. Default 'all'
  readonly copy?: boolean;                 // text and pictures. Default true. Programs that read aloud always may
}

export interface Cipher {
  readonly dictionary: PdfDictionary;
  encrypt(data: Uint8Array): Uint8Array;
}

// By their places in the number (table 22). The reserved ones are set, but for the first two.
const PRINT = 1 << 2, CHANGE = 1 << 3, COPY = 1 << 4, COMMENT = 1 << 5, FILL = 1 << 8, ASSEMBLE = 1 << 10, PRINT_WELL = 1 << 11;
const ALL = PRINT | CHANGE | COPY | COMMENT | FILL | ASSEMBLE | PRINT_WELL;
const CHANGES = { nothing: 0, pages: ASSEMBLE, fields: FILL, comments: FILL | COMMENT, all: CHANGE | COMMENT | FILL | ASSEMBLE };

const allowed = ({ print = true, change = 'all', copy = true }: Permissions): number =>
  (~3 & ~ALL) | (print ? PRINT : 0) | (print === true ? PRINT_WELL : 0) | CHANGES[change] | (copy ? COPY : 0);

const LONGEST = 127, NOTHING = new Uint8Array(), ZERO = new Uint8Array(16);

export function newCipher(password: string, permissions: Permissions = {}): Cipher {
  const key = random(32), rights = allowed(permissions), aes = new Aes(key);
  // What tells the right password, and the key of the file locked with it.
  const lock = (password: Uint8Array, more: Uint8Array): readonly [check: Uint8Array, key: Uint8Array] => {
    const salt = random(16), first = salt.subarray(0, 8), second = salt.subarray(8);
    return [concat([stirred(password, first, more), salt]), new Aes(stirred(password, second, more)).encryptChain(key, ZERO)];
  };
  const [user, userKey] = lock(bytesOf(password), NOTHING);
  const [owner, ownerKey] = lock(permissions.password === undefined ? random(32) : bytesOf(permissions.password), user);
  const said = concat([new Uint8Array(Int32Array.of(rights, -1).buffer), Uint8Array.from('Tadb', (letter) => letter.charCodeAt(0)), random(4)]);
  return {
    dictionary: {
      Filter: name('Standard'), V: 5, R: 6, Length: 256, P: rights, U: hex(user), UE: hex(userKey), O: hex(owner), OE: hex(ownerKey), Perms: hex(aes.encrypt(said)),
      CF: { StdCF: { CFM: name('AESV3'), AuthEvent: name('DocOpen'), Length: 32 } }, StmF: name('StdCF'), StrF: name('StdCF'),
    },
    encrypt(data) {
      const start = random(16), missing = 16 - (data.length % 16), padded = new Uint8Array(data.length + missing).fill(missing);
      padded.set(data);
      return concat([start, aes.encryptChain(padded, start)]);
    },
  };
}

const hex = (data: Uint8Array) => raw(`<${Array.from(data, (byte) => byte.toString(16).padStart(2, '0')).join('')}>`);
const bytesOf = (password: string): Uint8Array => new TextEncoder().encode(password.normalize('NFKC')).subarray(0, LONGEST);

// Algorithm 2.B, which takes long so that passwords cannot be tried quickly.
export function stirred(password: Uint8Array, salt: Uint8Array, more: Uint8Array): Uint8Array {
  let key: Uint8Array = sha256(concat([password, salt, more]));
  for (let round = 1; ; round++) {
    const one = concat([password, key, more]), many = concat(Array.from({ length: 64 }, () => one));
    const mixed = new Aes(key.subarray(0, 16)).encryptChain(many, key.subarray(16, 32));
    const rest = mixed.subarray(0, 16).reduce((sum, byte) => sum + byte, 0) % 3; // of the first 16 bytes as one number, for 256 leaves 1
    key = [sha256, sha384, sha512][rest]!(mixed);
    if (round >= 64 && mixed.at(-1)! <= round - 32) return key.subarray(0, 32);
  }
}
