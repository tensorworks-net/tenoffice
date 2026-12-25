// The examples of the CommonMark specification and of GitHub's additions:  ./dev node test/markdown.cases.ts [number of an example]
// Every one that comes out different is printed. The files are in specs/markdown of the lab.
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { markdownToHtml } from '../src/word/markdown/html.ts';
import { LAB } from '../tools/corpus/source.ts';

interface Example { readonly number: number; readonly section: string; readonly markdown: string; readonly html: string }

// Between fences of 32 backticks: the text, a line with a dot, and the HTML. Arrows are tabs.
function* examplesIn(file: string): Generator<Example> {
  const lines = readFileSync(join(LAB, 'specs/markdown', file), 'utf8').split('\n'), fence = '`'.repeat(32);
  let section = '', number = 0;
  for (let i = 0; i < lines.length; i++) {
    const title = /^#+ (.*)$/.exec(lines[i]!)?.[1];
    if (title) section = title;
    if (!lines[i]!.startsWith(`${fence} example`)) continue;
    const end = lines.indexOf(fence, i), dot = lines.indexOf('.', i), text = (from: number, to: number): string => lines.slice(from, to).map((line) => `${line}\n`).join('').replaceAll('→', '\t');
    number++;
    if (!lines[i]!.includes('disabled')) yield { number, section, markdown: text(i + 1, dot), html: text(dot + 1, end) };
    i = end;
  }
}

const wanted = Number(process.argv[2]);
for (const [file, github] of [['commonmark.txt', false], ['gfm.txt', true]] as const) {
  let count = 0;
  const failed: string[] = [];
  for (const { number, section, markdown, html } of examplesIn(file)) {
    // GitHub's own is an older version of the specification with sections added.
    if ((wanted && wanted !== number) || (github && !section.includes('extension'))) continue;
    count++;
    const found = markdownToHtml(markdown, { github });
    if (found !== html) failed.push(`---- ${number} ${section}\n${JSON.stringify(markdown)}\nwanted ${JSON.stringify(html)}\nfound  ${JSON.stringify(found)}`);
  }
  console.log(`${file}: ${count - failed.length} of ${count} as they should be${failed.length ? `\n${failed.slice(0, 40).join('\n')}` : ''}`);
}

// What makes careless parsers slow.
const many = 50_000;
for (const [name, text] of Object.entries({
  brackets: '['.repeat(many), links: '[a](b)'.repeat(many / 5), nested: `${'['.repeat(many)}a${']'.repeat(many)}`, marks: '*a_ '.repeat(many), both: 'a**b'.repeat(many), ticks: Array.from({ length: 1500 }, (_, i) => `e${'`'.repeat(i)}`).join(''), quotes: '> '.repeat(many) + 'a',
  lists: Array.from({ length: 800 }, (_, i) => `${'  '.repeat(i)}* a\n`).join(''), comments: '<!-- '.repeat(many), tags: '<a '.repeat(many), parens: `[a](${'('.repeat(many)}`, entities: '&'.repeat(many), rows: `|a|\n|-|\n${'|b|\n'.repeat(many / 5)}`, images: `${'!['.repeat(many / 10)}a${'](b)'.repeat(many / 10)}`,
  references: Array.from({ length: many / 10 }, (_, i) => `[${i}]: /u\n`).join('\n'), names: '[a] '.repeat(many), addresses: 'www.a.b '.repeat(many / 5), mails: 'a@'.repeat(many),
})) {
  const start = performance.now();
  markdownToHtml(text);
  const ms = performance.now() - start;
  if (ms > 500) console.log(`slow: ${name}, ${ms.toFixed(0)} ms`);
}
