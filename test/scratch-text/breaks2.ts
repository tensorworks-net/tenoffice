import { docx, letters, para, run } from '../libreoffice.ts';
import { lineBreaks } from '../../src/core/text/unicode/line-break.ts';
const samples: [string, string][] = [['한국어 단어를 나누기 위한', 'ko-KR'], ['きゃっとーーはん、そう。「あ」です', 'ja-JP'], ['中文，测试（一）。“好”…——吗？', 'zh-CN'], ['日本語wordと123日本4%', 'ja-JP'], ['ภาษาไทยเป็นภาษาที่สวยงาม', 'th-TH'], ['あ・い゛う々え〜お：か；', 'ja-JP'], ['あ!い?う)え(お', 'ja-JP'], ['COVID-19 and B-52 x-1y', 'en-US']];
const body: string[] = [], where: [number, number][] = [];
const f = '<w:rFonts w:ascii="Liberation Mono" w:hAnsi="Liberation Mono" w:eastAsia="Noto Sans Mono CJK JP" w:cs="Noto Sans Thai"/>';
const em = 10;
samples.forEach(([s, lang], n) => { for (let k = 4; k < 160; k += 2) { where.push([n, k]); body.push(para(run('¶')) + para(run(s, f + `<w:lang w:val="${lang}" w:eastAsia="${lang}" w:bidi="${lang}"/>`), `<w:ind w:right="${Math.round(9026 - k * 20 - 2)}"/>`)); } });
const lines = letters(docx(body.join('')));
let i = -1; const got = new Map<number, string>();
for (const line of lines) { if (line.text.trim() === '¶') i++; else if (!got.has(i)) got.set(i, line.text); }
samples.forEach(([s], n) => {
  const lens = where.flatMap(([m, k], j) => (m === n ? [(got.get(j) ?? '').trimEnd().length] : []));
  const opps = new Set(lens); const u = lineBreaks(s);
  const show = (has: (i: number) => boolean) => [...s].map((c, i) => (has(i) ? '÷' : '') + c).join('');
  console.log(show((i) => opps.has(i)), '\n      ', show((i) => u[i]! > 0));
});
