// Visio stores a template's preview as an EMF in the XML, an OLE property or the package thumbnail.
// Saving an edited drawing should not expose an old picture unless its author locked the preview.
import type { KeptPart } from '../../core/document/document.ts';
import { isEmf } from '../../core/image/emf-header.ts';
import { isJpeg } from '../../core/image/jpeg.ts';
import { isWmf } from '../../core/image/wmf-header.ts';
import type { VisioDocument } from '../model.ts';

const inputs = new WeakMap<KeptPart, WeakSet<VisioDocument>>();
const isThumbnail = (part: KeptPart): boolean => part.from?.source === '' && part.from.type === 'thumbnail';

function added(drawing: VisioDocument, data: Uint8Array): VisioDocument {
  const kind = isEmf(data) ? 'emf' : isWmf(data) ? 'wmf' : isJpeg(data) ? 'jpeg' : undefined;
  if (!kind) return drawing;
  const type = kind === 'jpeg' ? 'image/jpeg' : `image/x-${kind}`;
  const part: KeptPart = { type, data, from: { source: '', id: 'rIdThumbnail', type: 'thumbnail' } };
  const parts = { ...drawing.kept?.parts, [`/docProps/thumbnail.${kind}`]: part };
  return { ...drawing, kept: { format: 'vsdx', parts } };
}

export function withThumbnail(drawing: VisioDocument, data?: Uint8Array): VisioDocument {
  const result = data ? added(drawing, data) : drawing;
  if (result.kept) for (const part of Object.values(result.kept.parts)) if (isThumbnail(part)) inputs.set(part, new WeakSet([result]));
  return result;
}

// The keys and values are weak so retaining a preview cannot keep the imported drawing alive.
export function withoutStaleThumbnail(drawing: VisioDocument): VisioDocument {
  const { kept, sheet } = drawing;
  if (!kept) return drawing;
  const locked = sheet?.cells['LockPreview']?.value, none = Number(sheet?.cells['PreviewScope']?.value) === 1;
  if (!none && (Math.abs(Number(locked)) === 1 || String(locked).toUpperCase() === 'TRUE')) return drawing;
  const stale = (part: KeptPart): boolean => none ? isThumbnail(part) : inputs.get(part)?.has(drawing) === false;
  if (!Object.values(kept.parts).some(stale)) return drawing;
  return { ...drawing, kept: { ...kept, parts: Object.fromEntries(Object.entries(kept.parts).filter(([, part]) => !stale(part))) } };
}

// The PreviewPicture property only accepts enhanced metafiles.
export function previewPicture({ kept }: VisioDocument): Uint8Array | undefined {
  const part = kept && Object.values(kept.parts).find(isThumbnail);
  return part && isEmf(part.data) ? part.data : undefined;
}
