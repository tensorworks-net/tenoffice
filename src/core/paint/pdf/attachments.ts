// Files inside of the PDF (ISO 32000-1, 7.11.4), and what they have to do with it (ISO 32000-2, 14.13), which PDF/A-3 wants to know.
import { name, type PdfFile, type Ref } from './file.ts';
import { pdfDate } from './metadata.ts';

export interface Attachment {
  readonly name: string;                   // of the file
  readonly data: Uint8Array;
  readonly type?: string;                  // MIME
  readonly description?: string;
  readonly modified?: string;              // ISO 8601
  readonly relation?: 'Source' | 'Data' | 'Alternative' | 'Supplement' | 'Unspecified'; // default 'Source': the PDF was made of it
}

export function addAttachment(file: PdfFile, { name: title, data, type = 'application/octet-stream', description, modified, relation = 'Source' }: Attachment): Ref {
  const about = file.add({ Size: data.length, ModDate: pdfDate(modified) }), content = file.stream({ Type: name('EmbeddedFile'), Subtype: name(type), Params: about }, data);
  return file.add({ Type: name('Filespec'), F: title, UF: title, Desc: description ?? title, AFRelationship: name(relation), EF: { F: content, UF: content } });
}
