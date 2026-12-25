// From bytes to a workbook. A file with a password is an OLE file with the real one inside, encrypted.
import { DocumentError, type ReadOptions } from '../../core/document/document.ts';
import { isCfb, isEncryptedOoxml, readCfb } from '../../core/package/cfb.ts';
import { decryptOoxml } from '../../core/package/crypto/ooxml.ts';
import { Package } from '../../core/package/opc.ts';
import type { Workbook } from '../model.ts';
import { readPackage } from './read.ts';

export function read(data: Uint8Array, options: ReadOptions = {}): Workbook {
  return readPackage(Package.read(decrypted(data, options.password)), options);
}

export function decrypted(data: Uint8Array, password: string | undefined): Uint8Array {
  if (!isCfb(data)) return data;
  const file = readCfb(data);
  if (!isEncryptedOoxml(file)) throw new DocumentError('unsupported', 'This is an older Excel file, or none');
  return decryptOoxml(file, password);
}
