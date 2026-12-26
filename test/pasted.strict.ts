// Whether what we put on the clipboard, and what we save as a page or a mail, is HTML that a browser has nothing to mend in:
// Chromium parses it as the standard says and writes it again, which has to be the same.
//
//   ./dev long node test/pasted.strict.ts [part of a path] [--sample 100]
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { parseArgs } from 'node:util';
import { read } from '../src/index.ts';
import { clipHtml as sheetHtml } from '../src/sheets/edit/clipboard/index.ts';
import { copy } from '../src/sheets/edit/clip.ts';
import { rangeName } from '../src/sheets/refs.ts';
import { clipHtml as slideHtml } from '../src/slides/edit/clipboard/index.ts';
import { write, writeFragment } from '../src/word/html/write.ts';
import { openBrowser } from '../tools/browser.ts';
import { LAB } from '../tools/corpus/source.ts';
import { corpus } from '../tools/documents.ts';
import { dice } from './dice.ts';

const { values, positionals: [wanted = ''] } = parseArgs({ allowPositionals: true, options: { sample: { type: 'string', default: '100' } } });
const roll = dice(3);

async function* pages(path: string): AsyncGenerator<readonly [kind: string, html: string]> {
  const document = await read(new Uint8Array(readFileSync(join(LAB, 'corpus', path))));
  if ('body' in document) {
    yield ['copied text', writeFragment(document)];
    for (const kind of ['page', 'mail'] as const) yield [kind, new TextDecoder().decode(await write(document, { for: kind }))];
  } else if ('sheets' in document) {
    const { used } = document.sheets[0]!.grid, clip = used && copy(document, { path: ['sheets', 0], ranges: rangeName({ ...used, bottom: Math.min(used.bottom, used.top + 200), right: Math.min(used.right, used.left + 50) }), active: 'A1' });
    if (clip) yield ['copied cells', sheetHtml(clip)];
  } else yield ['copied slides', slideHtml({ kind: 'slides', content: document } as Parameters<typeof slideHtml>[0])];
}

// As browsers write it: what has no value has an empty one, and blanks between the parts of the page do not count.
const usual = (html: string): string => html.replace(/^<!DOCTYPE html>\s*/i, '').replace(/<[a-z][^>\s]*(?:\s+[^\s=>"]+(?:="[^"]*")?)*\s*>/gi, (tag) => tag.replace(/("[^"]*")|(\s[^\s=>"]+)(?=[\s>])/g, (all, quoted?: string, name?: string) => (quoted ? all : `${name}=""`)))
  .replace(/>\s+(?=<\/?(?:html|head|body|meta|title|style)\b)/g, '>').replace(/(<body[^>]*>)\s+/, '$1').replace(/\s*<\/body>\s*<\/html>\s*$/, '');

const browser = await openBrowser(), context = await browser.newContext({ offline: true }), tab = await context.newPage();
const found = new Map<string, string[]>();
let count = 0;
for (const formats of [['docx', 'rtf', 'odt'], ['xlsx', 'ods'], ['pptx', 'odp']]) {
  const all = (await corpus()).filter(({ path, format }) => formats.includes(format) && path.includes(wanted)).map(({ path }) => path);
  for (let i = all.length - 1; i > 0; i--) { const j = roll(i + 1); [all[i], all[j]] = [all[j]!, all[i]!]; }
  for (const path of all.slice(0, Number(values.sample))) {
    try {
      for await (const [kind, html] of pages(path)) {
        const isWhole = /^<!DOCTYPE/i.test(html), before = usual(html.replace(/<!--tenoffice[^>]*-->/g, ''));
        const after = usual(await tab.evaluate(([html, isWhole]) => { const { documentElement, body, head } = new DOMParser().parseFromString(html as string, 'text/html'); return isWhole ? documentElement.outerHTML : head.innerHTML + body.innerHTML; }, [html, isWhole] as const));
        count++;
        if (after === before) continue;
        let at = 0;
        while (after[at] === before[at]) at++;
        const start = Math.max(0, at - 60), list = found.get(kind) ?? [];
        list.push(`${path}\n     ours ${JSON.stringify(before.slice(start, at + 60))}\n   theirs ${JSON.stringify(after.slice(start, at + 60))}`);
        found.set(kind, list);
      }
    } catch (error) { if (!/password|encrypted|not |cannot/i.test(String(error))) console.log(path, String(error).slice(0, 200)); }
  }
}
await browser.close();
console.log(`${count} pages`);
for (const [kind, list] of found) console.log(`\n${list.length} × ${kind}\n${list.slice(0, 12).join('\n')}`);
