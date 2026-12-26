// The formulas in the settings of a form control (`SheetDrawing.control`): the cell that it is linked with, where the entries of its
// list are, the cell whose text it shows. They go along with their cells as all other formulas do.
import { entryOf } from '../core/entries.ts';
import { decodeAttribute } from '../core/package/nodes.ts';

const FORMULAS = /(\sfmla(?:Group|Link|Pict|Range|Txbx)=")([^"]+)/g;
// Not `escapeAttribute`, for that drops the marks of a canonical text (edit/marks.ts).
const ESCAPED: Readonly<Record<string, string>> = { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' };

export const withControlFormulas = (control: string, change: (formula: string) => string): string =>
  control.replace(FORMULAS, (all, before: string, written: string) => {
    const formula = decodeAttribute(written), now = change(formula);
    return now === formula ? all : before + now.replace(/[&<>"]/g, (sign) => entryOf(ESCAPED, sign)!);
  });
