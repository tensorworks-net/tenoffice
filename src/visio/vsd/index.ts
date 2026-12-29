// Visio's binary formats of version 5 to 2010, read only: drawings, stencils and templates, which only their names tell apart.
import type { Format } from '../../core/document/document.ts';
import type { VisioDocument } from '../model.ts';

const kind = (id: string): Format<VisioDocument> => ({
  id,
  extensions: [id],
  type: 'application/vnd.visio',
  read: async (data, options) => (await import('./read.ts')).read(data, options),
});

export const vsd = kind('vsd');
export const vss = kind('vss');
export const vst = kind('vst');
