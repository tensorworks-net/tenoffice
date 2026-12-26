// What a run of comparisons found: as text for the terminal, as JSON to compare the next run with, and as a page of
// pictures of the worst.
import { createHash } from 'node:crypto';
import { mkdir, readdir, readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { APP_OF } from '../corpus/sniff.ts';
import { type Result, type Verdict, verdictOf } from './measure.ts';
import { quantile } from './words.ts';

// How the words are measured. A run that did it in another way is not compared with, for the same pages have other scores.
const LINES = 'by the lines they stand on';
const SHEETS = `${LINES}, and sheets with the rows and columns of LibreOffice, whose digits are whole twips wide`;
const measured = (results: readonly Result[]): string => (results.some(({ format }) => APP_OF.get(format) === 'sheets') ? SHEETS : LINES);

// Smaller changes of the measure move the scores too, and nobody would remember to say so. So a run also keeps what the files
// were that make the measure, and is compared with one that had others, but not without a word about it.
const MEASURE = ['measure', 'words', 'pdf-words', 'pictures', 'ours', 'as-in-libreoffice', 'moment'] as const;
export type Measure = Readonly<Record<string, string>>; // digests of these files by their names
export const measureNow = async (): Promise<Measure> => Object.fromEntries(await Promise.all(MEASURE.map(async (name) =>
  [name, createHash('sha256').update(await readFile(join(import.meta.dirname, `${name}.ts`))).digest('hex').slice(0, 12)] as const)));

export interface Run {
  readonly name: string;                   // when it was
  readonly measured?: string;              // before it was kept: by boxes, as high as the PDF says that the font is
  readonly measure?: Measure;
  readonly results: readonly Result[];
}

export async function keep(directory: string, name: string, results: readonly Result[], measure?: Measure): Promise<void> {
  await mkdir(directory, { recursive: true });
  await writeFile(join(directory, `${name}.json`), JSON.stringify({ name, measured: measured(results), ...(measure && { measure }), results } satisfies Run));
}

// The last run with at least half of these documents in it, for others run it too, and with other formats; or the one
// whose name begins with `wanted`. Documents whose reference has been made again since do not count.
export async function previous(directory: string, results: readonly Result[], wanted = ''): Promise<Run | undefined> {
  const names = (await readdir(directory).catch(() => [])).filter((name) => name.endsWith('.json') && name.startsWith(wanted)).sort().reverse();
  for (const name of names) {
    const run: Run = JSON.parse(await readFile(join(directory, name), 'utf8'));
    if (wanted || inBoth(results, run).length * 2 >= results.length) return run;
  }
  return undefined;
}

function inBoth(results: readonly Result[], { results: before }: Run): { readonly now: Result; readonly then: Result }[] {
  const old = new Map(before.flatMap((result) => (isMeasured(result) ? [[result.sha256, result]] : [])));
  return results.flatMap((now) => { const then = old.get(now.sha256); return then && then.reference === now.reference ? [{ now, then }] : []; });
}

export const worstPage = ({ strange = [] }: Result): number => Math.max(0, strange.indexOf(Math.max(...strange)));

// ---- text ----

const mean = (values: readonly number[]): number => values.reduce((sum, value) => sum + value, 0) / (values.length || 1);
const percent = (part: number): string => `${(part * 100).toFixed(part > 0.995 && part < 1 ? 1 : 0)}%`;
const points = (length: number | undefined): string => (length === undefined ? '–' : `${length.toFixed(1)} pt`);
const signed = (value: number): string => `${value < 0 ? '−' : '+'}${Math.abs(value).toFixed(1)}`;

function counted<T>(items: readonly T[], key: (item: T) => string): [string, T[]][] {
  return [...Map.groupBy(items, key)].sort(([, a], [, b]) => b.length - a.length);
}

// How many are of each kind, for a mean does not tell whether all are a little off or a few are all wrong.
const KINDS: Readonly<Record<Verdict, string>> = { same: 'as good as the same', near: 'near', wrong: 'clearly wrong' };
const verdicts = (results: readonly Result[]): string => {
  const found = Map.groupBy(results.filter(({ status }) => status !== 'missing'), verdictOf); // those are not wrong yet
  return Object.entries(KINDS).map(([kind, name]) => `${found.get(kind as Verdict)?.length ?? 0} ${name}`).join(', ');
};

const isMeasured = ({ status }: Result): boolean => status !== 'changing' && status !== 'empty';

export function summary(all: readonly Result[], before?: Run, measure: Measure = {}): string {
  const results = all.filter(isMeasured), changing = all.filter(({ status }) => status === 'changing'), empty = all.filter(({ status }) => status === 'empty').length;
  const good = results.filter(({ status }) => status === 'ok');
  const lines = [`${results.length} documents, score ${mean(results.map(({ score }) => score)).toFixed(1)}   ${counted(results, ({ status }) => status).map(([status, { length }]) => `${status} ${length}`).join(' · ')}`];
  lines.push(`  ${verdicts(results)}`);
  if (changing.length) lines.push(`  and ${changing.length} left out that change with the time of day or with random numbers: ${changing.slice(0, 5).map(({ path }) => path).join('  ')}${changing.length > 5 ? ' …' : ''}`);
  if (empty) lines.push(`  and ${empty} left out that ${empty > 1 ? 'have' : 'has'} no slides`);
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
  if (before) lines.push('', ...changes(results, before, measure));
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

function changes(results: readonly Result[], before: Run, measure: Measure): string[] {
  const how = measured(results);
  if (!before.measured?.startsWith(how)) return [`Not compared with ${before.name}: since then words are measured ${how}, which alone changes the scores`];
  const others = Object.keys(measure).filter((name) => measure[name] !== before.measure?.[name]);
  const both = inBoth(results, before).map(({ now, then }) => ({ now, then, by: now.score - then.score }));
  const remade = before.results.filter(({ sha256 }) => results.some((now) => now.sha256 === sha256)).length - both.length;
  const moved = both.filter(({ by }) => Math.abs(by) >= 1).sort((a, b) => a.by - b.by);
  const show = ({ now, then, by }: (typeof both)[number]) => `  ${signed(by).padStart(6)}  ${now.path}   ${then.status === now.status ? '' : `${then.status} → `}${troubles(now).join(', ')}`;
  const worse = moved.filter(({ by }) => by < 0), better = moved.filter(({ by }) => by > 0).reverse();
  return [
    `Since ${before.name}: ${signed(mean(both.map(({ by }) => by)))} over the ${both.length} documents in both, ${better.length} better, ${worse.length} worse${remade ? `; not ${remade} whose reference has been made again` : ''}`,
    ...others.length ? [`  CAREFUL: the measure is not the same (${before.measure ? `changed since: ${others.join(', ')}` : 'that run did not keep which it was'}), so some of this may be no change of ours`] : [],
    `  now ${verdicts(both.map(({ now }) => now))}; then ${verdicts(both.map(({ then }) => then))}`,
    ...worse.length ? ['Worse', ...worse.slice(0, 10).map(show)] : [],
    ...better.length ? ['Better', ...better.slice(0, 5).map(show)] : [],
  ];
}

// All about one document, for whoever works on it.
export function details(result: Result): string {
  const { sha256, path, score, status, error, pages, expectedPages, text, looks = [], strange = [], time, warnings = [] } = result;
  if (status === 'empty') return `${path}\n  ${sha256.slice(0, 12)}   not measured: it has no slides`;
  if (status === 'changing') return `${path}\n  ${sha256.slice(0, 12)}   not measured: its pages change with the time of day or with random numbers`;
  const lines = [`${path}\n  ${sha256.slice(0, 12)}   score ${score}, ${KINDS[verdictOf(result)]}`];
  if (status !== 'ok') return [...lines, `  ${status}: ${error}`].join('\n');
  lines.push(`  pages    ${pages} for ${expectedPages}${result.size ? '' : ', not of the right size'}${looks.length ? `, looks ${looks.join(' ')}, strange ${strange.map(percent).join(' ')}` : ''}`);
  if (text?.words) {
    lines.push(
      `  words    ${text.words}: right page ${percent(text.page)}, right line ${percent(text.line)}, line starts kept ${percent(text.breaks)}, missing ${percent(text.missing)}, extra ${percent(text.extra)}`,
      `  off by   median ${points(text.median)}, 95% within ${points(text.p95)}, ${percent(text.close)} within 1 pt; mostly ${signed(text.dx ?? 0)} across, ${signed(text.dy ?? 0)} down`,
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
