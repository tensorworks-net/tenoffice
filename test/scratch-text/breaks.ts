import { docx, letters, para, run } from '../libreoffice.ts';
import { lineBreaks } from '../../src/core/text/unicode/line-break.ts';
const samples = ['aaa/bbb/ccc', 'aa-bb-1-2 -c', '555-1234', '2010–2011', 'word—dash—x', 'aa…bb', 'aa?bb!cc', '(a)(b)[c]d', 'a.b.c,d;e:f', '50%of$60 5%', 'http://www.example.com/path/file.html?id=1&b=2',
  'aa|bb~cc', 'a@b.com', 'a\\b\\c', 'x=y+z*w', '"aa"bb', '“aa”bb’s', 'aa\u00adbb', 'a\u2010b\u2011c', 'aa\u200bbb', 'a_b_c', 'C++/Java#5', 'a{b}c<d>e', 'e.g.f', '1,234.56', 'a--b---c', '-foo --bar', 'aa &bb&cc', '12/25/2020', 'and/or'];
const body: string[] = [], where: [string, number][] = [];
for (const s of samples) for (let k = 1; k < s.length; k++) { where.push([s, k]); body.push(para(run('¶') , '') + para(run(s), `<w:ind w:right="${Math.round(9026 - k * 120.02 - 40)}"/>`)); }
const lines = letters(docx(body.join('')));
let i = -1, seen: string[] = [];
const got = new Map<number, string>();
for (const line of lines) { if (line.text.trim() === '¶') i++; else if (!got.has(i)) got.set(i, line.text); }
for (const s of samples) {
  const lo = new Set<number>(); const emergency = new Set<number>();
  for (const [n, [t, k]] of where.entries()) if (t === s) { const len = (got.get(n) ?? '').replace(/-$/, (m) => (s.includes('\u00ad') ? '' : m)).trimEnd().length; if (len) lo.add(len); }
  const u = lineBreaks(s);
  // emergency breaks fill the line up: opportunities are lengths that also show at larger widths
  const lens = where.flatMap(([t, k], n) => (t === s ? [[k, (got.get(n) ?? '').trimEnd().length]] : []));
  const opps = new Set(lens.filter(([k, l]) => l! < k!).map(([, l]) => l!));
  const show = (has: (i: number) => boolean) => [...s].map((c, i) => (has(i) ? '÷' : '') + c).join('');
  console.log(show((i) => opps.has(i)).padEnd(60), show((i) => u[i]! > 0));
}
