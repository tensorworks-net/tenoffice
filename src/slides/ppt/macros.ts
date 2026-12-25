// Macros: a compound file of its own, kept as it is (VbaProjectStg, MS-PPT 2.10.40).
import type { OfficeDocument, Warning } from '../../core/document/document.ts';
import { findRecord, records, type OleRecord } from '../../core/ole/records.ts';
import type { PptFile } from './file.ts';
import { T } from './names.ts';
import { readStorage } from './objects.ts';

export const VBA_PART = '/vbaProject.bin', VBA_TYPE = 'application/vnd.ms-office.vbaProject';

export function keepMacros(info: readonly OleRecord[], file: PptFile, warn: (warning: Warning) => void): OfficeDocument['kept'] {
  const container = findRecord(info, T.VbaInfo), atom = container && findRecord(records(container), T.VbaInfoAtom);
  if (!atom || atom.data.length < 8) return undefined;
  const view = new DataView(atom.data.buffer, atom.data.byteOffset), id = view.getUint32(0, true), has = view.getUint32(4, true) !== 0;
  if (!has || !id) return undefined;
  try {
    const data = readStorage(file.part(id, T.ExOleObjStg));
    return data?.length ? { format: 'ppt', parts: { [VBA_PART]: { type: VBA_TYPE, data: data.slice() } } } : undefined;
  } catch (error) {
    if (!(error instanceof Error)) throw error;
    warn({ message: `The macros could not be read: ${error.message}` });
    return undefined;
  }
}
