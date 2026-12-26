// The page of test/sheets-typing.browser.ts: a large workbook in the view of examples/together, and somebody else who works in it.
import { decodeChanges, encodeChanges } from '@tensorworks-net/tenoffice/core/edit/binary';
import { createWorkbook, gridOf, type Cell, type Workbook } from '@tensorworks-net/tenoffice/sheets';
import { editWorkbook, enterText, select } from '@tensorworks-net/tenoffice/sheets/edit';
import type { WorkbookSelection } from '@tensorworks-net/tenoffice/sheets/input';
import { showSheets } from '../../examples/together/view/sheets.ts';

export interface SheetCase {
  readonly rows: number;                   // with ten columns of numbers, and one of formulas
  readonly at: string;                     // where one writes
  readonly another?: boolean;              // somebody else writes at the same time, ten cells a second
}

const COLUMNS = 10;
function book(rows: number): Workbook {
  const cells: [number, number, Cell][] = [];
  for (let row = 0; row < rows; row++) {
    for (let column = 0; column < COLUMNS; column++) cells.push([row, column, { value: (row * 7 + column * 13) % 1000 }]);
    cells.push([row, COLUMNS, { formula: `A${row + 1}*2+B${row + 1}` }]);
  }
  const { sheets: [sheet], ...rest } = createWorkbook({ sheets: [{ name: 'Data' }] });
  return { ...rest, sheets: [{ ...sheet!, grid: gridOf({ cells }) }] };
}

let selected = (): string => '';
const times: number[] = [];                // from the key, or the pointer, to the picture

async function open({ rows, at, another }: SheetCase): Promise<object> {
  const begin = performance.now(), workbook = book(rows), made = performance.now(), editor = editWorkbook<WorkbookSelection>(workbook, { client: 1 });
  editor.selection = select(0, at);
  selected = () => JSON.stringify(editor.selection);
  await showSheets(document.body, editor, undefined);
  const shown = performance.now();
  document.querySelector<HTMLElement>('[contenteditable]')!.focus({ preventScroll: true });
  if (another) {
    const other = editWorkbook<WorkbookSelection>(workbook, { client: 2 });
    let row = 3;
    setInterval(() => {
      other.apply(enterText(other.document, select(0, `D${1 + ((row += 7) % 40)}`), `${row}`).ops);
      editor.merge(decodeChanges(encodeChanges(other.changes(editor.version))));
    }, 100);
    setInterval(() => { other.merge(decodeChanges(encodeChanges(editor.changes(other.version)))); }, 250);
  }
  const watch = ({ timeStamp }: Event): void => {
    requestAnimationFrame(() => {
      const { port1, port2 } = new MessageChannel();
      port1.onmessage = () => { times.push(performance.now() - timeStamp); };
      port2.postMessage(0);
    });
  };
  for (const type of ['keydown', 'mouseup', 'wheel']) addEventListener(type, watch, { capture: true, passive: true });
  return { made: Math.round(made - begin), shown: Math.round(shown - made) };
}

Object.assign(globalThis, { app: { open, times, selected: () => selected() } });
