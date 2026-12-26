// References that Word itself made. One of the corpus' sources, docx-js, keeps beside its trial documents the PDFs that
// Word 16 for Mac saved of them. Only what is on their pages is looked at: they stay on the server, in
// ~/tenoffice/reference-word/<sha256>/, laid out like the references of render.ts, for `tools/compare/run.ts --word`.
//
//   ./dev long node tools/reference/word.ts      fetches those that are not there yet
import { existsSync } from 'node:fs';
import { mkdir, readdir, readFile, rename, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { type CorpusDocument, readIndex } from '../corpus/index.ts';
import { AGENT, LAB, pool, run } from '../corpus/source.ts';
import { parseBoxes, type ReferenceMeta } from './render.ts';

const SOURCE = 'docx-js', DPI = 96, PICTURES = 20;

interface Tree { readonly tree: readonly { readonly path: string }[] }

async function fetched(url: string): Promise<Response> {
  const response = await fetch(url, { headers: { 'user-agent': AGENT }, signal: AbortSignal.timeout(60_000) });
  if (!response.ok) throw new Error(`${response.status} for ${url}`);
  return response;
}

// Lays out what a program made of a document as a reference: its PDF, the words in it, and pictures of the first pages. False: it was there.
export async function keepPdf({ sha256, path, format }: Pick<CorpusDocument, 'sha256' | 'path' | 'format'>, among: string, program: string, data: () => Promise<Uint8Array>): Promise<boolean> {
  const target = join(LAB, among, sha256), pdf = join(target, 'doc.pdf'), started = Date.now();
  if (existsSync(join(target, 'meta.json'))) return false;
  await mkdir(target, { recursive: true });
  await writeFile(pdf, await data());
  const info = await run('pdfinfo', [pdf], { timeout: 60_000 }), pages = Number(/^Pages:\s+(\d+)/m.exec(info.stdout)?.[1] ?? 0), saved = /^CreationDate:\s+(.*)$/m.exec(info.stdout)?.[1];
  const text = await run('pdftotext', ['-bbox-layout', pdf, '-'], { timeout: 60_000 });
  await run('pdftoppm', ['-png', '-r', String(DPI), '-l', String(PICTURES), pdf, join(target, 'page')], { timeout: 300_000 });
  for (const name of await readdir(target)) {
    const number = /^page-(\d+)\.png$/.exec(name)?.[1];
    if (number) await rename(join(target, name), join(target, `page-${String(Number(number)).padStart(3, '0')}.png`));
  }
  await writeFile(join(target, 'text.json'), JSON.stringify(parseBoxes(text.stdout)));
  const meta: ReferenceMeta = { sha256, path, format, status: 'ok', pages, dpi: DPI, libreoffice: `none: ${program}`, milliseconds: Date.now() - started, rendered: new Date(saved ?? started).toISOString() };
  await writeFile(join(target, 'meta.json'), JSON.stringify(meta, null, '\t'));
  return true;
}

async function main(): Promise<void> {
  const { sources }: { sources: { name: string; git?: { url: string; commit: string } }[] } = JSON.parse(await readFile(join(import.meta.dirname, '../corpus/sources.json'), 'utf8'));
  const { url, commit } = sources.find(({ name }) => name === SOURCE)!.git!, repository = new URL(url).pathname.slice(1);
  const { tree }: Tree = await (await fetched(`https://api.github.com/repos/${repository}/git/trees/${commit}?recursive=1`)).json();
  const there = new Set(tree.map(({ path }) => path)), pdfOf = (path: string) => path.replace(/^[^/]*\//, '').replace(/\.docx$/, '.pdf');
  const documents = (await readIndex()).documents.filter(({ source, path }) => source === SOURCE && path.endsWith('.docx') && there.has(pdfOf(path)));
  let count = 0;
  const fetchOne = async (document: CorpusDocument): Promise<void> => {
    if (await keepPdf(document, 'reference-word', 'Word 16 for Mac', async () => new Uint8Array(await (await fetched(`https://raw.githubusercontent.com/${repository}/${commit}/${pdfOf(document.path)}`)).arrayBuffer()))) count++;
  };
  await pool(documents, 3, (document) => fetchOne(document).catch((error: unknown) => console.log(document.path, String(error).split('\n')[0])));
  console.log(`${count} new, ${documents.length} in all`);
}

if (import.meta.main) await main();
