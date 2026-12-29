// A damaged document on its whole way: read, laid out, painted, drawn as SVG and PDF, written and read again. Runs in a
// process of its own, for `tools/fuzz.ts` to end it if it does not come back; tells it where it is and what went wrong.
import { TOO_MUCH } from '../../src/core/document/files.ts';
import { DocumentError } from '../../src/core/error.ts';
import type { OfficeDocument } from '../../src/core/document/document.ts';
import { parseXml } from '../../src/core/package/xml.ts';
import { toSvg } from '../../src/core/paint/svg.ts';
import * as sheets from '../../src/sheets/index.ts';
import * as slides from '../../src/slides/index.ts';
import * as visio from '../../src/visio/index.ts';
import * as word from '../../src/word/index.ts';
import { fontsOfPage, layOut, painted, pdfOf, picturesOf } from '../compare/ours.ts';
import type { App, OpenedDocument } from '../documents.ts';

export interface Try { readonly data: Uint8Array; readonly app: App; readonly format: string; readonly name: string }
// What the process says: where it is, or what went wrong there, or that it is done.
export type Said = { readonly step: string } | { readonly step: string; readonly took: string } | { readonly wrong: string; readonly step: string } | { readonly done: 'read' | 'refused'; readonly warned: boolean };

type Library = { read(data: Uint8Array, options?: object): Promise<OfficeDocument>; write(document: OfficeDocument, format: string): Promise<Uint8Array> };
const LIBRARIES = { word, sheets, slides, visio } as unknown as Readonly<Record<App, Library>>;
// Beside its own format a document is written in one very different.
const OTHERS: Readonly<Record<App, readonly string[]>> = { word: ['docx', 'odt', 'rtf', 'html', 'doc', 'md', 'xml-word2003'], sheets: ['xlsx', 'ods', 'xls', 'xlsb', 'html', 'xml-excel2003'], slides: ['pptx', 'odp', 'ppt'], visio: ['vsdx', 'vdx', 'excalidraw'] };
const PAGES = 6, SLOW = 3000, MUCH = 700; // pages of a document, ms of the processor, MB

const OBJECT = Object.getOwnPropertyNames(Object.prototype).length, ARRAY = Object.getOwnPropertyNames(Array.prototype).length;

// Where a document has something other than data, which cannot be sent, stored or compared.
function notPlain(value: unknown, path = 'document', seen = new Set<unknown>()): string | undefined {
  if (typeof value === 'function' || typeof value === 'symbol') return `${path} is a ${typeof value}`;
  if (typeof value !== 'object' || value === null || seen.has(value) || ArrayBuffer.isView(value)) return undefined;
  if (value === Object.prototype) return `${path} is Object.prototype`;
  seen.add(value);
  const prototype: unknown = Object.getPrototypeOf(value);
  if (prototype !== null && typeof prototype === 'object' && prototype !== Object.prototype && !Object.hasOwn(prototype, 'constructor')) return `${path} has another object as its prototype`;
  for (const key of Object.keys(value)) {
    const found = notPlain((value as Record<string, unknown>)[key], `${path}.${key}`.slice(-150), seen);
    if (found) return found;
  }
  return undefined;
}

const where = (error: unknown): string => {
  if (!(error instanceof Error)) return String(error);
  const places = (error.stack ?? '').split('\n').filter((line) => line.includes('/src/')).slice(0, 4).map((line) => line.replace(/^.*?(?:at )?(\S*) ?\(?\S*\/src\//, '$1 ').replace(/:\d+\)?$/, ''));
  return `${error.name}: ${error.message.slice(0, 160)}\n      ${places.join('\n      ')}`;
};

export async function through({ data, app, format, name }: Try, say: (said: Said) => void): Promise<void> {
  const { read, write } = LIBRARIES[app];
  const step = async <T>(name: string, run: () => T | Promise<T>, allowed: (error: DocumentError) => boolean = () => false): Promise<T | undefined> => {
    say({ step: name });
    const start = process.cpuUsage(), before = process.memoryUsage.rss();
    let result: T | undefined, wrong: string | undefined, isRefused = false;
    try { result = await run(); } catch (error) {
      // What `openFile` made of it is no excuse here: somewhere a limit is missing.
      if (error instanceof DocumentError && error.message.endsWith(TOO_MUCH)) wrong = where(error.cause);
      else if (error instanceof DocumentError && allowed(error)) isRefused = true;
      else wrong = where(error);
    }
    const { user, system } = process.cpuUsage(start), ms = (user + system) / 1000, mb = (process.memoryUsage.rss() - before) / 2 ** 20;
    say({ step: name, took: `${ms.toFixed(0)} ms, ${mb.toFixed(0)} MB more${isRefused ? ', refused' : ''}` });
    if (wrong) say({ step: name, wrong });
    if (ms > SLOW) say({ step: name, wrong: `slow: ${(ms / 1000).toFixed(0)} s` });
    if (mb > MUCH) say({ step: name, wrong: `much memory: ${(mb / 100).toFixed(0)}00 MB` });
    if (Object.getOwnPropertyNames(Object.prototype).length !== OBJECT || Object.getOwnPropertyNames(Array.prototype).length !== ARRAY) {
      say({ step: name, wrong: 'something was added to Object.prototype' });
      process.exit(1);
    }
    return result;
  };

  let warned = false;
  const options = { name, onWarning: () => { warned = true; } };
  const document = await step('read', () => read(data, options), () => true);
  if (!document) return say({ done: 'refused', warned });
  const odd = notPlain(document);
  if (odd) say({ step: 'read', wrong: odd });

  const opened: OpenedDocument = { app, format, document, warnings: [] };
  const pages = await step('lay out', () => layOut(opened, PAGES, { fileName: name, now: new Date(0) })) ?? [];
  const images = await step('pictures', () => picturesOf(opened, pages));
  if (images) {
    await step('paint', () => { for (const page of pages) if (page.width * page.height < 4e6) painted(page, images, 48); });
    await step('svg', () => { for (const page of pages) parseXml(toSvg(page, { images, fonts: fontsOfPage(page) })); });
    await step('pdf', () => pdfOf(pages, images, { properties: document.properties }));
  }

  const others = OTHERS[app].filter((other) => other !== format), other = others[data.length % others.length]!;
  for (const one of [format, other]) {
    const written = await step(`write ${one}`, () => write(document, one), ({ reason }) => reason === 'unsupported');
    if (written) await step(`read the ${one} written`, () => read(written, { name: `x.${one}` }));
  }
  say({ done: 'read', warned });
}

// Engines take only so many arguments, Safari 65,536 of them: `list.push(...more)` and `Math.max(...list)` fail for lists that
// are longer, and documents have such. Here they fail already for some that a small file makes.
const MOST_ARGUMENTS = 9000;
function limitArguments<T extends object>(owner: T, ...names: readonly (keyof T & string)[]): void {
  for (const name of names) {
    const own = owner[name] as (...values: unknown[]) => unknown;
    owner[name] = function (this: unknown, first: unknown) {
      const { length } = arguments;
      if (length === 1) return own.call(this, first);   // nearly always, and it has to stay quick
      if (length > MOST_ARGUMENTS) throw new RangeError(`${name} gets ${length} arguments`);
      return Reflect.apply(own, this, arguments);
    } as T[typeof name];
  }
}
if (process.argv.includes('--lists')) {
  limitArguments(Math, 'max', 'min', 'hypot');
  limitArguments(Array.prototype as unknown[], 'push', 'unshift', 'splice');
}

if (process.send) {
  process.on('message', (one: Try) => void through(one, (said) => process.send!(said)));
  process.send({ ready: true });
}
