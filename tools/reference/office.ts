// References that Word, Excel and PowerPoint for Windows made: tools/office/samples.ts --only real picks harmless documents of the corpus,
// tools/office/check.ps1 -Pdf saves each as <sha256>.<format>.pdf on a computer that has Office, and this lays them out like those of render.ts,
// in ~/tenoffice/reference-office/<sha256>/, for `tools/compare/run.ts <app> --office`. They stay on the server.
//
//   ./dev light node tools/reference/office.ts <directory of the PDFs>
import { readdir, readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { readIndex } from '../corpus/index.ts';
import { pool } from '../corpus/source.ts';
import { keepPdf } from './word.ts';

const [directory] = process.argv.slice(2);
if (!directory) throw new Error('node tools/reference/office.ts <directory of the PDFs>');
const documents = new Map((await readIndex()).documents.map((document) => [document.sha256, document]));
const files = (await readdir(directory)).filter((name) => name.endsWith('.pdf'));
let count = 0;
await pool(files, 4, async (name) => {
  const document = documents.get(name.slice(0, name.indexOf('.')));
  const keep = async (): Promise<void> => { if (document && await keepPdf(document, 'reference-office', 'Office 2021 for Windows', async () => new Uint8Array(await readFile(join(directory, name))))) count++; };
  await keep().catch((error: unknown) => console.log(name, String(error).split('\n').slice(0, 2).join(' '))); // an empty workbook has no page
});
console.log(`${count} new, of ${files.length}`);
