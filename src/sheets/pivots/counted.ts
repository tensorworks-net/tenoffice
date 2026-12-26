// Which records a pivot table counts: those that the filters of its fields let through, wherever these stand. Filters that go
// by totals come later, in compute.ts, for there have to be some.
import type { PivotCacheField, PivotTable } from '../model.ts';
import type { PivotContext } from './compute.ts';
import { axesOf, captionOf, settingsOf } from './fields.ts';
import { filterTest } from './filters.ts';
import type { ItemsOfFields } from './items.ts';
import { itemKey } from './values.ts';

// 1 for each record that is left out. `except`: a field whose own filters do not count, for what its slicer is to say.
export function leftOut(
  pivot: PivotTable, fields: readonly PivotCacheField[], items: ItemsOfFields, count: number, context: PivotContext, except?: number,
): Uint8Array {
  const { pageFields = [] } = pivot, { rows, columns } = axesOf(pivot), placed = new Set([...rows, ...columns, ...pageFields]), isOut = new Uint8Array(count);
  fields.forEach((field, i) => {
    if (i === except) return;
    const settings = settingsOf(pivot, fields, i), { selected, filters = [], sliced } = settings;
    const hidden = placed.has(i) || sliced ? settings.hidden ?? [] : [], one = pageFields.includes(i) ? selected : undefined;
    const tests = filters.flatMap((filter) => filterTest(filter, context) ?? []);
    if (one === undefined && !hidden.length && !tests.length) return;
    const { items: list, codes } = items.of(i), out = new Set(hidden.map(itemKey)), wanted = one === undefined ? undefined : itemKey(one);
    const isShown = list.map((item) => {
      const key = itemKey(item);
      return (wanted === undefined ? !out.has(key) : key === wanted) && tests.every((test) => test(item, () => captionOf(item, settings, field, context)));
    });
    for (let record = 0; record < count; record++) if (!isShown[codes[record]!]) isOut[record] = 1;
  });
  return isOut;
}
