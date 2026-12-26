// A document as a PDF with any of the options of `write(document, 'pdf', …)`, and what other readers find in it:
//
//   node tools/pdf.ts form.docx out.pdf '{ "forms": true, "comments": true, "password": "secret" }'
//
// `attachments` may be names of files. Says the warnings, the size and the time, and what pdf.js sees.
import { existsSync } from 'node:fs';
import { readFile, writeFile } from 'node:fs/promises';
import { homedir } from 'node:os';
import { basename, join } from 'node:path';
import { pathToFileURL } from 'node:url';
import type { AnyDocument, WritePdfOptions } from '../src/index.ts';
import { writePdf } from '../src/write-pdf.ts';
import { findDocuments, readDocument } from './documents.ts';
import { decodeImage, fontsOf, newCanvas } from './environment.ts';

const PDFJS = join(homedir(), 'tenoffice/opt/pdfjs/package/legacy/build/pdf.mjs');

export async function pdfOf(document: AnyDocument, options: Partial<WritePdfOptions> = {}): Promise<Uint8Array<ArrayBuffer>> {
  return writePdf(document, { fonts: fontsOf(document), decode: decodeImage, createCanvas: newCanvas, now: new Date(Date.UTC(2026, 0, 1)), ...options });
}

export interface Seen {
  readonly pages: readonly { readonly text: string; readonly annotations: readonly Record<string, unknown>[] }[];
  readonly outline: number;
  readonly attachments: readonly string[];
  readonly permissions: readonly number[] | null;
  readonly fields: readonly string[];
  readonly title: string | undefined;
}

// What pdf.js, the reader in Firefox, finds. Throws what it throws. Undefined where it is not there.
export async function seenByPdfJs(data: Uint8Array, password?: string): Promise<Seen | undefined> {
  if (!existsSync(PDFJS)) return undefined;
  const { getDocument, VerbosityLevel } = await import(pathToFileURL(PDFJS).href);
  const document = await getDocument({ data: data.slice(), password, verbosity: VerbosityLevel.ERRORS, useSystemFonts: false }).promise;
  const pages: Seen['pages'][number][] = [];
  for (let i = 1; i <= document.numPages; i++) {
    const page = await document.getPage(i), { items } = await page.getTextContent();
    pages.push({ text: items.map(({ str, hasEOL }: { str: string; hasEOL: boolean }) => str + (hasEOL ? '\n' : '')).join(''), annotations: await page.getAnnotations() });
  }
  const { info } = await document.getMetadata();
  const seen = {
    pages, outline: (await document.getOutline())?.length ?? 0, attachments: keysOf(await document.getAttachments()), permissions: (await document.getPermissions()) && [...await document.getPermissions()],
    fields: keysOf(await document.getFieldObjects()), title: info.Title,
  };
  await document.loadingTask.destroy();
  return seen;
}

const keysOf = (all: ReadonlyMap<string, unknown> | object | null): string[] => (all instanceof Map ? [...all.keys()] : Object.keys(all ?? {}));

if (import.meta.main) {
  const [name = '', out, given = '{}'] = process.argv.slice(2), path = existsSync(name) ? name : (await findDocuments(name))[0]?.path;
  if (!path || !out) throw new Error('node tools/pdf.ts <file, or name in the corpus> <out.pdf> [options as JSON]');
  const { attachments = [], ...options } = JSON.parse(given) as Omit<Partial<WritePdfOptions>, 'attachments'> & { readonly attachments?: readonly string[] };
  const { document } = await readDocument({ path }), files = await Promise.all(attachments.map(async (path) => ({ name: basename(path), data: await readFile(path) })));
  const start = performance.now(), data = await pdfOf(document as AnyDocument, { ...options, attachments: files, onWarning: ({ message, where }) => console.log(`! ${message}${where ? ` (${where})` : ''}`) });
  console.log(`${data.length} bytes in ${Math.round(performance.now() - start)} ms`);
  await writeFile(out, data);
  const seen = await seenByPdfJs(data, options.password);
  if (seen) console.log(JSON.stringify({ ...seen, pages: seen.pages.map(({ text, annotations }) => ({ text: text.slice(0, 200), annotations: annotations.map(({ subtype, fieldName, fieldType, fieldValue, contentsObj, titleObj, rect }) => ({ subtype, fieldName, fieldType, fieldValue, contents: contentsObj, title: titleObj, rect })) })) }, null, 1).slice(0, 6000));
}
