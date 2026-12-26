// Macros are a storage beside the workbook. In an xlsm or xlsb the very same is a compound file of its own, and it is kept
// as that part would be, for each of the three formats to take.
import type { KeptPart, OfficeDocument } from '../../core/document/document.ts';
import { findStorage, isCfb, writeCfb, type CfbStorage } from '../../core/package/cfb.ts';
import { attribute, child, serialize, xml } from '../../core/package/xml.ts';
import { parseExtra } from '../xlsx/extra.ts';

export const PROJECT = '_VBA_PROJECT_CUR', MACROS = 'application/vnd.ms-office.vbaProject';
const PART = '/xl/vbaProject.bin';
const FROM: KeptPart['from'] = {
  source: '/xl/workbook.xml', id: 'rIdMacros', type: 'vbaProject',
  uri: 'http://schemas.microsoft.com/office/2006/relationships/vbaProject',
};

export function* keptMacros(root: CfbStorage | undefined): Generator<[path: string, part: KeptPart]> {
  const project = root && findStorage(root, PROJECT);
  if (project) yield [PART, { type: MACROS, data: writeCfb(project), from: FROM }];
}

export const macrosOf = (kept: OfficeDocument['kept']): Uint8Array | undefined =>
  Object.values(kept?.parts ?? {}).find(({ type, data }) => type === MACROS && isCfb(data))?.data;

// What macros call the workbook is among what an xlsx says of it and the model does not know.
export const codeNameOf = (extra: string | undefined): string | undefined =>
  attribute(child(child(parseExtra(extra), 'x:workbook'), 'x:workbookPr'), 'codeName');
export const codeNameXml = (name: string): string => serialize(xml('x:workbook', null, xml('x:workbookPr', { codeName: name })));
