// From a workbook to bytes. The parts are made as for an xlsx, and a target turns them into records.
import type { WriteOptions } from '../../../core/document/document.ts';
import type { Workbook } from '../../model.ts';
import { writePackage } from '../../xlsx/write.ts';
import { binaryTarget } from './target.ts';

const WORKBOOK = 'application/vnd.ms-excel.sheet.binary.macroEnabled.main';

export function write(workbook: Workbook, { onWarning }: Pick<WriteOptions, 'onWarning'> = {}): Uint8Array<ArrayBuffer> {
  return writePackage(workbook, { type: WORKBOOK, macros: true, onWarning }, binaryTarget(workbook, onWarning ?? (() => {})))
    .write();
}
