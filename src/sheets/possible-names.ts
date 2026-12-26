// The names of sheets that programs can open. LibreOffice lets them be as long as one likes, but Excel refuses a whole file for a name
// of more than 31 characters, one that is there twice, or one with a character that it does not allow.
import type { WriteOptions } from '../core/document/document.ts';
import { sheetName } from './create.ts';
import type { Workbook } from './model.ts';

export const LONGEST_NAME = 31;
const isPossible = (name: string, longest: number): boolean => name !== '' && name.length <= longest && !/[\\/?*[\]:]|^'|'$/.test(name);

// The workbook with names that are possible. What refers to those sheets goes on doing so.
export async function withPossibleNames(workbook: Workbook, options?: Pick<WriteOptions, 'onWarning'>, longest = LONGEST_NAME): Promise<Workbook> {
  const taken = new Set<string>(), wrong: number[] = [];
  workbook.sheets.forEach(({ name }, i) => {
    const key = name.toLowerCase();
    if (isPossible(name, longest) && !taken.has(key)) taken.add(key);
    else wrong.push(i);
  });
  if (!wrong.length) return workbook;
  const [{ shiftReferences }, { applyAll }] = await Promise.all([import('./shift.ts'), import('../core/document/op.ts')]);
  let result = workbook;
  for (const i of wrong) {
    const { id, name } = result.sheets[i]!, rename = sheetName(name, [...taken], longest);
    // Of two sheets with one name, references mean the first.
    const isFirst = name !== '' && result.sheets.findIndex((sheet) => sheet.name.toLowerCase() === name.toLowerCase()) === i;
    result = applyAll(result, [{ path: ['sheets', i, 'name'], set: rename }, ...(isFirst ? shiftReferences(result, id, { rename }) : [])]);
    taken.add(rename.toLowerCase());
    options?.onWarning?.({ message: `The sheet '${name}' is called '${rename}' in the file, for it can have no such name there` });
  }
  return result;
}
