// Whether LibreOffice sees the same in a presentation that we saved as .ppt as in the one it comes from. Takes presentations
// of the corpus that LibreOffice has rendered, saves each as .ppt without a change, has LibreOffice render that as well, and
// compares the two: the number of slides, the words, and the pictures of the first slides, also with ours of the original.
//
//   ./dev small node test/ppt-libreoffice.corpus.ts [part of a path] [--files 200] [--formats ppt,pptx,odp] [--pages 6]
//     [--pictures directory]   the worst slides side by side: the original in LibreOffice, saved by us in LibreOffice, ours
//     [--keep file.json]       what it has so far, after every few files; with it a run that was stopped goes on from there
import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { parseArgs } from 'node:util';
import { loadImage } from '@napi-rs/canvas';
import { DocumentError } from '../src/core/error.ts';
import { read, write } from '../src/slides/files.ts';
import { layOut, pdfOf, picturesOf, rasterized } from '../tools/compare/ours.ts';
import { wordsInFile } from '../tools/compare/pdf-words.ts';
import { likeness, strangeness, type Pixels } from '../tools/compare/pictures.ts';
import { hasReference, referenceOf } from '../tools/compare/reference.ts';
import { varied } from '../tools/compare/sample.ts';
import { compareWords, matchWords, quantile, type Word } from '../tools/compare/words.ts';
import type { CorpusDocument } from '../tools/corpus/index.ts';
import { LAB } from '../tools/corpus/source.ts';
import { corpus, openDocument } from '../tools/documents.ts';
import { canvas } from '../tools/environment.ts';
import { renderAll, type ReferenceMeta } from '../tools/reference/render.ts';

const { values, positionals: [wanted = ''] } = parseArgs({ allowPositionals: true, options: {
  files: { type: 'string', default: '200' }, formats: { type: 'string', default: 'ppt,pptx,odp' }, pages: { type: 'string', default: '6' }, pictures: { type: 'string' }, keep: { type: 'string' }, worst: { type: 'string', default: '20' },
} });
const FORGIVING = 5, TOGETHER = 8, UNSOUND = ['corrupt', 'encrypted', 'expected-fail'];

interface Slide { readonly path: string; readonly page: number; readonly before: number; readonly after: number; readonly strange: number; readonly amiss: number; readonly picture?: string }
interface Seen { readonly path: string; readonly format: string; readonly was: number; readonly is: number; readonly missing: number; readonly extra: number; readonly line: number; readonly gone: string; readonly more: string }
const kept: { slides: Slide[]; seen: Seen[]; failures: string[]; done: string[] } = values.keep && existsSync(values.keep) ? JSON.parse(readFileSync(values.keep, 'utf8')) : { slides: [], seen: [], failures: [], done: [] };
const { slides, seen, failures, done } = kept;

mkdirSync(join(LAB, 'tmp'), { recursive: true });
if (values.pictures) mkdirSync(values.pictures, { recursive: true });
const work = mkdtempSync(join(LAB, 'tmp/ppt-libreoffice-'));
const meta = (directory: string): ReferenceMeta | undefined => (existsSync(join(directory, 'meta.json')) ? JSON.parse(readFileSync(join(directory, 'meta.json'), 'utf8')) : undefined);

async function pictureOf(directory: string, page: number): Promise<Pixels | undefined> {
  const file = join(directory, `page-${String(page + 1).padStart(3, '0')}.png`);
  if (!existsSync(file)) return undefined;
  const image = await loadImage(file), { canvas: sheet, context } = canvas(image.width, image.height);
  sheet.getContext('2d').drawImage(image, 0, 0);
  return context.getImageData(0, 0, image.width, image.height);
}

// A bullet may stand by itself or be one with its word.
const wordsOf = async (directory: string): Promise<Word[]> => (await wordsInFile(join(directory, 'doc.pdf'), 200)).flatMap((word) => {
  const text = word.text.replace(/^[\u2022\u25cf\u25aa\u25a0\u2013\ue000-\uf8ff]/, '');
  return text ? [{ ...word, text }] : [];
});

function unmatched(after: readonly Word[], before: readonly Word[]): Pick<Seen, 'gone' | 'more'> {
  const pairs = matchWords(after, before), known = new Set(pairs.map(([i]) => i)), there = new Set(pairs.map(([, j]) => j)), said = (words: readonly Word[]): string => words.slice(0, 8).map(({ text, page }) => `${text} (${page + 1})`).join(' ');
  return { gone: said(before.filter((_, j) => !there.has(j))), more: said(after.filter((_, i) => !known.has(i))) };
}

// Next to each other, half as large.
function beside(pictures: readonly Pixels[], file: string): void {
  const width = Math.ceil(pictures[0]!.width / 2), height = Math.ceil(pictures[0]!.height / 2), { canvas: sheet } = canvas(width * pictures.length + 8 * (pictures.length - 1), height), all = sheet.getContext('2d');
  for (const [i, picture] of pictures.entries()) {
    const { canvas: one, context } = canvas(picture.width, picture.height), data = context.createImageData(picture.width, picture.height);
    data.data.set(picture.data);
    context.putImageData(data, 0, 0);
    all.drawImage(one, i * (width + 8), 0, width, height);
  }
  writeFileSync(file, sheet.toBuffer('image/png'));
}

const rendered = (await corpus()).filter(({ app, format, path, flags, password, sha256 }) => app === 'slides' && values.formats.split(',').includes(format) && path.includes(wanted)
  && password === undefined && !flags.some((flag) => UNSOUND.includes(flag)) && hasReference(sha256) && existsSync(join(LAB, 'corpus', path)));
const chosen = varied(rendered).slice(0, Number(values.files)).filter(({ path }) => !done.includes(path)), saved: (CorpusDocument & { readonly from: CorpusDocument })[] = [];

async function compare({ from, sha256 }: (typeof saved)[number]): Promise<void> {
  const [old, now] = [referenceOf(from.sha256), join(work, 'rendered', sha256)], [was, is] = [meta(old), meta(now)];
  if (was?.status !== 'ok') return;
  if (is?.status !== 'ok') { failures.push(`${from.path}: LibreOffice says ${is?.status} ${is?.error ?? ''}`); return; }
  const [before, after] = [await wordsOf(old), await wordsOf(now)], words = compareWords(after, before);
  seen.push({ path: from.path, format: from.format, was: was.pages ?? 0, is: is.pages ?? 0, missing: before.length ? words.missing : 0, extra: before.length ? words.extra : Number(after.length > 0), line: before.length ? words.line : 1, ...unmatched(after, before) });
  const opened = await openDocument(new Uint8Array(readFileSync(join(LAB, 'corpus', from.path))), from.path), most = Number(values.pages);
  const pages = await layOut(opened, most, { now: new Date(was.rendered), likeLibreOffice: true }), ours = pages.length ? await rasterized(pdfOf(pages, await picturesOf(opened, pages)), was.dpi ?? 96) : [];
  for (let page = 0; page < most; page++) {
    const [one, other, our] = [await pictureOf(old, page), await pictureOf(now, page), ours[page]];
    if (!one || !other || !our) break;
    const [strange, amiss] = [strangeness(other, one), strangeness(other, one, FORGIVING)], name = `${from.path.split('/').at(-1)}-${page + 1}.png`;
    const picture = values.pictures && (strange > 0.05 || amiss > 0.02) ? join(values.pictures, name) : undefined;
    if (picture) beside([one, other, our], picture);
    slides.push({ path: from.path, page: page + 1, before: likeness(our, one), after: likeness(our, other), strange, amiss, ...(picture && { picture }) });
  }
}

try {
  for (let at = 0; at < chosen.length; at += TOGETHER) {
    saved.length = 0;
    for (const from of chosen.slice(at, at + TOGETHER)) {
      try {
        const data = await write(await read(new Uint8Array(readFileSync(join(LAB, 'corpus', from.path))), { name: from.path }), 'ppt'), sha256 = createHash('sha256').update(data).digest('hex');
        writeFileSync(join(work, `${sha256}.ppt`), data);
        saved.push({ ...from, from, sha256, path: `${sha256}.ppt`, size: data.length, format: 'ppt' });
      } catch (error) { failures.push(`${from.path}: ${error instanceof DocumentError ? 'refused, ' : ''}${String(error).slice(0, 200)}`); }
    }
    await renderAll(saved, { corpus: work, output: join(work, 'rendered'), temporary: join(work, 'tmp'), jobs: 2, imagePages: Number(values.pages), log: () => {} });
    for (const one of saved) await compare(one).catch((error: unknown) => { failures.push(`${one.from.path}: ${String((error as Error).stack ?? error).slice(0, 300)}`); });
    for (const { sha256 } of saved) for (const file of [`${sha256}.ppt`, `rendered/${sha256}`]) rmSync(join(work, file), { recursive: true, force: true });
    done.push(...chosen.slice(at, at + TOGETHER).map(({ path }) => path));
    if (values.keep) writeFileSync(values.keep, JSON.stringify(kept));
  }
} finally { rmSync(work, { recursive: true, force: true }); }

// ---- what came of it ----

const share = (part: number, all: number): string => `${part} of ${all}`, mean = (list: readonly number[]): string => (list.length ? (100 * list.reduce((sum, value) => sum + value, 0) / list.length).toFixed(1) : '-');
for (const [format, some] of [...Map.groupBy(seen, ({ format }) => format), ['all', seen] as const]) {
  const paths = new Set(some.map(({ path }) => path)), these = slides.filter(({ path }) => paths.has(path));
  console.log(`${format}: ${share(some.filter(({ was, is }) => was === is).length, some.length)} have as many slides, ${share(some.filter(({ missing, extra }) => !missing && !extra).length, some.length)} the same words, `
    + `${mean(some.map(({ line }) => line))} % of them in the same line; ${these.length} pictures are like ours by ${mean(these.map(({ before }) => before))} before and by ${mean(these.map(({ after }) => after))} after, `
    + `${these.filter(({ strange }) => strange <= 0.02).length} look the same in LibreOffice, ${these.filter(({ amiss }) => amiss > 0.1).length} clearly do not; `
    + `median of what is strange ${(quantile(these.map(({ strange }) => strange), 0.5) ?? 0).toFixed(4)}, nine of ten below ${(quantile(these.map(({ strange }) => strange), 0.9) ?? 0).toFixed(3)}`);
}
for (const line of failures) console.log(line);
for (const { path, was, is } of seen.filter(({ was, is }) => was !== is)) console.log(`slides ${was} → ${is}: ${path}`);
for (const { path, missing, extra, gone, more } of seen.filter(({ missing, extra }) => missing || extra).sort((a, b) => b.missing + b.extra - a.missing - a.extra).slice(0, Number(values.worst))) {
  console.log(`words: ${(100 * missing).toFixed(1)} % missing, ${(100 * extra).toFixed(1)} % more: ${path}\n      gone: ${gone}\n      more: ${more}`);
}
for (const { path, page, before, after, strange, amiss } of slides.toSorted((a, b) => b.amiss + b.strange - a.amiss - a.strange).slice(0, Number(values.worst))) {
  console.log(`strange ${strange.toFixed(3)}, amiss ${amiss.toFixed(3)}, ours ${before.toFixed(3)} → ${after.toFixed(3)}: ${path} slide ${page}`);
}
