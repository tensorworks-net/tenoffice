// Pipe only these three generated workbooks to deleted-sheets.ps1.
import { createWorkbook } from '../../src/sheets/create.ts';
import { write } from '../../src/sheets/index.ts';

const formulas = ['#REF!A6', '#REF!$E$59', 'SUM(#REF!A1:B2,5)'];
const cells = Object.fromEntries(formulas.map((formula, row) => ['A' + (row + 1), { formula, value: { error: '#REF!' } as const }]));
const book = createWorkbook({ sheets: [{ name: 'Here', cells }] });
for (const format of ['xls', 'xlsb', 'xlsx'] as const) console.log(Buffer.from(await write(book, format)).toString('base64'));
