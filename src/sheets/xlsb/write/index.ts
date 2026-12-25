// From a workbook to bytes. The parts are made as for an xlsx, and a target turns them into records.
import type { WriteOptions } from '../../../core/document/document.ts';
import type { Workbook } from '../../model.ts';
import { findDiagrams } from '../../diagrams.ts';
import { writePackage } from '../../xlsx/write.ts';
import { binaryTarget } from './target.ts';

const WORKBOOK = 'application/vnd.ms-excel.sheet.binary.macroEnabled.main';

export async function write(workbook: Workbook, { onWarning }: Pick<WriteOptions, 'onWarning'> = {}): Promise<Uint8Array<ArrayBuffer>> {
  return writePackage(workbook, { type: WORKBOOK, macros: true, onWarning, diagram: await findDiagrams(workbook) }, binaryTarget(workbook, onWarning ?? (() => {})))
    .write();
}
