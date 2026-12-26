// Excel's files up to 2003: .xls and .xlt. The reader and the writer are loaded when they are needed.
import type { Format } from '../../core/document/document.ts';
import type { Workbook } from '../model.ts';

export const xls: Format<Workbook> = {
  id: 'xls',
  extensions: ['xls', 'xlt'],
  type: 'application/vnd.ms-excel',
  read: async (data, options) => (await import('./read/workbook.ts')).readWorkbook(data, options),
  encrypts: true,
  write: async (workbook, options) => {
    const [{ writeWorkbook }, { withPossibleNames }] = await Promise.all([import('./write/workbook.ts'), import('../possible-names.ts')]);
    return writeWorkbook(await withPossibleNames(workbook, options), options);
  },
};
