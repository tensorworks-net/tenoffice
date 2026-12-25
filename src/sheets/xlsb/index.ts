// Excel's binary workbooks: the parts of an xlsx, as records.
import type { Format } from '../../core/document/document.ts';
import { lockOoxml, unlockOoxml } from '../../core/package/unlock.ts';
import type { Workbook } from '../model.ts';

export const xlsb: Format<Workbook> = {
  id: 'xlsb',
  extensions: ['xlsb'],
  type: 'application/vnd.ms-excel.sheet.binary.macroEnabled.12',
  read: async (data, options) => (await import('./open.ts')).read(await unlockOoxml(data, options?.password), options),
  write: async (workbook, options) => lockOoxml(await (await import('./write/index.ts')).write(workbook, options), options?.password),
  encrypts: true,
};
