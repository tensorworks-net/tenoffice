// What a large workbook costs, from opening to saving: the processor's time for each step, the most memory it had, and what
// stays of it.
//   ./dev node --expose-gc tools/bench/large.ts make <MB of sheet XML> <file.xlsx>
//   ./dev node --expose-gc tools/bench/large.ts <file> [--no-results]     without them, everything is calculated
//   ./dev node tools/bench/large.ts least <file>                          the smallest --max-old-space-size it opens with
import { spawnSync } from 'node:child_process';
import { readFileSync, writeFileSync } from 'node:fs';
import { apply, applyAll } from '../../src/core/document/op.ts';
import { Package } from '../../src/core/package/opc.ts';
import { shiftReferences } from '../../src/sheets/shift.ts';
import { sheetXml } from './sheet.ts';

const MAIN = 'application/vnd.openxmlformats-officedocument.spreadsheetml', OPEN = 'http://schemas.openxmlformats.org/spreadsheetml/2006/main';
const HEAD = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n';

// A workbook of one sheet as in `sheet.ts`, with the texts and formats it speaks of.
function make(size: number): Uint8Array {
  const file = new Package(), relationship = 'http://schemas.openxmlformats.org/officeDocument/2006/relationships';
  file.set('/xl/workbook.xml', `${MAIN}.sheet.main+xml`, `${HEAD}<workbook xmlns="${OPEN}" xmlns:r="${relationship}"><sheets><sheet name="Data" sheetId="1" r:id="rId1"/></sheets></workbook>`);
  file.set('/xl/worksheets/sheet1.xml', `${MAIN}.worksheet+xml`, sheetXml(size));
  const texts = Array.from({ length: 5000 }, (_, i) => `<si><t>Customer number ${i} of many</t></si>`);
  file.set('/xl/sharedStrings.xml', `${MAIN}.sharedStrings+xml`, `${HEAD}<sst xmlns="${OPEN}">${texts.join('')}</sst>`);
  const formats = [0, 1, 14, 2, 4].map((id) => `<xf numFmtId="${id}" applyNumberFormat="1"/>`);
  file.set('/xl/styles.xml', `${MAIN}.styles+xml`, `${HEAD}<styleSheet xmlns="${OPEN}"><fonts><font><sz val="11"/><name val="Calibri"/></font></fonts><fills><fill/></fills><borders><border/></borders><cellXfs>${formats.join('')}</cellXfs></styleSheet>`);
  file.relate('', 'officeDocument', '/xl/workbook.xml');
  for (const [type, part] of [['worksheet', '/xl/worksheets/sheet1.xml'], ['sharedStrings', '/xl/sharedStrings.xml'], ['styles', '/xl/styles.xml']] as const) file.relate('/xl/workbook.xml', type, part);
  return file.write();
}

const megabytes = (bytes: number): string => `${(bytes / 1e6).toFixed(0)} MB`;
const inUse = (): number => { const { heapUsed, arrayBuffers } = process.memoryUsage(); return heapUsed + arrayBuffers; };
const mostMemory = (): number => Number(/VmHWM:\s+(\d+)/.exec(readFileSync('/proc/self/status', 'utf8'))?.[1] ?? 0) * 1024;

async function step<T>(name: string, work: () => T | Promise<T>): Promise<T> {
  globalThis.gc?.();
  writeFileSync('/proc/self/clear_refs', '5'); // the most memory counts from now on
  const start = process.cpuUsage(), clock = performance.now(), result = await work(), { user, system } = process.cpuUsage(start), time = performance.now() - clock;
  const most = mostMemory();
  globalThis.gc?.();
  console.log(`${name.padEnd(28)} ${(time / 1000).toFixed(2).padStart(7)} s ${((user + system) / 1e6).toFixed(2).padStart(7)} s of processors   at most ${megabytes(most).padStart(8)}   stays ${megabytes(inUse()).padStart(8)}`);
  return result;
}

async function measure(path: string, all: boolean, openOnly: boolean): Promise<void> {
  const { read, write } = await import('../../src/sheets/index.ts'), { Calculation } = await import('../../src/sheets/formula/calculation.ts');
  let data: Uint8Array | undefined = new Uint8Array(readFileSync(path));
  let workbook = await step('open', async () => read(data!));
  data = undefined;
  if (openOnly) return;
  let cells = 0, formulas = 0;
  for (const { grid } of workbook.sheets) for (const [, , cell] of grid.cells()) { cells++; if (cell.formula !== undefined) formulas++; }
  console.log(`  ${cells} cells, ${formulas} formulas`);

  const calculation = new Calculation(workbook, { all });
  await step(all ? 'calculate everything' : 'prepare calculating', () => calculation.finish());
  const { fonts } = await import('../lab-fonts.ts').then(({ labFonts }) => ({ fonts: labFonts() }));
  const { geometryOf, SheetTiles } = await import('../../src/sheets/layout/index.ts'), tiles = new SheetTiles();
  await step('the first screen', () => {
    const environment = { fonts, cells: calculation }, geometry = geometryOf(workbook, workbook.sheets[0]!, fonts);
    return tiles.tiles(workbook, 0, { top: 0, left: 0, bottom: 50, right: 20 }, geometry, environment);
  });
  await step('a number typed, and shown', () => {
    const op = { path: ['sheets', 0, 'grid'], edit: { cells: [[4, 4, { value: 12345 }]] } } as const;
    workbook = apply(workbook, op);
    calculation.update(workbook, [op]);
    calculation.calculate();
  });
  await step('a row inserted at the top', () => {
    const edit = { insert: 'rows', at: 1, count: 1 } as const, ops = [{ path: ['sheets', 0, 'grid'], edit }, ...shiftReferences(workbook, workbook.sheets[0]!.id, edit)];
    workbook = applyAll(workbook, ops);
    calculation.update(workbook, ops);
    calculation.calculate();
  });
  await step('save', async () => (await write(workbook, 'xlsx')).length);
}

const args = process.argv.slice(2), flag = (name: string): boolean => { const at = args.indexOf(name); return at >= 0 && args.splice(at, 1).length > 0; };
const all = flag('--no-results'), openOnly = flag('--open');
if (args[0] === 'make') writeFileSync(args[2]!, make(Number(args[1]) * 1e6));
else if (args[0] === 'least') {
  let low = 32, high = 8192;
  while (high / low > 1.1) {
    const middle = Math.round(Math.sqrt(low * high)), { status } = spawnSync(process.execPath, [`--max-old-space-size=${middle}`, import.meta.filename, args[1]!, '--open'], { stdio: 'ignore' });
    if (status === 0) high = middle; else low = middle;
  }
  console.log(`opens with --max-old-space-size=${high}`);
} else await measure(args[0]!, all, openOnly);
