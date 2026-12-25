// Scratch: texts of paragraphs that differ after a round trip. Not to be kept.
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import * as formats from '../src/word/docx/index.ts';
import { isParagraph } from '../src/core/text/text.ts';
import { corpus } from '../tools/documents.ts';
import { LAB } from '../tools/corpus/source.ts';
const { path, format } = (await corpus()).find(({ format, path }) => format in formats && path.includes(process.argv[2]!))!;
const file = formats[format as keyof typeof formats];
const first = await file.read!(readFileSync(join(LAB, 'corpus', path))), second = await file.read!(await file.write!(first));
const show = (block: unknown): string => (isParagraph(block as never) ? (block as { content: { text?: string }[] }).content.map(({ text }) => (text ?? '□').replace(/[\u200e\u200f\u202a-\u202e\u2066-\u2069]/g, (c) => `<${c.charCodeAt(0).toString(16)}>`)).join('|') : '#');
first.body.blocks.forEach((block, i) => { const [a, b] = [show(block), show(second.body.blocks[i])]; if (a !== b) console.log(i, JSON.stringify(a), '\n   ', JSON.stringify(b)); });
