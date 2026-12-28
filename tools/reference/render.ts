/**
 * Renders corpus documents with LibreOffice, as the reference our own renderer is compared with. For every document
 * `<output>/<sha256>/` gets:
 *
 *   doc.pdf          LibreOffice's PDF export
 *   page-001.png …   the first pages at 96 dpi
 *   text.json        page sizes and every word with its box, in points (ReferenceText)
 *   meta.json        page count, versions, fonts, sheets, time, failure (ReferenceMeta); written last, marks it done
 *   values/001.csv … spreadsheets: each sheet's values in full precision
 *   shown/001.csv …  spreadsheets: each sheet as its number formats show it
 *
 *   node render.ts --limit 300         # a varied sample: every format, from many sources
 *   node render.ts                     # everything; what has a meta.json is skipped
 *   node render.ts --format rtf --source rtfpipe --limit 10
 *   node render.ts --retry timeout     # once more those that ended this way
 *   node render.ts status
 */
import { mkdir, mkdtemp, readFile, readdir, rename, rm, writeFile, copyFile } from 'node:fs/promises';
import { availableParallelism, constants } from 'node:os';
import { join } from 'node:path';
import { parseArgs } from 'node:util';
import { readIndex } from '../corpus/index.ts';
import type { CorpusDocument } from '../corpus/index.ts';
import { LAB, pool, run } from '../corpus/source.ts';
import type { RunResult } from '../corpus/source.ts';

/** [text, x0, y0, x1, y1]: points from the page's top left corner. */
export type Word = [string, number, number, number, number];

export interface ReferenceText {
  /** At most `textPages` of them. */
  pages: { width: number; height: number; words: Word[] }[];
}

export type Status = 'ok' | 'failed' | 'timeout' | 'encrypted';

export interface ReferenceMeta {
  sha256: string;
  /** Path in the corpus. */
  path: string;
  format: string;
  status: Status;
  error?: string;
  /** Pages of doc.pdf. */
  pages?: number;
  /** Pages with a PNG. */
  images?: number;
  dpi?: number;
  /** Set when the whole document took too long and only these pages were exported. */
  pageRange?: string;
  /** Fonts LibreOffice embedded. */
  fonts?: string[];
  /** In the document's order; the files are values/<file> and shown/<file>. */
  sheets?: { name: string; file: string }[];
  /** Whether the values and shown directories are complete. */
  sheetsError?: string;
  libreoffice: string;
  milliseconds: number;
  rendered: string;
}

export interface RenderOptions {
  corpus: string;
  output: string;
  /** For work files and LibreOffice profiles; removed at the end. */
  temporary: string;
  soffice?: string;
  fontconfig?: string;
  jobs?: number;
  dpi?: number;
  /** Pages that get a PNG. */
  imagePages?: number;
  /** Pages whose words are kept. */
  textPages?: number;
  /** Whether the values of spreadsheets are exported as well, which takes two conversions more. */
  values?: boolean;
  /** Milliseconds of processor time for one conversion. */
  timeout?: number;
  /** How many times that it may take by the clock. */
  patience?: number;
  /** Bytes of address space one program may use. */
  memory?: number;
  /** Largest file one program may write. */
  fileSize?: number;
  log?: (line: string) => void;
}

export const DEFAULTS = {
  soffice: 'soffice',
  fontconfig: join(LAB, 'fonts.conf'),
  jobs: Math.max(1, availableParallelism() - 1),
  dpi: 96,
  imagePages: 20,
  textPages: 200,
  values: true,
  timeout: 90_000,
  patience: 15,
  memory: 6 * 2 ** 30,
  fileSize: 2 ** 30,
  log: (_: string) => {},
};

type Settings = Required<RenderOptions>;

/** Extension that makes LibreOffice pick the right importer, for formats that are not their own extension. */
const EXTENSIONS: Record<string, string> = {
  'xml-excel2003': 'xml',
  'xml-word2003': 'xml',
  'flat-docx': 'xml',
  'flat-xlsx': 'xml',
  'flat-pptx': 'xml',
};

const PDF_FILTERS = { word: 'writer_pdf_Export', sheets: 'calc_pdf_Export', slides: 'impress_pdf_Export', visio: 'draw_pdf_Export' };

/** No macros, no recovery of what was killed, no greeting. */
const PROFILE = `<?xml version="1.0" encoding="UTF-8"?>
<oor:items xmlns:oor="http://openoffice.org/2001/registry" xmlns:xs="http://www.w3.org/2001/XMLSchema" xmlns:xsi="http://www.w3.org/2001/XMLSchema-instance">
${[
  ['Common/Security/Scripting', 'MacroSecurityLevel', '3'],
  ['Common/Security/Scripting', 'DisableMacrosExecution', 'true'],
  // Nothing is fetched for a document. Not DisableActiveContent, which leaves out charts and embedded objects as well.
  ['Common/Security/Scripting', 'BlockUntrustedRefererLinks', 'true'],
  ['Common/Misc', 'FirstRun', 'false'],
  ['Common/Save/Document', 'AutoSave', 'false'],
  ['Recovery/RecoveryInfo', 'Enabled', 'false'],
  ['Recovery/AutoSave', 'Enabled', 'false'],
  ["Jobs/Jobs/org.openoffice.Office.Jobs:Job['UpdateCheck']/Arguments", 'AutoCheckEnabled', 'false'],
]
  .map(
    ([path, name, value]) =>
      `<item oor:path="/org.openoffice.Office.${path}"><prop oor:name="${name}" oor:op="fuse"><value>${value}</value></prop></item>`,
  )
  .join('\n')}
</oor:items>
`;

/** One from each list in turn, until all are used up. */
function interleave<T>(lists: T[][]): T[] {
  const longest = Math.max(0, ...lists.map((list) => list.length));
  return Array.from({ length: longest }, (_, i) => lists.flatMap((list) => list.slice(i, i + 1))).flat();
}

/**
 * The most useful documents first: however far the job gets, what is done is a varied sample. The formats take turns, within
 * a format its sources, and within a source the hash decides, so that sizes are mixed. Damaged and encrypted ones come last.
 */
export function schedule(documents: CorpusDocument[]): CorpusDocument[] {
  const byHash = [...documents].sort((a, b) => (a.sha256 < b.sha256 ? -1 : 1));
  const groups = (list: CorpusDocument[], key: 'format' | 'source') => [...Map.groupBy(list, (document) => document[key]).values()];
  const varied = (list: CorpusDocument[]) =>
    interleave(groups(list, 'format').map((format) => interleave(groups(format, 'source'))));
  const last = (document: CorpusDocument) =>
    document.flags.some((flag) => ['corrupt', 'expected-fail', 'encrypted'].includes(flag));
  return [...varied(byHash.filter((document) => !last(document))), ...varied(byHash.filter(last))];
}

export const unescapeXml = (text: string) =>
  text.replace(/&(?:#(\d+)|#x([\da-f]+)|(\w+));/gi, (all, decimal, hex, name) =>
    decimal
      ? String.fromCodePoint(Number(decimal))
      : hex
        ? String.fromCodePoint(parseInt(hex, 16))
        : ({ lt: '<', gt: '>', amp: '&', quot: '"', apos: "'" }[name as string] ?? all),
  );

const round = (value: string | undefined) => Math.round(Number(value) * 1000) / 1000;

/** Reads the output of `pdftotext -bbox-layout`. */
export function parseBoxes(html: string): ReferenceText {
  const pages: ReferenceText['pages'] = [];
  for (const match of html.matchAll(
    /<page width="([\d.]+)" height="([\d.]+)"|<word xMin="([-\d.]+)" yMin="([-\d.]+)" xMax="([-\d.]+)" yMax="([-\d.]+)"[^>]*>([^<]*)</g,
  )) {
    if (match[1]) pages.push({ width: round(match[1]), height: round(match[2]), words: [] });
    else
      pages.at(-1)?.words.push([unescapeXml(match[7] ?? ''), round(match[3]), round(match[4]), round(match[5]), round(match[6])]);
  }
  return { pages };
}

/** Runs programs for one worker: limited in time, memory and output, and with the lab's fonts only. */
class Worker {
  readonly directory: string;
  readonly settings: Settings;
  #profile = 0;

  constructor(directory: string, settings: Settings) {
    this.directory = directory;
    this.settings = settings;
  }

  async limited(command: string, args: string[]): Promise<RunResult> {
    const { memory, fileSize, timeout, patience, fontconfig } = this.settings;
    const environment = {
      FONTCONFIG_FILE: fontconfig,
      TMPDIR: this.directory,
      HOME: this.directory,
      SAL_USE_VCLPLUGIN: 'svp',
      LC_ALL: 'C.UTF-8',
      TZ: 'UTC',
    };
    // Processor time, since the machine is shared: how long something takes by the clock says little about the document.
    const seconds = Math.ceil(timeout / 1000);
    const limits = [`--cpu=${seconds}:${seconds}`, `--as=${memory}`, `--fsize=${fileSize}`, '--core=0'];
    // Documents can come from anywhere and link to anything: no network, whatever the settings of LibreOffice say.
    const alone = ['bwrap', '--dev-bind', '/', '/', '--unshare-net', '--die-with-parent'];
    const result = await run('prlimit', [...limits, ...alone, command, ...args], {
      timeout: timeout * patience,
      lenient: true,
      env: environment,
    });
    // A program that cannot be started says nothing about the document, and must not be kept as its result.
    if (result.code === 126 || result.code === 127) throw new Error(`${command} does not start: ${result.stderr.trim()}`);
    // Equal limits kill at once. After a warning (SIGXCPU) LibreOffice would abort, which looks like a crash of its own. Its
    // launcher turns the signal into an exit code. Running the job out of memory ends the same way.
    const overran = result.signal === 'SIGKILL' || result.code === 128 + constants.signals.SIGKILL;
    return { ...result, timedOut: result.timedOut || overran };
  }

  /** A profile of its own, a new one after LibreOffice was killed while using it. */
  async profile(): Promise<string> {
    const directory = join(this.directory, `profile-${this.#profile}`);
    await mkdir(join(directory, 'user'), { recursive: true });
    await writeFile(join(directory, 'user/registrymodifications.xcu'), PROFILE, { flag: 'wx' }).catch(() => {});
    return directory;
  }

  /** Converts into a new directory, and gives what LibreOffice says. */
  async convert(file: string, to: string, output: string): Promise<RunResult> {
    const profile = await this.profile();
    const args = [
      `-env:UserInstallation=file://${profile}`,
      '--headless',
      '--norestore',
      '--nolockcheck',
      '--convert-to',
      to,
      '--outdir',
      output,
      file,
    ];
    const result = await this.limited(this.settings.soffice, args);
    if (result.timedOut || result.code !== 0) {
      this.#profile++;
      await rm(profile, { recursive: true, force: true });
    }
    return result;
  }
}

const describe = (result: RunResult) =>
  result.timedOut
    ? 'timeout'
    : `exit ${result.code}: ${`${result.stderr}\n${result.stdout}`
        .split('\n')
        .filter((line) => line.trim() && !line.startsWith('convert '))
        .join(' ')
        .slice(0, 300)}`;

/** One conversion of all sheets; the files are renamed to numbers since sheets may have any name. */
async function exportSheets(
  worker: Worker,
  file: string,
  shown: boolean,
  target: string,
): Promise<{ sheets: { name: string; file: string }[]; error?: string }> {
  const output = join(worker.directory, 'sheets');
  await rm(output, { recursive: true, force: true });
  // Comma, double quote, UTF-8, from row 1, …, numbers unquoted, as shown, no formulas, …, every sheet.
  const result = await worker.convert(
    file,
    `csv:Text - txt - csv (StarCalc):44,34,76,1,,0,false,true,${shown},false,false,-1`,
    output,
  );
  const sheets: { name: string; file: string }[] = [];
  await mkdir(target, { recursive: true });
  for (const [, name = '', path = ''] of result.stdout.matchAll(/^Writing sheet (.*) -> (.*)$/gm)) {
    const file = `${String(sheets.length + 1).padStart(3, '0')}.csv`;
    try {
      await rename(path, join(target, file));
      sheets.push({ name, file });
    } catch {
      return { sheets, error: `${name}: no file` };
    }
  }
  return { sheets, ...(sheets.length && result.code === 0 ? {} : { error: describe(result) }) };
}

/** Renders one document into `target`, which is created at the end, complete. */
export async function render(document: CorpusDocument, worker: Worker, version: string): Promise<ReferenceMeta> {
  const { settings } = worker;
  const started = Date.now();
  const work = join(worker.directory, 'work');
  await rm(work, { recursive: true, force: true });
  await mkdir(join(work, 'out'), { recursive: true });
  const input = join(worker.directory, `doc.${EXTENSIONS[document.format] ?? document.format}`);
  await copyFile(join(settings.corpus, document.path), input);

  const finish = async (status: Status, more: Partial<ReferenceMeta>): Promise<ReferenceMeta> => {
    const meta: ReferenceMeta = {
      sha256: document.sha256,
      path: document.path,
      format: document.format,
      status,
      ...more,
      libreoffice: version,
      milliseconds: Date.now() - started,
      rendered: new Date().toISOString(),
    };
    await rm(input, { force: true });
    await writeFile(join(work, 'out/meta.json'), JSON.stringify(meta, null, '\t'));
    const target = join(settings.output, document.sha256);
    await rm(target, { recursive: true, force: true });
    await rename(join(work, 'out'), target);
    return meta;
  };

  const pdf = join(work, 'pdf');
  let result = await worker.convert(input, 'pdf', pdf);
  let pageRange: string | undefined;
  if (result.timedOut) {
    // Spreadsheets can have thousands of pages: take the first ones.
    pageRange = `1-${settings.imagePages}`;
    const options = JSON.stringify({ PageRange: { type: 'string', value: pageRange } });
    result = await worker.convert(input, `pdf:${PDF_FILTERS[document.app]}:${options}`, pdf);
  }
  const file = (await readdir(pdf).catch(() => [])).find((name) => name.endsWith('.pdf'));
  if (!file)
    return finish(result.timedOut ? 'timeout' : document.flags.includes('encrypted') ? 'encrypted' : 'failed', {
      error: describe(result),
    });
  const output = join(work, 'out/doc.pdf');
  await rename(join(pdf, file), output);

  const info = await worker.limited('pdfinfo', [output]);
  const pages = Number(/^Pages:\s+(\d+)/m.exec(info.stdout)?.[1] ?? 0);
  if (!pages) return finish('failed', { error: `pdfinfo ${describe(info)}` });
  const boxes = join(work, 'boxes.html');
  const text = await worker.limited('pdftotext', ['-bbox-layout', '-l', String(settings.textPages), output, boxes]);
  const found = text.code === 0 ? parseBoxes(await readFile(boxes, 'utf8')) : { pages: [] };
  await writeFile(join(work, 'out/text.json'), JSON.stringify(found));

  // A poster at 96 dpi can take more memory than there is.
  const largest = Math.max(1, ...found.pages.slice(0, settings.imagePages).map(({ width, height }) => Math.max(width, height)));
  const dpi = Math.min(settings.dpi, Math.floor((10_000 / largest) * 72));
  const images = await worker.limited('pdftoppm', [
    '-png',
    '-r',
    String(dpi),
    '-l',
    String(settings.imagePages),
    output,
    join(work, 'page'),
  ]);
  let count = 0;
  for (const name of await readdir(work)) {
    const number = /^page-(\d+)\.png$/.exec(name)?.[1];
    if (!number) continue;
    await rename(join(work, name), join(work, `out/page-${number.replace(/^0+/, '').padStart(3, '0')}.png`));
    count++;
  }
  const fonts = await worker.limited('pdffonts', [output]);
  const names = fonts.stdout
    .split('\n')
    .slice(2)
    .filter(Boolean)
    .map((line) => line.replace(/\s.*/, '').replace(/^[A-Z]{6}\+/, ''));

  const more: Partial<ReferenceMeta> = {
    pages,
    images: count,
    dpi,
    ...(pageRange ? { pageRange } : {}),
    fonts: [...new Set(names)].sort(),
  };
  if (images.code !== 0) more.error = `pdftoppm ${describe(images)}`;
  if (document.app === 'sheets' && settings.values) {
    const values = await exportSheets(worker, input, false, join(work, 'out/values'));
    const shown = await exportSheets(worker, input, true, join(work, 'out/shown'));
    more.sheets = values.sheets;
    const error = values.error ?? shown.error;
    if (error) more.sheetsError = error;
  }
  return finish('ok', more);
}

const readMeta = (output: string, sha256: string): Promise<ReferenceMeta | undefined> =>
  readFile(join(output, sha256, 'meta.json'), 'utf8').then(JSON.parse, () => undefined);

/** Has LibreOffice write documents in another format, each to `<files>/<sha256>.<to>`, and gives the hashes of those that it wrote. */
export async function convertAll(documents: CorpusDocument[], to: string, files: string, options: RenderOptions): Promise<Set<string>> {
  const settings: Settings = { ...DEFAULTS, ...options };
  const written = new Set<string>();
  const workers = await Promise.all(
    Array.from({ length: settings.jobs }, async () => new Worker(await mkdtemp(join(settings.temporary, 'render-')), settings)),
  );
  try {
    await pool(documents, settings.jobs, async ({ path, sha256, format }, index) => {
      const worker = workers[index]!;
      const input = join(worker.directory, `doc.${EXTENSIONS[format] ?? format}`);
      const output = join(worker.directory, 'converted');
      await copyFile(join(settings.corpus, path), input);
      await worker.convert(input, to, output);
      const done = await rename(join(output, `doc.${to}`), join(files, `${sha256}.${to}`)).then(() => true, () => false);
      if (done) written.add(sha256);
      await rm(input, { force: true });
    });
  } finally {
    for (const worker of workers) await rm(worker.directory, { recursive: true, force: true });
  }
  return written;
}

/** Renders the documents that have no reference yet, or whose reference ended with one of `retry`. */
export async function renderAll(
  documents: CorpusDocument[],
  options: RenderOptions & { retry?: Status[] },
): Promise<Record<string, number>> {
  const settings: Settings = { ...DEFAULTS, ...options };
  await mkdir(settings.output, { recursive: true });
  await mkdir(settings.temporary, { recursive: true });
  const done = new Set(await readdir(settings.output));
  const missing: CorpusDocument[] = [];
  for (const document of documents) {
    const meta = done.has(document.sha256) ? await readMeta(settings.output, document.sha256) : undefined;
    if (!meta || options.retry?.includes(meta.status)) missing.push(document);
  }

  const counts: Record<string, number> = {};
  const started = Date.now();
  let finished = 0;
  const workers = await Promise.all(
    Array.from({ length: settings.jobs }, async () => new Worker(await mkdtemp(join(settings.temporary, 'render-')), settings)),
  );
  try {
    // Asked in the same way as for a rendering, so that what is wrong with the installation shows before the first document.
    const answer = missing.length ? await workers[0]!.limited(settings.soffice, ['--version']) : undefined;
    const version = /LibreOffice\D* (\d[\d.]*)/.exec(answer?.stdout ?? '')?.[1] ?? 'unknown';
    if (answer && version === 'unknown') throw new Error(`LibreOffice does not say its version: ${describe(answer)}`);
    settings.log(
      `${documents.length} documents, ${missing.length} to render with LibreOffice ${version}, ${settings.jobs} at a time`,
    );
    await pool(missing, settings.jobs, async (document, index) => {
      let status: string;
      try {
        const meta = await render(document, workers[index]!, version);
        status = meta.status;
        if (status !== 'ok') settings.log(`${status} ${document.sha256.slice(0, 12)} ${document.path}: ${meta.error}`);
      } catch (error) {
        // The lab's own trouble (a full disk, a missing file): no meta.json, so the next run tries again.
        status = 'error';
        settings.log(`error ${document.sha256.slice(0, 12)} ${document.path}: ${error instanceof Error ? error.message : error}`);
      }
      counts[status] = (counts[status] ?? 0) + 1;
      if (++finished % 100 === 0 || finished === missing.length) {
        const perHour = Math.round((finished / (Date.now() - started)) * 3_600_000);
        settings.log(`${new Date().toISOString()} ${finished}/${missing.length} ${JSON.stringify(counts)} ${perHour}/h`);
      }
    });
  } finally {
    for (const worker of workers) await rm(worker.directory, { recursive: true, force: true });
  }
  return counts;
}

/** How far it is: counts of every status, per format. */
export async function status(
  documents: CorpusDocument[],
  output: string,
): Promise<{ total: number; done: number; byStatus: Record<string, number>; byFormat: Record<string, Record<string, number>> }> {
  const byStatus: Record<string, number> = {};
  const byFormat: Record<string, Record<string, number>> = {};
  const present = new Set(await readdir(output).catch(() => []));
  let done = 0;
  await pool(documents, 32, async (document) => {
    const meta = present.has(document.sha256) ? await readMeta(output, document.sha256) : undefined;
    const name = meta?.status ?? 'waiting';
    if (meta) done++;
    byStatus[name] = (byStatus[name] ?? 0) + 1;
    const format = (byFormat[document.format] ??= {});
    format[name] = (format[name] ?? 0) + 1;
  });
  return { total: documents.length, done, byStatus, byFormat };
}

export async function main(args = process.argv.slice(2)): Promise<void> {
  const { values, positionals } = parseArgs({
    args,
    allowPositionals: true,
    options: {
      corpus: { type: 'string', default: join(LAB, 'corpus') },
      output: { type: 'string', default: join(LAB, 'reference') },
      temporary: { type: 'string', default: join(LAB, 'tmp') },
      jobs: { type: 'string', default: String(DEFAULTS.jobs) },
      timeout: { type: 'string', default: String(DEFAULTS.timeout / 1000) },
      limit: { type: 'string' },
      format: { type: 'string', multiple: true },
      app: { type: 'string', multiple: true },
      source: { type: 'string', multiple: true },
      sha: { type: 'string', multiple: true },
      retry: { type: 'string', multiple: true },
    },
  });
  let { documents } = await readIndex(join(values.corpus, 'index.json'));
  const { format, app, source, sha } = values;
  if (format) documents = documents.filter((document) => format.includes(document.format));
  if (app) documents = documents.filter((document) => app.includes(document.app));
  if (source) documents = documents.filter((document) => source.includes(document.source));
  if (sha) documents = documents.filter((document) => sha.some((start) => document.sha256.startsWith(start)));
  if (positionals[0] === 'status') {
    console.log(JSON.stringify(await status(documents, values.output), null, 2));
    return;
  }
  if (positionals.length) throw new Error(`unknown command ${positionals[0]}: only status`);

  const chosen = schedule(documents).slice(0, values.limit ? Number(values.limit) : undefined);
  const counts = await renderAll(chosen, {
    corpus: values.corpus,
    output: values.output,
    temporary: values.temporary,
    jobs: Number(values.jobs),
    timeout: Number(values.timeout) * 1000,
    retry: values.retry as Status[] | undefined,
    log: (line) => console.log(line),
  });
  console.log(`done ${JSON.stringify(counts)}`);
}

if (import.meta.main) await main();
