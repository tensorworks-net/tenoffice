// OpenDocument presentations and templates, as LibreOffice writes them. And the same in one XML file.
import type { Format } from '../../core/document/document.ts';
import type { Presentation } from '../model.ts';

const kind = (extension: string, type: string, flat = false): Format<Presentation> => ({
  id: extension,
  extensions: [extension],
  type: `application/vnd.oasis.opendocument.${type}${flat ? '-flat-xml' : ''}`,
  read: async (data, options) => (await import('./read.ts')).read(data, options),
  write: async (document, options) => (await import('./write.ts')).write(document, { kind: type, flat }, options),
  ...(!flat && { encrypts: true }),
});

export const odp = kind('odp', 'presentation');
export const otp = kind('otp', 'presentation-template');
export const fodp = kind('fodp', 'presentation', true);
