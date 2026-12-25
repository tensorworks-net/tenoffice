// From bytes to a workbook. A file with a password has been unlocked before (index.ts).
import type { ReadOptions } from '../../core/document/document.ts';
import { Package } from '../../core/package/opc.ts';
import type { Workbook } from '../model.ts';
import { readPackage } from './read.ts';

export const read = (data: Uint8Array, options: ReadOptions = {}): Workbook => readPackage(Package.read(data), options);
