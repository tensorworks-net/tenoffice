// The first part of a cell's extra data can carry its two metadata indices
// and Excel's requests to calculate the cell or the entire array on load.
export const CALCULATE_CELL = ' ca="1"', CALCULATE_ARRAY = ' aca="1"';

export function cellMark(extra: string | undefined): string {
  return extra?.startsWith('<x:c ') ? extra.slice(0, extra.indexOf('/>') + 2) : '';
}

export function markOf(cm: number | string | undefined, vm: number | string | undefined, cell: boolean, array: boolean): string {
  if (cm === undefined && vm === undefined && !cell && !array) return '';
  const metadata = (cm === undefined ? '' : ` cm="${Number(cm)}"`) + (vm === undefined ? '' : ` vm="${Number(vm)}"`);
  return `<x:c${metadata}${cell ? CALCULATE_CELL : ''}${array ? CALCULATE_ARRAY : ''}/>`;
}
