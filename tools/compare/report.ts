// What a run of comparisons found: as text for the terminal, as JSON to compare the next run with, and as a page of
// pictures of the worst.
import { mkdir, readdir, readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import type { Result } from './measure.ts';
import { quantile } from './words.ts';

export interface Run {
  readonly name: string;                   // when it was
  readonly results: readonly Result[];
}

export async function keep(directory: string, name: string, results: readonly Result[]): Promise<void> {
  await mkdir(directory, { recursive: true });
  await writeFile(join(directory, `${name}.json`), JSON.stringify({ name, results } satisfies Run));
}

// The last run with at least half of these documents in it, for others run it too, and with other formats; or the one
// whose name begins with `wanted`.
export async function previous(directory: string, documents: readonly { readonly sha256: string }[], wanted = ''): Promise<Run | undefined> {
  const names = (await readdir(directory).catch(() => [])).filter((name) => name.endsWith('.json') && name.startsWith(wanted)).sort().reverse();
  for (const name of names) {
    const run: Run = JSON.parse(await readFile(join(directory, name), 'utf8')), there = new Set(run.results.map(({ sha256 }) => sha256));
    if (wanted || documents.filter(({ sha256 }) => there.has(sha256)).length * 2 >= documents.length) return run;
  }
  return undefined;
}

export const worstPage = ({ looks = [] }: Result): number => Math.max(0, looks.indexOf(Math.min(...looks)));

// ---- text ----

const mean = (values: readonly number[]): number => values.reduce((sum, value) => sum + value, 0) / (values.length || 1);
const percent = (part: number): string => `${(part * 100).toFixed(part > 0.995 && part < 1 ? 1 : 0)}%`;
const points = (length: number | undefined): string => (length === undefined ? '–' : `${length.toFixed(1)} pt`);
const signed = (value: number): string => `${value < 0 ? '−' : '+'}${Math.abs(value).toFixed(1)}`;

function counted<T>(items: readonly T[], key: (item: T) => string): [string, T[]][] {
  return [...Map.groupBy(items, key)].sort(([, a], [, b]) => b.length - a.length);
}

export function summary(results: readonly Result[], before?: Run): string {
  const good = results.filter(({ status }) => status === 'ok');
  const lines = [`${results.length} documents, score ${mean(results.map(({ score }) => score)).toFixed(1)}   ${counted(results, ({ status }) => status).map(([status, { length }]) => `${status} ${length}`).join(' · ')}`];
  if (good.length) {
    const withText = good.flatMap(({ text }) => (text?.words ? [text] : [])), looks = good.flatMap(({ looks = [] }) => looks);
    const share = (name: 'missing' | 'extra' | 'page' | 'line' | 'breaks') => percent(mean(withText.map((text) => text[name])));
    const middle = (name: 'median' | 'p95') => points(quantile(withText.flatMap((text) => text[name] ?? []), 0.5));
    const times = good.map(({ time }) => time!.open + time!.layout);
    const slowest = good.reduce((a, b) => (a.time!.open + a.time!.layout > b.time!.open + b.time!.layout ? a : b));
    lines.push(
      `  pages    right number ${percent(mean(good.map(({ pages, expectedPages }) => Number(pages === expectedPages))))}, right size ${percent(mean(good.map(({ size }) => Number(size))))}, looks ${mean(looks).toFixed(3)}`,
      `  words    right page ${share('page')}, right line ${share('line')}, line starts kept ${share('breaks')}, missing ${share('missing')}, extra ${share('extra')}`,
      `  off by   median ${middle('median')}, 95% within ${middle('p95')} (in the middle document)`,
      `  time     median ${quantile(times, 0.5)} ms, 95% within ${quantile(times, 0.95)} ms, most ${Math.max(...times)} ms: ${slowest.path}`,
    );
  }
  const formats = counted(results, ({ format }) => format);
  if (formats.length > 1) lines.push(`  formats  ${formats.map(([format, some]) => `${format} ${mean(some.map(({ score }) => score)).toFixed(0)} (${some.length})`).join(', ')}`);

  const failed = counted(results.filter(({ status }) => status !== 'ok'), ({ status, error }) => (status === 'timeout' ? 'timeout' : error ?? status));
  if (failed.length) {
    lines.push('', 'Failures');
    for (const [error, some] of failed.slice(0, 15)) lines.push(`  ${String(some.length).padStart(4)} × ${error}`, `         ${some.slice(0, 3).map(({ path }) => path).join('  ')}`);
    if (failed.length > 15) lines.push(`       and ${failed.length - 15} other kinds`);
  }
  if (good.length) lines.push('', 'Worst', ...good.slice(0, 12).map(line));
  if (before) lines.push('', ...changes(results, before));
  return lines.join('\n');
}

const line = (result: Result): string => `  ${result.score.toFixed(1).padStart(5)}  ${result.path}   ${troubles(result).join(', ')}`;

// What is wrong with it, the most telling first.
function troubles({ status, error, pages, expectedPages, size, text, looks = [] }: Result): string[] {
  if (status !== 'ok') return [error ?? status];
  const found: string[] = [];
  if (pages !== expectedPages) found.push(`${pages} pages for ${expectedPages}`);
  if (!size) found.push('page size');
  if (text?.words) {
    if (text.missing > 0.02) found.push(`${percent(text.missing)} of words missing`);
    if (text.extra > 0.02) found.push(`${percent(text.extra)} too many`);
    if (text.line < 0.98) found.push(`${percent(text.line)} on their line`);
    if (text.median !== undefined && text.median > 1) found.push(`off by ${points(text.median)}`);
  }
  if (looks.length && mean(looks) < 0.9) found.push(`looks ${mean(looks).toFixed(2)}`);
  return found;
}

function changes(results: readonly Result[], before: Run): string[] {
  const old = new Map(before.results.map((result) => [result.sha256, result]));
  const both = results.flatMap((now) => { const then = old.get(now.sha256); return then ? [{ now, by: now.score - then.score, then }] : []; });
  const moved = both.filter(({ by }) => Math.abs(by) >= 1).sort((a, b) => a.by - b.by);
  const show = ({ now, then, by }: (typeof both)[number]) => `  ${signed(by).padStart(6)}  ${now.path}   ${then.status === now.status ? '' : `${then.status} → `}${troubles(now).join(', ')}`;
  const worse = moved.filter(({ by }) => by < 0), better = moved.filter(({ by }) => by > 0).reverse();
  return [
    `Since ${before.name}: ${signed(mean(both.map(({ by }) => by)))} over the ${both.length} documents in both, ${better.length} better, ${worse.length} worse`,
    ...worse.length ? ['Worse', ...worse.slice(0, 10).map(show)] : [],
    ...better.length ? ['Better', ...better.slice(0, 5).map(show)] : [],
  ];
}

// All about one document, for whoever works on it.
export function details(result: Result): string {
  const { sha256, path, score, status, error, pages, expectedPages, text, looks = [], time, warnings = [] } = result;
  const lines = [`${path}\n  ${sha256.slice(0, 12)}   score ${score}`];
  if (status !== 'ok') return [...lines, `  ${status}: ${error}`].join('\n');
  lines.push(`  pages    ${pages} for ${expectedPages}${result.size ? '' : ', not of the right size'}${looks.length ? `, looks ${looks.join(' ')}` : ''}`);
  if (text?.words) {
    lines.push(
      `  words    ${text.words}: right page ${percent(text.page)}, right line ${percent(text.line)}, line starts kept ${percent(text.breaks)}, missing ${percent(text.missing)}, extra ${percent(text.extra)}`,
      `  off by   median ${points(text.median)}, 95% within ${points(text.p95)}; mostly ${signed(text.dx ?? 0)} across, ${signed(text.dy ?? 0)} down`,
    );
  }
  if (text?.first) {
    const { text: word, page, at, ours } = text.first;
    const place = (x: number, y: number) => `${x.toFixed(1)}, ${y.toFixed(1)}`;
    lines.push(`  first    “${word}” is on page ${page} at ${place(...at)}; ours ${ours ? `${ours[0] === page ? 'at' : `on page ${ours[0]} at`} ${place(ours[1], ours[2])}` : 'has none'}`);
  }
  if (time) lines.push(`  time     open ${time.open} ms, layout ${time.layout} ms, paint ${time.paint} ms`);
  for (const warning of warnings.slice(0, 5)) lines.push(`  warning  ${warning}`);
  return lines.join('\n');
}

// ---- pictures ----

const escaped = (text: string): string => text.replace(/[&<>"]/g, (character) => `&#${character.charCodeAt(0)};`);

// A page that shows the strips that were made in the directory, reference, ours and both. Gives its path.
export async function contactSheet(directory: string, results: readonly Result[]): Promise<string> {
  const file = join(directory, 'index.html');
  await writeFile(file, `<!doctype html><meta charset="utf-8"><title>The worst</title>
<style>body { font: 14px/1.4 system-ui; margin: 2em; background: #eee } figure { margin: 0 0 2em } img { max-width: 100% }</style>
<p>Reference, ours, and both: blue is missing in ours, orange is too much.</p>
${results.map((result) => `<figure><figcaption><b>${result.score}</b> ${escaped(result.path)}, page ${worstPage(result) + 1} <small>${escaped(troubles(result).join(', '))}</small></figcaption>
<img loading="lazy" src="${result.sha256}.png" alt=""></figure>`).join('\n')}
`);
  return file;
}
