import { findDocuments, readDocument } from '../tools/documents.ts';
import type { WordDocument } from '../src/word/model.ts';
import { isParagraph, plainText } from '../src/core/text/text.ts';
const { document } = await readDocument((await findDocuments(process.argv[2]!))[0]!) as unknown as { document: WordDocument };
const { blocks } = document.body, text = plainText(document.body);
console.log(blocks.length, 'blocks', text.length, 'letters', (text.match(/[^\x00-\x7f]/g) ?? []).length, 'beyond ascii;', blocks.reduce((n, b) => n + (isParagraph(b) ? b.content.length : 0), 0), 'runs');
const beyond = new Map<string, number>(); for (const c of text.match(/[^\x00-\x7f]/gu) ?? []) beyond.set(c, (beyond.get(c) ?? 0) + 1);
console.log([...beyond].sort((a, b) => b[1] - a[1]).slice(0, 30).map(([c, n]) => `${c}${n}`).join(' '));
console.log(text.slice(3000, 3400));
