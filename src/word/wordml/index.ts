// The "XML Document" of Word 2003: the whole document in one XML file, in the vocabulary that became WordprocessingML.
// Only read. Word itself has not written it for long.
import type { Format } from '../../core/document/document.ts';
import type { WordDocument } from '../model.ts';

export const wordml: Format<WordDocument> = {
  id: 'xml-word2003',
  extensions: ['xml'],
  type: 'application/xml',
  read: async (data, options) => (await import('./read.ts')).read(data, options),
};
