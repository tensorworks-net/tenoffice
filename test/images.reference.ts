// Collects the pictures inside the corpus's documents that browsers cannot show, once each, and has LibreOffice draw
// them, for images.corpus.ts to compare with. Goes on where it stopped.
//
//   ./dev long node test/images.reference.ts [parts of paths] [--every=N]    --collect or --render: only that
import { execFile } from 'node:child_process';
import { createHash } from 'node:crypto';
import { existsSync, globSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { promisify } from 'node:util';
import { naturalSize, sniff } from '../src/core/image/sniff.ts';
import { readZip, writeZip } from '../src/core/package/zip.ts';
import type { Media } from '../src/core/document/document.ts';
import { xls } from '../src/sheets/xls/index.ts';
import { read as readPpt } from '../src/slides/ppt/read.ts';
import { doc } from '../src/word/doc/index.ts';
import { read as readRtf } from '../src/word/rtf/read.ts';
import { LAB } from '../tools/corpus/source.ts';

const root = join(LAB, 'tmp/images'), corpus = join(LAB, 'corpus');
const run = promisify(execFile);
const parts = process.argv.slice(2).filter((argument) => !argument.startsWith('--')), isWanted = (file: string): boolean => !parts.length || parts.some((part) => file.includes(part));
const read = (path: string) => new Uint8Array(readFileSync(path));

const EXTENSIONS: Readonly<Record<string, string>> = {
  'image/x-emf': 'emf', 'image/x-wmf': 'wmf', 'image/tiff': 'tif', 'image/x-pcx': 'pcx', 'image/x-tga': 'tga', 'image/x-pict': 'pct', 'image/x-eps': 'eps', 'image/bmp': 'bmp',
  'image/x-svm': 'svm',
};

// ---- collecting ----

const MEDIA = /(^|\/)(media|Pictures|ObjectReplacements|embeddings)\/[^/]+$/i;

// The formats that are not packages, by the readers that find pictures in them.
type WithMedia = { readonly media: Readonly<Record<string, Media>> };
const READERS: Readonly<Record<string, ((data: Uint8Array) => WithMedia | Promise<WithMedia>) | undefined>> = {
  doc: doc.read, ppt: readPpt, xls: xls.read, rtf: readRtf,
};

async function* picturesIn(file: string): AsyncGenerator<[name: string, data: Uint8Array]> {
  const data = read(join(corpus, file)), reader = READERS[/\w+$/.exec(file)![0].toLowerCase()];
  if (reader) for (const [name, { data: picture }] of Object.entries((await reader(data)).media)) yield [name, picture];
  else for (const [name, entry] of readZip(data)) if (MEDIA.test(name) && entry.size <= 50e6) yield [name, entry.read()];
}

async function collect(): Promise<void> {
  const seen = new Set(globSync('media/*/*', { cwd: root }).map((file) => /([0-9a-f]{12})\.\w+$/.exec(file)?.[1]));
  const origins = join(root, 'origin.json'), origin: Record<string, string> = existsSync(origins) ? JSON.parse(readFileSync(origins, 'utf8')) : {};
  const every = Number(process.argv.find((argument) => argument.startsWith('--every='))?.slice(8) ?? 1);
  const files = globSync('**/*.{docx,docm,dotx,xlsx,xlsm,pptx,pptm,potx,ppsx,odt,ods,odp,odg,ott,otp,ots,doc,ppt,xls,rtf}', { cwd: corpus }).filter(isWanted);
  for (const [i, file] of files.entries()) {
    if (i % every) continue;
    try {
      for await (const [name, data] of picturesIn(file)) {
        const extension = EXTENSIONS[sniff(data)?.type ?? ''], hash = createHash('sha1').update(data).digest('hex').slice(0, 12);
        if (data.length < 20 || !extension || seen.has(hash)) continue;
        seen.add(hash);
        origin[hash] = `${file}!${name}`;
        mkdirSync(join(root, 'media', extension), { recursive: true });
        writeFileSync(join(root, 'media', extension, `${hash}.${extension}`), data);
      }
    } catch { /* damaged */ }
  }
  writeFileSync(origins, JSON.stringify(origin, undefined, 1));
}

// ---- rendering ----

// A drawing with a page for each picture, which stands in its top left corner.
function drawing(files: readonly string[]): Uint8Array {
  const pages = files.map((file, i) => ({ ...shownSize(file), i, name: `Pictures/${i}.${file.split('.').at(-1)}` }));
  const NAMESPACES = ['office', 'style', 'text', 'draw', 'fo', 'svg'].map((name) => {
    const space = name === 'fo' ? 'xsl-fo-compatible' : name === 'svg' ? 'svg-compatible' : name === 'draw' ? 'drawing' : name;
    return `xmlns:${name}="urn:oasis:names:tc:opendocument:xmlns:${space}:1.0"`;
  }).join(' ');
  const text = (body: string) => new TextEncoder().encode(`<?xml version="1.0" encoding="UTF-8"?>${body}`);
  const body = pages.map(({ i, width, height, name }) =>
    `<draw:page draw:name="p${i}" draw:master-page-name="Default"><draw:frame svg:x="0pt" svg:y="0pt" svg:width="${width}pt" svg:height="${height}pt"><draw:image xlink:href="${name}" xlink:type="simple"/></draw:frame></draw:page>`).join('');
  return writeZip([
    { name: 'mimetype', data: new TextEncoder().encode('application/vnd.oasis.opendocument.graphics'), store: true },
    { name: 'META-INF/manifest.xml', data: text(`<manifest:manifest xmlns:manifest="urn:oasis:names:tc:opendocument:xmlns:manifest:1.0" manifest:version="1.2"><manifest:file-entry manifest:full-path="/" manifest:media-type="application/vnd.oasis.opendocument.graphics"/><manifest:file-entry manifest:full-path="content.xml" manifest:media-type="text/xml"/><manifest:file-entry manifest:full-path="styles.xml" manifest:media-type="text/xml"/>${pages.map(({ name }) => `<manifest:file-entry manifest:full-path="${name}" manifest:media-type=""/>`).join('')}</manifest:manifest>`) },
    { name: 'styles.xml', data: text(`<office:document-styles ${NAMESPACES} office:version="1.2"><office:styles/><office:automatic-styles><style:page-layout style:name="L"><style:page-layout-properties fo:margin-top="0pt" fo:margin-bottom="0pt" fo:margin-left="0pt" fo:margin-right="0pt" fo:page-width="${LARGEST}pt" fo:page-height="${LARGEST}pt"/></style:page-layout></office:automatic-styles><office:master-styles><style:master-page style:name="Default" style:page-layout-name="L"/></office:master-styles></office:document-styles>`) },
    { name: 'content.xml', data: text(`<office:document-content ${NAMESPACES} xmlns:xlink="http://www.w3.org/1999/xlink" office:version="1.2"><office:body><office:drawing>${body}</office:drawing></office:body></office:document-content>`) },
    ...pages.map(({ name, i }) => ({ name, data: read(join(root, files[i]!)) })),
  ]);
}

const LARGEST = 1000;

// Its own, but neither a speck nor a poster.
function shownSize(file: string): { width: number; height: number } {
  const info = sniff(read(join(root, file)));
  const { width, height } = info?.width && info.height ? naturalSize(info) : { width: 300, height: 300 };
  const scale = Math.min(LARGEST / Math.max(width, height), Math.max(1, 72 / Math.max(width, height)));
  return { width: Math.max(2, width * scale), height: Math.max(2, height * scale) };
}

const target = (file: string): string => join(root, 'reference', file.replace(/\.\w+$/, '.png'));

async function render(files: readonly string[]): Promise<void> {
  const directory = mkdtempSync(join(root, 'run-'));
  const profile = join(directory, 'profile');
  try {
    writeFileSync(join(directory, 'all.odg'), drawing(files));
    const env = { ...process.env, FONTCONFIG_FILE: join(LAB, 'fonts.conf'), HOME: directory, TMPDIR: directory, SAL_USE_VCLPLUGIN: 'svp', LC_ALL: 'C.UTF-8' };
    await run('soffice', [`-env:UserInstallation=file://${profile}`, '--headless', '--convert-to', 'pdf', '--outdir', directory, join(directory, 'all.odg')], { env, timeout: 60_000 + files.length * 5_000 });
    for (const [i, file] of files.entries()) {
      const { width, height } = shownSize(file), pixels = Math.min(900, Math.max(400, (Math.max(width, height) * 96) / 72));
      const scale = pixels / Math.max(width, height), across = Math.round(width * scale) || 1, down = Math.round(height * scale) || 1;
      const page = ['-f', i + 1, '-l', i + 1, '-r', scale * 72, '-x', 0, '-y', 0, '-W', across, '-H', down].map(String);
      mkdirSync(join(target(file), '..'), { recursive: true });
      await run('pdftoppm', [...page, '-png', '-singlefile', join(directory, 'all.pdf'), target(file).slice(0, -4)], { timeout: 60_000 }).catch(() => undefined);
    }
  } catch (error) {
    if (files.length === 1) return console.log(`LibreOffice cannot: ${files[0]} (${(error as Error).message.split('\n')[0]})`);
    const half = files.length >> 1;        // one of them is the culprit
    await render(files.slice(0, half));
    await render(files.slice(half));
  } finally {
    rmSync(directory, { recursive: true, force: true });
  }
}

if (process.argv[1] === import.meta.filename) {
  const isCollected = process.argv.includes('--render');
  if (!isCollected) await collect();
  if (!process.argv.includes('--collect')) await renderAll(isCollected ? isWanted : () => true);
}

async function renderAll(isWanted: (file: string) => boolean): Promise<void> {
  const missing = globSync('{media,extra}/{emf,wmf,pct,tif,pcx,tga,eps,bmp,svm}/*', { cwd: root }).sort().filter((file) => !existsSync(target(file)) && isWanted(file));
  const LOT = 40, lots = Array.from({ length: Math.ceil(missing.length / LOT) }, (_, i) => missing.slice(i * LOT, (i + 1) * LOT));
  console.log(`${missing.length} to render`);
  for (const lot of lots) await render(lot); // one LibreOffice at a time: the server is shared
}
