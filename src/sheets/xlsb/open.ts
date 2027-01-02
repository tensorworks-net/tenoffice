// From bytes to a workbook. A file with a password has been unlocked before (index.ts).
import type { ReadOptions } from '../../core/document/document.ts';
import { Package } from '../../core/package/opc.ts';
import type { Workbook } from '../model.ts';
import { withPivotsLeft } from '../xlsx/pivots-left.ts';
import { readPackage } from '../xlsx/read.ts';
import { binarySource } from './read/source.ts';

export async function read(data: Uint8Array, options: ReadOptions = {}): Promise<Workbook> {
  return withPivotsLeft(await readPackage(Package.read(data, options), options, binarySource(options.onWarning ?? (() => {}))));
}
