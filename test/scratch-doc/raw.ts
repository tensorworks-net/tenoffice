import { readFileSync } from 'node:fs';
import { open } from '../../src/word/doc/open.ts';
import { Characters, WORD_97 } from '../../src/word/doc/characters.ts';
import { readStrings } from '../../src/word/doc/plc.ts';
import { readFonts } from '../../src/word/doc/fonts.ts';
const [path = '', from = '0', to = '400'] = process.argv.slice(2);
const { fib, streams } = open(readFileSync(path), {}), characters = new Characters(streams, fib, WORD_97, () => {});
console.log(JSON.stringify(fib.lengths), 'fonts', readFonts(characters.part(fib, 'fonts')).map((f, i) => `${i}:${f.name}`).join(' '), 'styles');
void readStrings;
const show = (prls: readonly { code: number; value: Uint8Array }[]): string => prls.map(({ code, value }) => `${code.toString(16)}=${Buffer.from(value).toString('hex')}`).join(' ');
let end = Number(from);
for (const run of characters.runs(Number(from), Math.min(Number(to), characters.text.length))) {
  console.log(`${end}: ${[...characters.text.slice(end, run.end)].map((c) => (c < ' ' || c > '~' ? `<${c.charCodeAt(0).toString(16)}>` : c)).join('')}   ${show(run.prls as never)}`);
  for (let i = end; i < run.end; i++) if (/[\r\x07\f]/.test(characters.text[i]!)) { const p = characters.paragraph(i); console.log(`      ¶ ${p.style} ${show(p.prls as never)}`); }
  end = run.end;
}
