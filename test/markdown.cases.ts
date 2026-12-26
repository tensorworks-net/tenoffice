// The examples of the CommonMark specification and of GitHub's additions:  ./dev node test/markdown.cases.ts [number of an example]
// Every one that comes out different is printed. The files are in specs/markdown of the lab.
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { markdownToHtml } from '../src/core/markdown/html.ts';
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

// What makes careless parsers slow: four times as much of it may take no more than about four times as long.
const nested = (n: number): string => Array.from({ length: Math.sqrt(n) * 4 }, (_, i) => `${'  '.repeat(i)}* a\n`).join('');
const SLOW: Readonly<Record<string, (n: number) => string>> = {
  brackets: (n) => '['.repeat(n), links: (n) => '[a](b)'.repeat(n / 5), nested: (n) => `${'['.repeat(n)}a${']'.repeat(n)}`, marks: (n) => '*a_ '.repeat(n), both: (n) => 'a**b'.repeat(n), quotes: (n) => `${'> '.repeat(n)}a`, lists: nested,
  ticks: (n) => Array.from({ length: Math.sqrt(n) * 6 }, (_, i) => `e${'`'.repeat(i)}`).join(''), comments: (n) => '<!-- '.repeat(n), tags: (n) => '<a '.repeat(n), parens: (n) => `[a](${'('.repeat(n)}`, entities: (n) => '&'.repeat(n), rows: (n) => `|a|\n|-|\n${'|b|\n'.repeat(n / 5)}`,
  images: (n) => `${'!['.repeat(n / 10)}a${'](b)'.repeat(n / 10)}`, references: (n) => Array.from({ length: n / 10 }, (_, i) => `[${i}]: /u\n`).join('\n'), names: (n) => '[a] '.repeat(n), addresses: (n) => 'www.a.b '.repeat(n / 5), mails: (n) => 'a@'.repeat(n), notes: (n) => `${'[^a]'.repeat(n / 10)}\n\n[^a]: b`,
  lines: (n) => 'a  \n'.repeat(n / 5), titles: (n) => '[a](b "'.repeat(n / 5), angles: (n) => '[a](<b'.repeat(n / 5), escapes: (n) => '\\['.repeat(n),
};
const time = (text: string): number => { const start = process.threadCpuUsage(); markdownToHtml(text); return process.threadCpuUsage(start).user / 1000; }; // not the time that passes, for others may be at work
for (const [name, make] of Object.entries(SLOW)) {
  const [small, large] = [time(make(20_000)), time(make(80_000))];
  if (large > 300 && large > small * 8) console.log(`slow: ${name}, ${small.toFixed(0)} ms for 20,000 and ${large.toFixed(0)} ms for 80,000`);
}
