// What a workbook loses in a format that has only one sheet, only results, or nothing but values. Each kind is said once, and
// only if there is something of it: a sheet of plain values loses nothing in a CSV file.
import { equal } from '../core/equal.ts';
import { isRichText } from '../core/text/text.ts';
import type { WorkbookFormat } from './files.ts';
import { resolveFormat } from './format.ts';
import type { CellFormat, Sheet, Workbook } from './model.ts';

interface Lacks {
  readonly sheets?: true;                  // it has only one
  readonly formulas?: true;
  readonly looks?: true;                   // and everything else that is not a value
}
const ONLY_VALUES: Lacks = { sheets: true, formulas: true, looks: true };
const LACKS: Readonly<Partial<Record<WorkbookFormat, Lacks>>> = {
  csv: ONLY_VALUES, tsv: ONLY_VALUES, dif: ONLY_VALUES, html: { formulas: true }, slk: { sheets: true },
};

export function* lossesOf(workbook: Workbook, format: WorkbookFormat): Generator<string> {
  const { sheets, activeSheet = 0 } = workbook, lacks = LACKS[format];
  if (!lacks) return;
  const written = lacks.sheets ? sheets.slice(activeSheet, activeSheet + 1) : sheets;
  const others = sheets.filter((sheet) => !written.includes(sheet) && hasSomething(sheet)).length;
  if (others) yield `Sheets that are left out, for this format has only one: ${others}`;
  if (lacks.formulas) {
    let results = 0, waiting = 0;
    for (const { grid } of written) grid.eachFormula((_, __, { value }) => { value === undefined ? waiting++ : results++; });
    if (results) yield `Formulas of which only the results are written: ${results}`;
    if (waiting) yield `${waiting} formulas have no result yet and are left empty: see calculate`;
  }
  const beside = lacks.looks ? written.flatMap((sheet) => [...(hasLooks(workbook, sheet) ? ['looks of cells'] : []), ...partsOf(sheet)]) : [];
  if (beside.length) yield `This format has only the values of cells. Left out: ${beside.join(', ')}`;
}

// The parts of a sheet beside its cells. How wide a column is, or which rows are hidden, is not worth a word.
const PARTS = {
  merges: 'merged cells', conditions: 'conditional formats', validations: 'validations', links: 'links', comments: 'comments', drawings: 'drawings',
  sparklines: 'sparklines', tables: 'tables', pivots: 'pivot tables',
} as const satisfies Partial<Record<keyof Sheet, string>>;
const partsOf = (sheet: Sheet): string[] =>
  Object.entries(PARTS).filter(([key]) => sheet[key as keyof typeof PARTS]?.length).map(([, name]) => name);

function hasSomething(sheet: Sheet): boolean {
  if (partsOf(sheet).length) return true;
  for (const [, , { value, formula }] of sheet.grid.cells()) if (value !== undefined || formula !== undefined) return true;
  return false;
}

// Numbers are written as they are shown, so their formats are not lost.
function hasLooks(workbook: Workbook, { grid }: Sheet): boolean {
  const usual = resolveFormat(workbook, undefined), known = new Set<CellFormat | undefined>([undefined]);
  for (const [, , { format, value }] of grid.cells()) {
    if (isRichText(value)) return true;
    if (known.has(format)) continue;
    known.add(format);
    const { font, fill, borders, align } = resolveFormat(workbook, format);
    if (!equal({ font, fill, borders, align }, { font: usual.font, fill: usual.fill, borders: usual.borders, align: usual.align })) return true;
  }
  return false;
}
