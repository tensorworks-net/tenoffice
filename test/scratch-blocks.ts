// Scratch: the texts of two files side by side. Not to be kept.
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { read } from '../src/word/index.ts';
import { plainText, richText, type Block } from '../src/core/text/text.ts';
import { corpus } from '../tools/documents.ts';
import { LAB } from '../tools/corpus/source.ts';
const all = await corpus();
const texts = await Promise.all(process.argv.slice(2).map(async (name) => {
  const { path } = all.find(({ path }) => path.endsWith(name))!;
  const { body } = await read(readFileSync(join(LAB, 'corpus', path)), { name });
  console.log(path, body.blocks.length);
  return body.blocks.map((block: Block) => `${block.type === 'paragraph' ? '' : `<${block.type}>`}${plainText(richText([block]), (embed) => `[${embed.type}]`)}`.slice(0, 110));
}));
const [a, b] = texts as [string[], string[]];
if (b) { const inB = new Set(b), inA = new Set(a); console.log('only in the first:'); a.forEach((text, i) => inB.has(text) || console.log(i, JSON.stringify(text))); console.log('only in the second:'); b.forEach((text, i) => inA.has(text) || console.log(i, JSON.stringify(text))); }
