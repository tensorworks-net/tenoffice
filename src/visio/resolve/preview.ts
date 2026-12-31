// A preview leaves later pages unopened. Fields on the first page still refer to the total in the complete drawing.
import type { VisioDocument } from '../model.ts';

const totals = new WeakMap<VisioDocument, number>();

export function rememberPageCount(drawing: VisioDocument, total: number): void {
  totals.set(drawing, total);
}

export const pageCount = (drawing: VisioDocument, otherwise: number): number => totals.get(drawing) ?? otherwise;
