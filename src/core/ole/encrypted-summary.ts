// The "encrypted summary" stream (MS-OFFCRYPTO 2.3.5.4), in which .doc, .xls and .ppt files with a password have the
// properties of the document, so that a title does not tell what the password is there to hide. `readEncryptedSummary` in
// core/package/crypto/binary.ts is the opposite.
import { DOCUMENT_SUMMARY, writeOleProperties } from '../document/ole-properties.ts';
import type { DocumentProperties } from '../document/document.ts';
import type { Rc4Cipher } from '../package/crypto/binary.ts';
import { bytes, concat, utf16 } from './records.ts';

const HEAD = 8, STREAM = 1;

// Each stream is encrypted as a block of its own; the list of them, and the place of the list, as block 0.
function writeEncryptedSummary(streams: readonly (readonly [name: string, data: Uint8Array])[], cipher: Rc4Cipher): Uint8Array<ArrayBuffer> {
  const written: Uint8Array[] = [], list: Uint8Array[] = [bytes('u4', streams.length)];
  let at = HEAD;
  for (const [block, [name, data]] of streams.entries()) {
    written.push(cipher.block(data, block));
    list.push(bytes('u4 u4 u2 u1 u1 u4', at, data.length, block, name.length, STREAM, 0), utf16(name, true));
    at += data.length;
  }
  const descriptions = concat(list);
  return concat([cipher.block(bytes('u4 u4', at, descriptions.length)), ...written, cipher.block(descriptions)]);
}

// All the streams about the document that a file with a password has: the usual one of them has to be there, with nothing in it.
export const writeHiddenProperties = (
  properties: DocumentProperties, name: string, cipher: Rc4Cipher, macroSignature?: Uint8Array,
): [name: string, data: Uint8Array<ArrayBuffer>][] =>
  [[name, writeEncryptedSummary(writeOleProperties(properties, macroSignature), cipher)], ...writeOleProperties({}).filter(([stream]) => stream === DOCUMENT_SUMMARY)];
