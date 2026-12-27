// Record page boxes only from existing Office 2021 PDFs indexed by tools/reference/office.ts.
// This command never launches Office or renders a corpus file.
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { hasReference, readReference, referenceOf } from '../../tools/compare/reference.ts';
import { inventory } from './history.ts';

const output = process.argv[2];
if (!output) throw Error('Specify the output TSV path');
process.env.AGAINST = 'office';
const lines = new Map<string, string>();
for (const { sha256, format } of inventory()) {
  if (lines.has(sha256) || !hasReference(sha256)) continue;
  const { meta, pages } = await readReference(sha256);
  assert.equal(meta.sha256, sha256);
  assert.equal(meta.format, format);
  assert.equal(meta.pages, pages.length);
  assert.match(meta.libreoffice, /Office 2021 for Windows/);
  const pdf = await readFile(join(referenceOf(sha256), 'doc.pdf'));
  const hash = createHash('sha256').update(pdf).digest('hex');
  const sizes = pages.map(({ width, height }) => width + 'x' + height).join(',');
  lines.set(sha256, [sha256, hash, meta.rendered, sizes].join('\t'));
}
assert.ok(lines.size, 'No Office 2021 references found');
await writeFile(output, [...lines.values()].sort().join('\n') + '\n');
console.log(lines.size, 'documents');
