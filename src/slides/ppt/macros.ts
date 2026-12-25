// Macros: a compound file of its own, kept as it is (VbaProjectStg, MS-PPT 2.10.40). A .pptm has the very same as a part,
// and so the macros are kept as that part would be, for either format to take.
import type { KeptPart, OfficeDocument, Warning } from '../../core/document/document.ts';
import { isCfb } from '../../core/package/cfb.ts';
import { findRecord, records, type OleRecord } from '../../core/ole/records.ts';
import type { PptFile } from './file.ts';
import { T } from './names.ts';
import { readStorage } from './objects.ts';

const PART = '/ppt/vbaProject.bin', TYPE = 'application/vnd.ms-office.vbaProject';
const FROM: KeptPart['from'] = { source: '/ppt/presentation.xml', id: 'rIdMacros', type: 'vbaProject', uri: 'http://schemas.microsoft.com/office/2006/relationships/vbaProject' };

export const macrosOf = (kept: OfficeDocument['kept']): Uint8Array | undefined => Object.values(kept?.parts ?? {}).find(({ type, data }) => type === TYPE && isCfb(data))?.data;


export function keepMacros(info: readonly OleRecord[], file: PptFile, warn: (warning: Warning) => void): OfficeDocument['kept'] {
  const container = findRecord(info, T.VbaInfo), atom = container && findRecord(records(container), T.VbaInfoAtom);
  if (!atom || atom.data.length < 8) return undefined;
  const view = new DataView(atom.data.buffer, atom.data.byteOffset), id = view.getUint32(0, true), has = view.getUint32(4, true) !== 0;
  if (!has || !id) return undefined;
  try {
    const data = readStorage(file.part(id, T.ExOleObjStg));
    return data?.length ? { format: 'ppt', parts: { [PART]: { type: TYPE, data: data.slice(), from: FROM } } } : undefined;
  } catch (error) {
    if (!(error instanceof Error)) throw error;
    warn({ message: `The macros could not be read: ${error.message}` });
    return undefined;
  }
}
