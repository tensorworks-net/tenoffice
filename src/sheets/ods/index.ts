// OpenDocument spreadsheets: workbooks and templates, as LibreOffice writes them. And the same in one XML file.
import type { Format } from '../../core/document/document.ts';
import type { Workbook } from '../model.ts';

const kind = (extension: string, type: string, flat = false): Format<Workbook> => ({
  id: extension,
  extensions: [extension],
  type: `application/vnd.oasis.opendocument.${type}${flat ? '-flat-xml' : ''}`,
  read: async (data, options) => (await import('./read.ts')).read(data, options),
  write: async (document, options) => (await import('./write.ts')).write(document, { kind: type, flat }, options),
  ...(!flat && { encrypts: true }),
});

export const ods = kind('ods', 'spreadsheet');
export const ots = kind('ots', 'spreadsheet-template');
export const fods = kind('fods', 'spreadsheet', true);
