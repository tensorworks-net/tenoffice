import { existsSync, readFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';
import { Package } from '../src/core/package/opc.ts';
import { decodeXml } from '../src/core/package/xml.ts';
import { formatAt } from '../src/sheets/format.ts';
import { parseCell } from '../src/sheets/refs.ts';
import { xls } from '../src/sheets/xls/index.ts';
import { read } from '../src/sheets/xlsx/open.ts';
import { findDocuments } from '../tools/documents.ts';
const [wanted = '', sheetName = '', ...cells] = process.argv.slice(2), [found] = await findDocuments(wanted);
const converted = join(homedir(), 'tenoffice/tmp/xls/xls-xlsx', `${found!.sha256!.slice(0, 12)}.xlsx`), books = [['ours', await xls.read!(new Uint8Array(readFileSync(found!.path)))] as const, ...(existsSync(converted) ? [['theirs', read(new Uint8Array(readFileSync(converted)))] as const] : [])];
for (const [who, book] of books) {
  const sheet = book.sheets.find(({ name }) => name === sheetName) ?? book.sheets[0]!, { grid, ...rest } = sheet;
  if (cells[0] === 'sheet') console.log(who, JSON.stringify(rest).slice(0, 3000));
  else for (const name of cells) { const { row, column } = parseCell(name)!; console.log(who, name, JSON.stringify(grid.cell(row, column)).slice(0, 700), '\n   ', JSON.stringify(formatAt(book, sheet, row, column)).slice(0, 700)); }
}
if (cells[0] === 'sheet' && cells[1]) { const file = Package.read(new Uint8Array(readFileSync(converted))); console.log(decodeXml(file.data(file.names.find((name) => name.includes(cells[1]!))!)!).slice(0, Number(cells[2] ?? 1500))); }
