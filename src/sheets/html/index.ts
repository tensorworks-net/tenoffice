// Tables in web pages, mail and Office's own HTML (.xls files are often that), and archives of such pages (.mht).
import type { Format } from '../../core/document/document.ts';
import type { Workbook } from '../model.ts';
import { readHtml } from './read.ts';
import { writeHtml } from './write.ts';

export { readHtml, type HtmlReadOptions } from './read.ts';
export { writeHtml, type HtmlWriteOptions } from './write.ts';

export const html: Format<Workbook> = {
  id: 'html',
  extensions: ['html', 'htm', 'xhtml', 'mht', 'mhtml'],
  type: 'text/html',
  read: (data, options) => readHtml(data, options),
  write: (workbook, options) => new TextEncoder().encode(writeHtml(workbook, options)),
};
