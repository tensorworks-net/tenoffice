// What cells and tables can be called in formulas.
import type { DefinedName, SheetTable } from './model.ts';
import { parseArea, sameName, scanR1C1 } from './refs.ts';

interface Named {
  readonly names: readonly Pick<DefinedName, 'name' | 'sheet'>[];
  readonly sheets: readonly { readonly tables?: readonly Pick<SheetTable, 'name'>[] }[];
}
export type NameProblem = 'empty' | 'invalid' | 'place' | 'taken';

// What is wrong with a name for cells or a table. `scope` is the id of the sheet if it is for that alone; `except` is what
// has the name now.
export function nameProblem(
  { names, sheets }: Named, name: string,
  { scope, except }: { readonly scope?: string; readonly except?: string } = {},
): NameProblem | undefined {
  if (name === '') return 'empty';
  if (parseArea(name) || scanR1C1(name, 0, { row: 0, column: 0 })?.end === name.length || /^[rc]$/i.test(name)) return 'place';
  if (name.length > 255 || !/^[\p{L}_\\][\p{L}\p{M}\p{N}_.\\?]*$/u.test(name) || /^(?:true|false)$/i.test(name)) return 'invalid';
  const isOther = (other: string): boolean => sameName(other, name) && !(except !== undefined && sameName(other, except));
  return names.some((one) => one.sheet === scope && isOther(one.name)) ||
    sheets.some(({ tables = [] }) => tables.some((table) => isOther(table.name)))
    ? 'taken'
    : undefined;
}
