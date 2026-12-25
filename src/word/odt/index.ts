// OpenDocument text: documents, templates and master documents, as LibreOffice writes them. And the same in one XML file.
import type { Format } from '../../core/document/document.ts';
import type { WordDocument } from '../model.ts';

const kind = (extension: string, type: string, flat = false): Format<WordDocument> => ({
  id: extension,
  extensions: [extension],
  type: `application/vnd.oasis.opendocument.${type}${flat ? '-flat-xml' : ''}`,
  read: async (data, options) => (await import('./read.ts')).read(data, options),
  write: async (document, options) => (await import('./write.ts')).write(document, { kind: type, flat }, options),
  ...(!flat && { encrypts: true }),
});

export const odt = kind('odt', 'text');
export const ott = kind('ott', 'text-template');
export const odm = kind('odm', 'text-master');
export const fodt = kind('fodt', 'text', true);
