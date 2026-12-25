// Any document's pages as pictures, SVG or PDF.
//
//   ./dev node tools/render.ts <file, or part of a path or a hash in the corpus> [options]
//
//   --to png        or svg, pdf; several times for several
//   --pages 2-4     default the first
//   --dpi 96
//   --out <dir>     default ~/tenoffice/tmp/render
import { mkdir, writeFile } from 'node:fs/promises';
import { basename, join } from 'node:path';
import { parseArgs } from 'node:util';
import { encodePng } from '../src/core/image/png.ts';
import type { Images } from '../src/core/paint/images.ts';
import type { Page } from '../src/core/paint/scene.ts';
import { toSvg } from '../src/core/paint/svg.ts';
import { fontsOfPage, layOut, painted, pdfOf, picturesOf } from './compare/ours.ts';
import { LAB } from './corpus/source.ts';
import { findDocuments, readDocument } from './documents.ts';

function toPng(page: Page, images: Images, dpi = 96): Uint8Array {
  const { width, height, data } = painted(page, images, dpi);
  return encodePng({ width, height, data: new Uint8Array(data) });
}

async function main(): Promise<void> {
  const { values: { to, pages: range, dpi, out }, positionals } = parseArgs({
    allowPositionals: true,
    options: {
      to: { type: 'string', multiple: true, default: ['png'] },
      pages: { type: 'string', default: '1' },
      dpi: { type: 'string', default: '96' },
      out: { type: 'string', default: join(LAB, 'tmp/render') },
    },
  });
  const [first, last = first] = range.split('-').map(Number) as [number, number?];
  await mkdir(out, { recursive: true });
  for (const wanted of positionals) {
    const [file, ...others] = await findDocuments(wanted);
    if (!file) throw new Error(`There is no document ${wanted}`);
    if (others.length) console.log(`${others.length + 1} documents have ${wanted} in their path; this is the first`);

    const opened = await readDocument(file);
    for (const { message, where } of opened.warnings) console.log(`warning: ${message}${where ? ` (${where})` : ''}`);
    const pages = (await layOut(opened, last, { fileName: basename(file.path), now: new Date(), tagged: to.includes('pdf') })).slice(first - 1), images = await picturesOf(opened, pages);
    const save = async (name: string, data: Uint8Array | string) => {
      const path = join(out, `${basename(file.path)}${name}`);
      await writeFile(path, data);
      console.log(path);
    };
    for (const [i, page] of pages.entries()) {
      if (to.includes('png')) await save(`-${first + i}.png`, toPng(page, images, Number(dpi)));
      if (to.includes('svg')) await save(`-${first + i}.svg`, toSvg(page, { images, fonts: fontsOfPage(page) }));
    }
    if (to.includes('pdf')) await save('.pdf', pdfOf(pages, images, { properties: opened.document.properties }));
  }
}

await main();
