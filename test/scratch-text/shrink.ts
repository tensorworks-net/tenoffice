import { docx, letters } from '../libreoffice.ts';
const sect = (w: number) => `<w:pgSz w:w="${Math.round((w + 144) * 20)}" w:h="16838"/><w:pgMar w:top="1440" w:right="1440" w:bottom="1440" w:left="1440" w:header="720" w:footer="720" w:gutter="0"/>`;
const cases: { text: string; width: number; need: number; n: number; long: number; first: number; d: number }[] = [];
// n spaces before the last word of `long` letters; the first word has `first` letters
for (const [n, long, first] of [[2, 4, 30], [2, 12, 22], [3, 4, 26], [3, 12, 18], [5, 2, 4], [5, 4, 4], [5, 8, 4], [5, 16, 4], [9, 2, 4], [9, 4, 4], [9, 8, 4], [14, 2, 2], [14, 4, 2]] as const) {
  const text = ['a'.repeat(first), ...new Array<string>(n - 1).fill('bbbb'), 'z'.repeat(long), 'yyyyyyyyyyyyyyyyyyyyyyyyyyyy'].join(' ');
  const need = (first + 4 * (n - 1) + long + n) * 6.001;
  for (let d = 0.04; d <= 0.44; d += 0.02) cases.push({ text, need, width: need - d * n * 6, n, long, first, d });
}
const body = cases.map(({ text, width }, i) => `<w:p><w:pPr><w:spacing w:before="0" w:after="0"/><w:jc w:val="both"/>${i < cases.length - 1 ? `<w:sectPr>${sect(width)}</w:sectPr>` : ''}</w:pPr><w:r><w:t>${text}</w:t></w:r></w:p>`).join('');
const lines = letters(docx(body, { font: 'Liberation Mono', size: 20, section: sect(cases.at(-1)!.width) }));
const pages = Map.groupBy(lines, ({ page }) => page);
for (const [key, group] of Map.groupBy(cases.entries(), ([, { n, long, first }]) => `${n} spaces, last word ${long}, first ${first}`)) {
  const fits = group.filter(([i]) => { const page = pages.get(i)!, y = page[0]!.letters[0]!.y; return page.some(({ letters }) => letters.some((l) => l.text === 'z' && Math.abs(l.y - y) < 2)); }).map(([, one]) => one);
  const last = fits.at(-1);
  if (!last) { console.log(key, 'never'); continue; }
  const { n, long, need, width, d } = last, room = width - (need - (long + 1) * 6);
  console.log(`${key}: up to ${d.toFixed(2)} of a space (${fits.length} fit); shrink ${(need - width).toFixed(1)} pt, or else expand by ${room.toFixed(1)}, ${(room / (n - 1) / 6).toFixed(2)} of a space each; width ${width.toFixed(0)}`);
}
