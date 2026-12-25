// Word's files before 2007: documents and templates. Those of Word 97 to 2003 are read and written, older ones read.
import type { Format } from '../../core/document/document.ts';
import type { WordDocument } from '../model.ts';

const kind = (id: 'doc' | 'dot'): Format<WordDocument> => ({
  id, extensions: [id], type: 'application/msword',
  read: async (data, options) => (await import('./read.ts')).read(data, options),
  write: async (document, options) => (await import('./write.ts')).write(document, id === 'dot', options),
  encrypts: true,
});

export const doc = kind('doc');
export const dot = kind('dot');
