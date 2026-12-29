// Opens any document, of the corpus or not, and gives its pages: file → format → application → layout. A format or a
// layout that has not been written yet is a `NotThere`, so that the tools can say so and go on.
import { existsSync } from 'node:fs';
import { readFile } from 'node:fs/promises';
import { extname, join } from 'node:path';
import { pathToFileURL } from 'node:url';
import type { Format, OfficeDocument, Warning } from '../src/core/document/document.ts';
import type { PageEnvironment } from '../src/core/paint/pages.ts';
import type { Page } from '../src/core/paint/scene.ts';
import { type CorpusDocument, readIndex } from './corpus/index.ts';
import { sniff } from './corpus/sniff.ts';
import { LAB } from './corpus/source.ts';
import { layOutWith } from './lay-out.ts';

export type App = 'word' | 'sheets' | 'slides' | 'visio';
export const APPS: readonly App[] = ['word', 'sheets', 'slides', 'visio'];

const FORMATS: Readonly<Record<App, readonly string[]>> = {
  word: ['docx', 'docm', 'dotx', 'dotm', 'doc', 'dot', 'odt', 'ott', 'fodt', 'rtf', 'epub', 'pages'],
  sheets: ['xlsx', 'xlsm', 'xltx', 'xltm', 'xlsb', 'xls', 'xlt', 'ods', 'ots', 'fods', 'csv', 'tsv', 'slk', 'dif', 'numbers'],
  slides: ['pptx', 'pptm', 'potx', 'potm', 'ppsx', 'ppsm', 'ppt', 'pot', 'pps', 'odp', 'otp', 'fodp'],
  visio: ['vsdx', 'vsdm', 'vstx', 'vstm', 'vssx', 'vssm', 'vsd', 'vss', 'vst', 'vdx', 'vsx', 'vtx', 'excalidraw'],
};

// Which directory of the application reads a format. Those not listed are read by the one of their own name.
const READERS: Readonly<Record<string, string>> = {
  docm: 'docx', dotx: 'docx', dotm: 'docx', 'flat-docx': 'docx', 'xml-word2003': 'wordml', dot: 'doc', ott: 'odt', fodt: 'odt',
  xlsm: 'xlsx', xltx: 'xlsx', xltm: 'xlsx', 'flat-xlsx': 'xlsx', xlt: 'xls', 'xml-excel2003': 'spreadsheetml', ots: 'ods', fods: 'ods', tsv: 'csv',
  pptm: 'pptx', potx: 'pptx', potm: 'pptx', ppsx: 'pptx', ppsm: 'pptx', 'flat-pptx': 'pptx', pot: 'ppt', pps: 'ppt', otp: 'odp', fodp: 'odp',
  vsdm: 'vsdx', vstx: 'vsdx', vstm: 'vsdx', vssx: 'vsdx', vssm: 'vsdx', vss: 'vsd', vst: 'vsd', vsx: 'vdx', vtx: 'vdx',
};

export class NotThere extends Error {
  override name = 'NotThere';
}

export interface OpenedDocument {
  readonly app: App;
  readonly format: string;
  readonly document: OfficeDocument;
  readonly warnings: readonly Warning[];
}

const source = join(import.meta.dirname, '../src');

// Where a part of an application begins, if it has been written.
export const moduleFile = (...path: string[]): string | undefined => [join(source, ...path, 'index.ts'), `${join(source, ...path)}.ts`].find(existsSync);

async function load(...path: string[]): Promise<Record<string, unknown>> {
  const file = moduleFile(...path);
  if (!file) throw new NotThere(`${path.join('/')} is not written yet`);
  return import(pathToFileURL(file).href);
}

// The readers there are, by the extensions of the files they read.
export const readerDirectories = (): { extension: string; app: App; file: string }[] =>
  Object.entries(FORMATS).flatMap(([app, formats]) => formats.flatMap((format) => {
    const file = moduleFile(app, READERS[format] ?? format);
    return file ? [{ extension: format, app: app as App, file }] : [];
  }));

const isFormat = (value: unknown): value is Format<OfficeDocument> => typeof (value as Format<OfficeDocument> | undefined)?.read === 'function';

export async function openDocument(data: Uint8Array, name: string, password?: string): Promise<OpenedDocument> {
  const kind = sniff(Buffer.from(data.buffer, data.byteOffset, data.length), extname(name).slice(1).toLowerCase());
  if (!kind || !APPS.includes(kind.app as App)) throw new Error(`${name} is not an office document`);
  const app = kind.app as App;
  const reader = READERS[kind.format] ?? kind.format;
  const module = await load(app, reader);
  const format = Object.values(module).find(isFormat);
  if (!format) throw new NotThere(`${app}/${reader} exports nothing that reads`);
  const warnings: Warning[] = [];
  const document = await format.read!(data, { password, onWarning: (warning) => warnings.push(warning) });
  return { app, format: kind.format, document, warnings };
}

export async function pagesOf({ app, document }: OpenedDocument, environment: PageEnvironment): Promise<Iterable<Page>> {
  const pages = await layOutWith(await load(app, 'layout'), document, environment);
  if (!pages) throw new NotThere(`${app}/layout exports no pages()`);
  return pages;
}

// ---- finding them ----

let index: Promise<readonly CorpusDocument[]> | undefined;
export const corpus = (): Promise<readonly CorpusDocument[]> => (index ??= readIndex().then(({ documents }) => documents));

export interface DocumentFile {
  readonly path: string;                   // absolute
  readonly sha256?: string;                // of one in the corpus
  readonly password?: string;
}

// By its path, by the start of its hash, or by a part of its path in the corpus.
export async function findDocuments(name: string): Promise<DocumentFile[]> {
  if (existsSync(name)) return [{ path: name }];
  const documents = await corpus();
  const found = /^[0-9a-f]{6,64}$/.test(name) ? documents.filter(({ sha256 }) => sha256.startsWith(name)) : [];
  return (found.length ? found : documents.filter(({ path, copies = [] }) => [path, ...copies].some((path) => path.includes(name))))
    .map(({ path, sha256, password }) => ({ path: join(LAB, 'corpus', path), sha256, password }));
}

export const readDocument = async ({ path, password }: DocumentFile): Promise<OpenedDocument> => openDocument(new Uint8Array(await readFile(path)), path, password);
