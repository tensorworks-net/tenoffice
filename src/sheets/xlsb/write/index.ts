// From a workbook to bytes. The parts are made as for an xlsx, and a target turns them into records.
import { withPossibleNames } from '../../possible-names.ts';
import type { WriteOptions } from '../../../core/document/document.ts';
import type { Workbook } from '../../model.ts';
import { findDiagrams, settle } from '../../diagrams.ts';
import { writePackage } from '../../xlsx/write.ts';
import { binaryTarget } from './target.ts';

const WORKBOOK = 'application/vnd.ms-excel.sheet.binary.macroEnabled.main';

export async function write(given: Workbook, { onWarning }: Pick<WriteOptions, 'onWarning'> = {}): Promise<Uint8Array<ArrayBuffer>> {
  const workbook = await settle(await withPossibleNames(given, { onWarning }), { onWarning });
  const file = await writePackage(workbook, { type: WORKBOOK, macros: true, onWarning, diagram: await findDiagrams(workbook) }, binaryTarget(workbook, onWarning ?? (() => {})));
  return file.writeAside();
}
