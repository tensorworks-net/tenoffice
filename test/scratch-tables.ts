// Scratch: what is in the tables of a file. Not to be kept.
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { textBetween } from '../src/word/fields/index.ts';
import * as formats from '../src/word/docx/index.ts';
import type { Table } from '../src/word/model.ts';
import { corpus } from '../tools/documents.ts';
import { LAB } from '../tools/corpus/source.ts';
const { path, format } = (await corpus()).find(({ format, path }) => format in formats && path.includes(process.argv[2]!))!;
const document = await formats[format as keyof typeof formats].read!(readFileSync(join(LAB, 'corpus', path)));
for (const block of document.body.blocks) if (block.type === 'table') { console.log('table'); for (const { cells } of (block as Table).rows) console.log('  ', cells.map(({ content }) => JSON.stringify(textBetween(content, 0, Infinity))).join(' | ')); }
