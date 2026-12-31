// Tables in web pages, mail and Office's own HTML (.xls files are often that), and archives of such pages (.mht).
import type { Format, Media } from '../../core/document/document.ts';
import { entryOf, setEntry } from '../../core/entries.ts';
import { namedByFile } from '../create.ts';
import { asItLooked } from '../looked.ts';
import type { Workbook } from '../model.ts';
import { WorkbookArt } from './drawings.ts';
import { readPage, type HtmlReadOptions } from './read.ts';
import { writeHtml } from './write.ts';

export type { HtmlReadOptions } from './read.ts';
export { writeHtml, type HtmlWriteOptions } from './write.ts';

export const readHtml = (source: string | Uint8Array, options: HtmlReadOptions = {}): Workbook =>
  readPage(source, options, new WorkbookArt());

// Browsers rarely show TIFF files. Convert only pictures that are actually used, once per workbook.
async function webPictures(workbook: Workbook): Promise<Workbook> {
  let media: Record<string, Media> | undefined;
  for (const sheet of workbook.sheets) for (const item of sheet.drawings ?? []) {
    const drawing = asItLooked(item), id = drawing.type === 'picture' && drawing.image.media;
    const source = id && entryOf(media ?? workbook.media, id);
    if (!id || !source || source.type !== 'image/tiff') continue;
    const shown = await (await import('../../core/image/displayable.ts')).toDisplayable(source);
    if (shown && 'type' in shown) setEntry(media ??= { ...workbook.media }, id, shown);
  }
  return media ? { ...workbook, media } : workbook;
}

export const html: Format<Workbook> = {
  id: 'html',
  extensions: ['html', 'htm', 'xhtml', 'mht', 'mhtml'],
  type: 'text/html',
  read: (data, options) => readHtml(data, namedByFile<HtmlReadOptions>(options)),
  write: async (workbook, options) => new TextEncoder().encode(writeHtml(await webPictures(workbook), options)),
};
