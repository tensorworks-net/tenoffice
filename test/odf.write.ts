// Writes documents of any format as OpenDocument, for test/odf.validate.py and LibreOffice to look at.
//   node test/odf.write.ts <directory> <files…>
//   node test/odf.write.ts <directory> --kind odt --every 50 --from 3 [--flat]
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { basename, extname, join } from 'node:path';
import { parseArgs } from 'node:util';
import type { Format, OfficeDocument } from '../src/core/document/document.ts';
import { LAB } from '../tools/corpus/source.ts';
import { corpus, openDocument, type App } from '../tools/documents.ts';

const { values, positionals: [out = '.', ...given] } = parseArgs({ allowPositionals: true, options: {
  kind: { type: 'string' }, every: { type: 'string', default: '1' }, from: { type: 'string', default: '0' }, flat: { type: 'boolean' },
} });
const DIRECTORIES: Readonly<Record<App, readonly [directory: string, format: string]>> = { word: ['word/odt', 'odt'], sheets: ['sheets/ods', 'ods'], slides: ['slides/odp', 'odp'] };

const files = [...given];
if (values.kind) files.push(...(await corpus()).filter(({ format }) => format === values.kind).filter((_, i) => i % Number(values.every) === Number(values.from) % Number(values.every)).map(({ path }) => join(LAB, 'corpus', path)));
mkdirSync(out, { recursive: true });
for (const [i, file] of files.entries()) {
  try {
    const { app, document } = await openDocument(new Uint8Array(readFileSync(file)), file), [directory, usual] = DIRECTORIES[app], own = extname(file).slice(1).toLowerCase(), formats = (await import(`../src/${directory}/index.ts`)) as Record<string, Format<OfficeDocument>>;
    const extension = values.flat ? `f${usual}` : own in formats && /^f?o/.test(own) ? own : usual;
    writeFileSync(join(out, given.length ? `${basename(file, extname(file))}.${extension}` : `${String(i).padStart(3, '0')}-${basename(file, extname(file)).replace(/[^\w.-]+/g, '_').slice(0, 60)}.${extension}`), await formats[extension]!.write!(document));
  } catch (error) {
    console.log(`${file}: ${(error as Error).name === 'DocumentError' ? (error as Error).message : (error as Error).stack?.split('\n').slice(0, 3).join(' ')}`);
  }
}
