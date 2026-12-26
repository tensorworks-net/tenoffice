// Excel's files since 2007: workbooks and templates, each with or without macros. They differ only in the type of the main
// part.
import type { Format } from '../../core/document/document.ts';
import { lockOoxml, unlockOoxml } from '../../core/package/unlock.ts';
import type { Workbook } from '../model.ts';

const kind = (id: string, type: string, main: string, macros: boolean): Format<Workbook> => ({
  id,
  extensions: [id],
  type,
  read: async (data, options) => (await import('./open.ts')).read(await unlockOoxml(data, options?.password), options),
  write: async (given, options) => {
    const [{ write }, { findDiagrams, settle }, { withPossibleNames }] = await Promise.all([import('./write.ts'), import('../diagrams.ts'), import('../possible-names.ts')]);
    const workbook = await settle(await withPossibleNames(given, options), options);
    return lockOoxml(
      await write(workbook, { type: main, macros, onWarning: options?.onWarning, diagram: await findDiagrams(workbook) }),
      options?.password,
    );
  },
  encrypts: true,
});
const plain = (id: string, name: string): Format<Workbook> =>
  kind(
    id,
    `application/vnd.openxmlformats-officedocument.spreadsheetml.${name}`,
    `application/vnd.openxmlformats-officedocument.spreadsheetml.${name}.main+xml`,
    false,
  );
const withMacros = (id: string, name: string): Format<Workbook> => kind(id, `application/vnd.ms-excel.${name}.macroEnabled.12`,
  `application/vnd.ms-excel.${name}.macroEnabled.main+xml`, true);

export const xlsx = plain('xlsx', 'sheet');
export const xltx = plain('xltx', 'template');
export const xlsm = withMacros('xlsm', 'sheet');
export const xltm = withMacros('xltm', 'template');
