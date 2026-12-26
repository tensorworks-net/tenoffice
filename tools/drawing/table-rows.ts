// How high the text of a table's rows is here, beside the height that PowerPoint gave them: in its files before 2007 cells are
// rectangles as high as it drew them, and a row that grew with its text is as high as that. `./dev long node
// tools/drawing/table-rows.ts [part of a path]… [--app ppt] [--every 1] [--minutes 15] [--show 10]` says how many rows need how much more
// than they have, and where. With --app pptx it is what the file says, which is only the least that they are high; how high the
// whole table was is in its frame there. Both are counted for cells whose text has a little more room across as well.
import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { parseArgs } from 'node:util';
import type { Drawing, TableFrame } from '../../src/core/drawing/model.ts';
import { layoutTable } from '../../src/core/drawing/paint/table.ts';
import { isCfb, readCfb, readStream } from '../../src/core/package/cfb.ts';
import { Package } from '../../src/core/package/opc.ts';
import { textContent } from '../../src/core/package/xml.ts';
import { isParagraph, plainText, type RichText } from '../../src/core/text/text.ts';
import { loadPainters } from '../../src/slides/layout/index.ts';
import { environmentOf } from '../../src/slides/layout/text.ts';
import type { Presentation } from '../../src/slides/model.ts';
import { sheetOf } from '../../src/slides/resolve/index.ts';
import { LAB } from '../corpus/source.ts';
import { corpus, openDocument } from '../documents.ts';
import { labFonts } from '../lab-fonts.ts';

const { values: { app, every, minutes, show }, positionals: names } = parseArgs({ allowPositionals: true, options: {
  app: { type: 'string', default: 'ppt' }, every: { type: 'string', default: '1' }, minutes: { type: 'string', default: '15' }, show: { type: 'string', default: '10' },
} });
const MADE = /Microsoft (?:Office |Macintosh )?PowerPoint/, MOST = 6; // points: a row that needs more has a line more

function program(data: Uint8Array): string {
  if (isCfb(data)) return new TextDecoder('latin1').decode(readStream(readCfb(data), '\x05SummaryInformation'));
  return textContent(Package.read(data).xml('/docProps/app.xml'));
}
function* tablesIn(drawings: readonly Drawing[]): Generator<TableFrame> {
  for (const drawing of drawings) {
    if (drawing.type === 'table') yield drawing;
    else if (drawing.type === 'group') yield* tablesIn(drawing.children);
  }
}

interface Row { readonly more: number; readonly have: number; readonly needs: number; readonly lines: number; readonly where: string; readonly text: string }
const rows: Row[] = [], fonts = labFonts({ likeOffice: true, lineMeasures: 'windows', substitutes: {} }), seen = new Set<string>();
// So many points more across, and the rows, or in modern files the tables, that are then as high as PowerPoint's, or higher.
const ROOMS = [-0.3, -0.15, -0.05, 0, 0.05, 0.1, 0.15, 0.2, 0.3, 0.5, 1, 2].map((more) => ({ more, alike: 0, higher: 0 }));
const widened = ({ table, ...rest }: TableFrame, more: number, height?: number): TableFrame => ({ ...rest, table: { ...table, rows: table.rows.map((row) => ({
  ...row, ...(height !== undefined && { height }), cells: row.cells.map((cell) => ({ ...cell, body: { ...cell.body, insetRight: (cell.body?.insetRight ?? 7.2) - more } })),
})) } });
const sure = (height: number): number => 0.15 + height / 100;
const failed: string[] = [], totals: { readonly more: number; readonly grown: boolean; readonly where: string }[] = [];
let files = 0, tables = 0;
const documents = (await corpus()).filter(({ path, format, flags }) => format === app && !flags.includes('corrupt') && (!names.length || names.some((name) => path.includes(name)))).filter((_, i) => i % Number(every) === 0);
for (const { path, password } of documents) {
  if (performance.now() > Number(minutes) * 60e3) break;
  try {
    const data = new Uint8Array(await readFile(join(LAB, 'corpus', path)));
    files++;
    if (!MADE.test(program(data))) continue;
    const presentation = (await openDocument(data, path, password)).document as Presentation, all = presentation.slides.map(({ shapes }) => [...tablesIn(shapes)]);
    if (!all.some(({ length }) => length)) continue;
    const environment = { fonts, ...await loadPainters(presentation) };
    for (const [i, slide] of presentation.slides.entries()) for (const table of all[i]!) {
      const key = JSON.stringify(table.table.rows.map(({ height, cells }) => [height, cells.map(({ text }) => plainText(text))]));
      if (seen.has(key)) continue;         // most decks have the same table on several slides, or are there twice
      seen.add(key);
      tables++;
      const { rows: given } = table.table, own = environmentOf(table, sheetOf(presentation, slide), environment);
      const asked = given.reduce((sum, { height }) => sum + height, 0), total = layoutTable(table, own).rows.at(-1)!;
      if (table.frame && asked > 0) totals.push({ more: total - table.frame.height, grown: table.frame.height - asked > 0.2, where: `rows ${asked.toFixed(2)}, frame ${table.frame.height.toFixed(2)}, here ${total.toFixed(2)}: ${path}, slide ${i + 1}` });
      const isCounted = (r: number): boolean => given[r]!.height > 0 && given[r]!.cells.every(({ rowSpan = 1, merged, body }) => rowSpan === 1 && !merged && (body?.direction ?? 'horizontal') === 'horizontal');
      for (const room of ROOMS) {
        if (app === 'ppt') {
          const { rows: down } = layoutTable(widened(table, room.more, 0), own);
          given.forEach(({ height }, r) => {
            const need = down[r + 1]! - down[r]!;
            if (isCounted(r) && Math.abs(need - height) < sure(need)) room.alike++; else if (isCounted(r) && need > height) room.higher++;
          });
        } else if (table.frame && asked > 0) {
          const height = layoutTable(widened(table, room.more), own).rows.at(-1)!;
          if (Math.abs(height - table.frame.height) < 0.1) room.alike++; else if (height > table.frame.height) room.higher++;
        }
      }
      const layout = layoutTable({ ...table, table: { ...table.table, rows: given.map((row) => ({ ...row, height: 0 })) } }, own);
      for (const [r, { height, cells }] of given.entries()) {
        const here = layout.cells.filter(({ row }) => row === r);
        if (here.length < cells.length || cells.some(({ rowSpan = 1, merged, body }) => rowSpan > 1 || merged || (body?.direction ?? 'horizontal') !== 'horizontal')) continue;
        const highest = here.toSorted((a, b) => (b.text?.block.height ?? 0) - (a.text?.block.height ?? 0))[0]!;
        rows.push({ more: layout.rows[r + 1]! - layout.rows[r]! - height, have: height, needs: highest.text?.block.height ?? 0, lines: highest.text?.block.parts.reduce((sum, { lines }) => sum + lines.length, 0) ?? 0, where: `${path}, slide ${i + 1}, row ${r + 1}`, text: said(cells[highest.column]!.text) });
      }
    }
  } catch (error) { failed.push(`${path}: ${String(error).slice(0, 150)}`); }
}

function said(text: RichText): string {
  const all = text.blocks.flatMap((block) => (isParagraph(block) ? block.content : [])), sizes = [...new Set(all.map(({ props }) => props.size ?? '?'))];
  return `${text.blocks.length} paragraphs of ${all[0]?.props.font?.latin ?? '?'} ${sizes.join('/')}: ${plainText(text).replace(/\s+/g, ' ').slice(0, 40)}`;
}

console.log(`${files} files, ${tables} tables, ${rows.length} rows without merged cells${failed.length ? `; ${failed.length} failed, as ${failed[0]}` : ''}`);
const STEP = 0.05, bins = new Map<number, number>();
for (const { more } of rows) if (Math.abs(more) < MOST) { const bin = Math.round(more / STEP); bins.set(bin, (bins.get(bin) ?? 0) + 1); }
console.log(`Points that the text needs more than there are, of rows that need less than ${MOST} more or less`);
for (const [bin, count] of [...bins].sort(([a], [b]) => a - b)) if (Math.abs(bin * STEP) <= 1 || count > rows.length / 200) console.log(`${(bin * STEP).toFixed(2).padStart(6)} ${String(count).padStart(6)}`);
const over = rows.filter(({ more }) => more > 0.01).sort((a, b) => a.more - b.more);
for (const limit of [0.01, 0.13, 0.26, 0.5, 1, 2, 4, 1000]) console.log(`to ${limit}: ${over.filter(({ more }) => more <= limit).length}`);
for (const { more, have, needs, lines, where, text } of over.slice(0, Number(show))) console.log(`${more.toFixed(3)} more than ${have.toFixed(3)} for ${needs.toFixed(2)} in ${lines} lines, ${text} (${where})`);

console.log(`\nWith more room across: ${app === 'ppt' ? 'rows' : 'tables'} that are as high as in PowerPoint, and those that are higher`);
for (const { more, alike, higher } of ROOMS) console.log(`${more.toFixed(2).padStart(6)} ${String(alike).padStart(6)} ${String(higher).padStart(6)}`);

const alike = totals.filter(({ more }) => Math.abs(more) < 0.02), others = totals.filter(({ more }) => Math.abs(more) >= 0.02).sort((a, b) => a.more - b.more);
console.log(`\n${totals.length} tables with heights: ${alike.length} are as high here as their frame says, ${alike.filter(({ grown }) => grown).length} of them higher than their rows ask for; of the others`);
for (const { more, where } of others.slice(0, Number(show))) console.log(`${more.toFixed(3)} more: ${where}`);
