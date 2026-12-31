// VBProjectData in XML and the VBA project part of a macro-enabled package contain the same compound file.
import type { KeptPart, OfficeDocument } from '../../core/document/document.ts';
import { isCfb } from '../../core/package/cfb.ts';
import { DOCUMENT_PART } from '../vsdx/names.ts';

const PROJECT = 'application/vnd.ms-office.vbaProject', PART = '/visio/vbaProject.bin';
const FROM: KeptPart['from'] = {
  source: DOCUMENT_PART, id: 'rIdMacros', type: 'vbaProject', uri: 'http://schemas.microsoft.com/office/2006/relationships/vbaProject',
};

export function keepProject(data: Uint8Array): OfficeDocument['kept'] {
  return isCfb(data) ? { format: 'vsdx', parts: { [PART]: { type: PROJECT, data, from: FROM } } } : undefined;
}

export function projectOf({ kept }: OfficeDocument): Uint8Array | undefined {
  const project = Object.values(kept?.parts ?? {}).find(({ type, from }) => type === PROJECT && from?.source === DOCUMENT_PART && from.type === 'vbaProject');
  return project && isCfb(project.data) ? project.data : undefined;
}
