import { findDocuments, readDocument } from '../tools/documents.ts';
import { layOut, painted, pdfOf, picturesOf, rasterized, wordsOfPdf } from '../tools/compare/ours.ts';
let last = process.cpuUsage();
const step = (what: string) => { const { user, system } = process.cpuUsage(last); last = process.cpuUsage(); console.log(`  ${what.padEnd(10)} ${((user + system) / 1000).toFixed(0)} ms`); };
for (const name of process.argv.slice(2)) {
  const [file] = await findDocuments(name);
  console.log(name);
  step('find');
  const opened = await readDocument(file!); step('read');
  const pages = await layOut(opened, 200); step(`${pages.length} pages`);
  const images = await picturesOf(opened, pages); step(`${images.size} images`);
  for (const page of pages.slice(0, 3)) painted(page, images, 96); step('paint 3');
  const pdf = pdfOf(pages, images); step(`pdf ${Math.round(pdf.length / 1000)} kB`);
  await wordsOfPdf(pdf); step('words');
  await rasterized(pdf, 96, 3); step('raster');
}
