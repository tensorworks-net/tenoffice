// Visio's XML of 2003 to 2010: drawings, templates and stencils, which only their names tell apart.
import type { Format } from '../../core/document/document.ts';
import type { VisioDocument } from '../model.ts';
import { withOwnRows } from '../vsdx/own-rows.ts';

const kind = (id: string): Format<VisioDocument> => ({
  id,
  extensions: [id],
  type: 'application/vnd.visio',
  read: async (data, options) => (await import('./read.ts')).read(data, options),
  write: async (drawing, options) => {
    const [{ write }, own] = await Promise.all([import('./write.ts'), withOwnRows(drawing)]);
    return write(own, options);
  },
});

export const vdx = kind('vdx');
export const vsx = kind('vsx');
export const vtx = kind('vtx');
