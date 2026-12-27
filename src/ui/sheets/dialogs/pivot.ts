// Pivot tables: what each column of the data is for. And slicers, which are buttons that filter a table or a pivot table.
import { chain } from '../../../core/document/op.ts';
import type { DrawingSelection } from '../../../core/drawing/edit/places.ts';
import { regionOf } from '../../../sheets/edit/region.ts';
import { cellRange, select } from '../../../sheets/edit/selection.ts';
import { addSheet } from '../../../sheets/edit/sheets.ts';
import { insertSlicers, insertTimelines, slicerFields } from '../../../sheets/edit/slicers.ts';
import { changePivot, createPivot, type PivotCommand, pivotAt, refreshPivot } from '../../../sheets/pivots/edit.ts';
import type { NewPivot, PivotItemOf } from '../../../sheets/pivots/create.ts';
import { readSource, sourceName, sourcePlace } from '../../../sheets/pivots/source.ts';
import type { PivotFunction, Workbook } from '../../../sheets/model.ts';
import { h, onPress } from '../../kit/dom.ts';
import { ask, openDialog } from '../../kit/form.ts';
import type { SheetsUi } from '../ui.ts';

const PROBLEMS = { source: 'The data cannot be found', occupied: 'There is something in its way', size: 'It would be too large', empty: 'There is nothing in the data', protected: 'This sheet is protected' } as const;
const PLACES = [['', 'Not used'], ['rows', 'Rows'], ['columns', 'Columns'], ['pages', 'Filter']] as const, VALUES = [['', 'No values'], ['sum', 'Sum'], ['count', 'Count'], ['average', 'Average'], ['max', 'Largest'], ['min', 'Smallest']] as const;

export interface FieldUse { readonly field: string; readonly place: string; readonly value: string }

// What the columns are for, as the commands have it. Values beside each other are columns of their own.
export function wantedOf(uses: readonly FieldUse[]): Pick<NewPivot, 'rows' | 'columns' | 'pages' | 'values'> {
  const of = (place: string): string[] => uses.flatMap((use) => (use.place === place ? [use.field] : [])), columns: readonly PivotItemOf[] = of('columns');
  return { rows: of('rows'), columns, pages: of('pages'), values: uses.flatMap(({ field, value }) => (value ? [{ field, function: value as PivotFunction }] : [])) };
}

function run(ui: SheetsUi, command: (document: Workbook) => PivotCommand): boolean {
  let problem: PivotCommand['problem'];
  ui.do((document) => { const edit = command(document); ({ problem } = edit); return edit; }, 'pivotTables');
  if (problem) ui.kit.say(PROBLEMS[problem]);
  return problem === undefined;
}

export function pivotDialog(ui: SheetsUi): void {
  const { document, context } = ui, here = pivotAt(document, ui.cells), cache = here && document.pivotCaches ? new Map(Object.entries(document.pivotCaches)).get(here.pivot.cache ?? '') : undefined, { range } = regionOf(document, ui.cells, context);
  const source = h('input', { class: 'to-field', type: 'text', value: cache?.source ?? sourceName(ui.sheet, range), disabled: here !== undefined }), where = h('select', { class: 'to-field' }, h('option', { value: '' }, 'On a new sheet'), h('option', { value: 'here' }, 'Beside the data')), saying = h('div', { class: 'to-saying', role: 'alert' }), list = h('div', { style: { display: 'grid', 'grid-template-columns': 'minmax(0, 1fr) 118px 118px', gap: '6px 8px', 'align-items': 'center', 'max-height': '46vh', overflow: 'auto', margin: '10px 0', padding: '0 6px' } });
  saying.hidden = true;
  let uses: { readonly field: string; readonly place: HTMLSelectElement; readonly value: HTMLSelectElement }[] = [];
  const choice = (options: readonly (readonly [string, string])[], now: string, label: string): HTMLSelectElement => h('select', { class: 'to-field', 'aria-label': label }, ...options.map(([value, name]) => h('option', { value, selected: value === now }, name)));
  const show = (): void => {
    const place = sourcePlace(document, source.value, ui.index), columns = cache?.fields.map(({ name }) => ({ name, isNumber: false })) ?? (place ? readSource(document, place, (sheet, row, column) => ui.calculation.value(sheet, row, column)).columns.map(({ name, values, dates }) => ({ name, isNumber: !dates && values.every((value) => value === null || typeof value === 'number') })) : []);
    const { rowFields = [], columnFields = [], pageFields = [], dataFields = [] } = here?.pivot ?? {}, firstText = columns.findIndex(({ isNumber }) => !isNumber), lastNumber = columns.findLastIndex(({ isNumber }) => isNumber);
    uses = columns.map(({ name }, i) => ({ // for a new one a guess: the first texts are the rows, and the last numbers are added
      field: name, place: choice(PLACES, here ? (rowFields.includes(i) ? 'rows' : columnFields.includes(i) ? 'columns' : pageFields.includes(i) ? 'pages' : '') : i === firstText ? 'rows' : '', `Place of ${name}`), value: choice(VALUES, here ? (dataFields.find(({ field }) => field === i) ? dataFields.find(({ field }) => field === i)?.function ?? 'sum' : '') : i === lastNumber ? 'sum' : '', `Values of ${name}`),
    }));
    list.replaceChildren(...uses.flatMap(({ field, place: at, value }) => [h('span', { style: { overflow: 'hidden', 'text-overflow': 'ellipsis', 'white-space': 'nowrap' } }, field), at, value]));
    saying.hidden = columns.length > 0;
    saying.textContent = 'There are no columns with headings in these cells';
  };
  source.addEventListener('change', show);
  show();
  const button = h('button', { class: 'to-do to-primary', type: 'button' }, here ? 'Change' : 'Create');
  onPress(button, () => {
    const wanted = wantedOf(uses.map(({ field, place, value }) => ({ field, place: place.value, value: value.value })));
    if (!wanted.values?.length && !wanted.rows?.length && !wanted.columns?.length) { saying.hidden = false; saying.textContent = 'Choose what is to be in it'; return; }
    dialog.close();
    if (here) run(ui, (now) => changePivot(now, ui.cells, wanted, context));
    else if (where.value) run(ui, (now) => createPivot(now, select(ui.index, cellRange({ row: range.top, column: range.right + 2 })), { source: source.value, ...wanted }, context));
    else {
      run(ui, (now) => {
        let problem: PivotCommand['problem'];
        const edit = chain(now, ui.cells, (book, at) => addSheet(book, at, { at: ui.index + 1 }), (book, at) => { const made = createPivot(book, select(at.path[1] as number, 'A3'), { source: source.value, ...wanted }, context); ({ problem } = made); return made; });
        return problem ? { ops: [], selection: ui.cells, problem } : edit;
      });
    }
    ui.focus();
  });
  const dialog = openDialog(ui.kit, 'Pivot table', h('div', {}, h('div', { class: 'to-form' }, h('label', {}, 'Data', source), !here && h('label', {}, 'Place', where)), list, saying, h('div', { class: 'to-actions', style: { padding: '0 6px 6px' } }, button)), { width: 460 });
}

export function refresh(ui: SheetsUi): void { run(ui, (document) => refreshPivot(document, ui.cells, ui.context)); }

export async function slicerDialog(ui: SheetsUi): Promise<void> {
  const fields = slicerFields(ui.document, ui.cells, ui.context)?.filter(({ isSliced }) => !isSliced);
  if (!fields?.length) { ui.kit.say('Slicers are for tables and pivot tables'); return; }
  const isPivot = pivotAt(ui.document, ui.cells) !== undefined, given = await ask(ui.kit, 'Slicers', { fields: { ...Object.fromEntries(fields.map(({ name }, i) => [`f${i}`, { kind: 'check', label: name, half: true } as const])), ...(isPivot && fields.some(({ isDate }) => isDate) && { timeline: { kind: 'check', label: 'Dates as a timeline', value: true } as const }) }, done: 'Insert', width: 340 });
  if (!given) return;
  const chosen = new Map<string, unknown>(Object.entries(given)), names = fields.filter((_, i) => chosen.get(`f${i}`)), asLine = names.filter(({ isDate }) => isDate && chosen.get('timeline')).map(({ name }) => name), others = names.filter(({ name }) => !asLine.includes(name)).map(({ name }) => name), { cells } = ui;
  const put = (command: typeof insertSlicers, some: readonly string[]): void => {
    if (!some.length) return;
    let problem: keyof typeof PROBLEMS | undefined;
    ui.input.run((document) => { const edit = command(document, cells, some, ui.context); ({ problem } = edit); return edit as { readonly ops: typeof edit.ops; readonly selection: DrawingSelection }; });
    if (problem) ui.kit.say(PROBLEMS[problem]);
  };
  put(insertSlicers, others);
  put(insertTimelines, asLine);
}
