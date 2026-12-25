// The PowerPoint 97–2003 formats: presentations, templates and shows, which are all alike.
import type { Format } from '../../core/document/document.ts';
import type { Presentation } from '../model.ts';

const TYPE = 'application/vnd.ms-powerpoint';
const format = (id: string): Format<Presentation> => ({
  id, extensions: [id], type: TYPE,
  read: async (data, options) => (await import('./read.ts')).read(data, options),
  write: async (presentation, options) => (await import('./write.ts')).write(presentation, options),
  encrypts: true,
});

export const ppt = format('ppt');
export const pps = format('pps');
export const pot = format('pot');
