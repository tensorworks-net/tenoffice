// Reads the documents of the corpus that are one XML file, of Word 2003 or later, and compares them with what is left of
// them in a docx: `./dev node test/wordml.corpus.ts`.
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { equal } from '../src/core/equal.ts';
import { plainText } from '../src/core/text/text.ts';
import { read, write } from '../src/word/index.ts';
import { corpus } from '../tools/documents.ts';
import { LAB } from '../tools/corpus/source.ts';

for (const { path, format } of await corpus()) {
  if (format !== 'xml-word2003' && format !== 'flat-docx') continue;
  try {
    const document = await read(readFileSync(join(LAB, 'corpus', path)), { onWarning: ({ message, where }) => console.log(`  ${message} ${where ?? ''}`) });
    const { kept: _, media, ...rest } = document, again = await read(await write(document, format === 'flat-docx' ? 'flat-docx' : 'docx')), { kept: __, media: ___, ...restAgain } = again;
    console.log(`${equal(rest, restAgain) ? 'same' : 'DIFFERENT'} ${format} ${document.body.blocks.length} blocks, ${Object.keys(document.styles).length} styles, ${Object.keys(media).length} pictures, `
      + `${Object.keys(document.headers).length} headers, ${JSON.stringify(plainText(document.body).slice(0, 60))} ${path.slice(-60)}`);
  } catch (error) {
    console.log(`FAILED ${path}: ${(error as Error).stack?.split('\n').slice(0, 3).join(' ')}`);
  }
}
