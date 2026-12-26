// For tests: small files made of the XML that matters, and the XML of what is written.
import * as charts from '../../core/chart/chartml/part.ts';
import type { ReadOptions } from '../../core/document/document.ts';
import { Package } from '../../core/package/opc.ts';
import { child, parseXml, serialize } from '../../core/package/xml.ts';
import type { WordDocument } from '../model.ts';
import { MAIN } from './parts.ts';
import * as drawings from './read-drawings.ts';
import * as older from './read-vml.ts';
import { readParts } from './read.ts';
import { writePackage } from './write.ts';

const TYPE = 'application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml';
const NAMESPACES = ['w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"', 'r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"',
  'm="http://schemas.openxmlformats.org/officeDocument/2006/math"', 'mc="http://schemas.openxmlformats.org/markup-compatibility/2006"',
  'wp="http://schemas.openxmlformats.org/drawingml/2006/wordprocessingDrawing"', 'a="http://schemas.openxmlformats.org/drawingml/2006/main"',
  'wp14="http://schemas.microsoft.com/office/word/2010/wordprocessingDrawing"', 'pic="http://schemas.openxmlformats.org/drawingml/2006/picture"', 'wps="http://schemas.microsoft.com/office/word/2010/wordprocessingShape"',
  'w14="http://schemas.microsoft.com/office/word/2010/wordml"', 'w15="http://schemas.microsoft.com/office/word/2012/wordml"',
  'w16cid="http://schemas.microsoft.com/office/word/2016/wordml/cid"', 'v="urn:schemas-microsoft-com:vml"', 'o="urn:schemas-microsoft-com:office:office"',
].map((declaration) => `xmlns:${declaration}`).join(' ');

// Parts by the type of their relationship: { styles: '<w:styles>…</w:styles>', header: '<w:hdr>…' }. The relationship of
// one has its type as its id; `links` are addresses by id.
export function fileOf(body: string, parts: Readonly<Record<string, string | Uint8Array>> = {}, links: Readonly<Record<string, string>> = {}): Package {
  const file = new Package(), declared = (text: string): string => text.replace(/^<([\w:]+)/, `<$1 ${NAMESPACES}`);
  file.set(MAIN, TYPE, declared(`<w:document><w:body>${body}</w:body></w:document>`));
  file.relate('', 'officeDocument', MAIN);
  for (const [type, content] of Object.entries(parts)) {
    const name = typeof content === 'string' ? `/word/${type}.xml` : `/word/media/${type}.png`;
    file.set(name, typeof content === 'string' ? `application/${type}+xml` : 'image/png', typeof content === 'string' ? declared(content) : content);
    file.relate(MAIN, typeof content === 'string' ? type : 'image', name, { id: type });
  }
  for (const [id, url] of Object.entries(links)) file.relate(MAIN, 'hyperlink', url, { id, external: true });
  return file;
}

export const readPackage = (file: Package, options: ReadOptions = {}): WordDocument => readParts(file, options, { ...drawings, ...older, charts }).document;
export const documentOf = (...file: Parameters<typeof fileOf>): WordDocument => readPackage(fileOf(...file));

export const written = (document: WordDocument): Package => writePackage(document, { type: TYPE, macros: false });

// What w:body has in it when the document is written, without the section at its end.
export function bodyOf(document: WordDocument): string {
  const body = child(written(document).xml(MAIN), 'w:body');
  return body!.children.slice(0, -1).map(serialize).join('');
}
export const partOf = (document: WordDocument, name: string): string => {
  const data = written(document).data(name);
  return data ? serialize(parseXml(data)) : '';
};
