import { readFile } from 'node:fs/promises';
import { read } from '@tensorworks-net/tenoffice';
import { plainText } from '@tensorworks-net/tenoffice/core/text';

export async function load() {
  const document = await read(await readFile('static/letter.docx'), { name: 'letter.docx' });
  return { title: document.properties.title ?? 'A document', words: document.kind === 'word' ? plainText(document.body).split(/\s+/).length : 0 };
}
