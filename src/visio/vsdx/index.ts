// Visio's files since 2013: drawings, templates and stencils, each with or without macros. They differ only in the type of
// the main part.
import type { Format } from '../../core/document/document.ts';
import { lockOoxml, unlockOoxml } from '../../core/package/unlock.ts';
import type { VisioDocument } from '../model.ts';
import { says } from './text.ts';
import { withoutStaleThumbnail } from './thumbnail.ts';

// Most drawings have no letters that look other than their rows say, and need nothing of what that takes.
export async function withOwnRows(given: VisioDocument): Promise<VisioDocument> {
  const drawing = withoutStaleThumbnail(given);
  return [...drawing.pages, ...drawing.masters].some(({ shapes }) => says(shapes)) ? (await import('./rows.ts')).withRows(drawing) : drawing;
}

const kind = (id: string, name: string, type: string, macros: boolean): Format<VisioDocument> => ({
  id,
  extensions: [id],
  type,
  read: async (data, options) => (await import('./read.ts')).read(await unlockOoxml(data, options?.password), options),
  write: async (drawing, options) => {
    const [{ write }, own] = await Promise.all([import('./write.ts'), withOwnRows(drawing)]);
    return lockOoxml(await write(own, { type: `application/vnd.ms-visio.${name}.main+xml`, macros, onWarning: options?.onWarning }), options?.password);
  },
  encrypts: true,
});
const plain = (id: string, name: string) => kind(id, name, `application/vnd.ms-visio.${name}`, false);
const withMacros = (id: string, name: string) => kind(id, `${name}.macroEnabled`, `application/vnd.ms-visio.${name}.macroEnabled.12`, true);

export const vsdx = plain('vsdx', 'drawing');
export const vstx = plain('vstx', 'template');
export const vssx = plain('vssx', 'stencil');
export const vsdm = withMacros('vsdm', 'drawing');
export const vstm = withMacros('vstm', 'template');
export const vssm = withMacros('vssm', 'stencil');
