// Makes a file of a document in the format somebody chose, or puts it on paper. Loaded when that is asked for.
import { type AnyDocument, picture, print, type PrintDocumentOptions, write } from '../../index.ts';
import type { Item } from '../kit/control.ts';
import { h } from '../kit/dom.ts';
import type { OfficeFile } from '../kit/shell.ts';
import type { FileUi } from './controls.ts';

type Kind = AnyDocument['kind'];
export interface Offered {
  readonly format: string;                 // as `write` calls it
  readonly label: string;
  readonly type: string;
}

const OPEN_XML = 'application/vnd.openxmlformats-officedocument', OASIS = 'application/vnd.oasis.opendocument';
const PDF: Offered = { format: 'pdf', label: 'PDF', type: 'application/pdf' };

// Not all that can be written, but what people ask for, and that first.
export const OFFERED: Readonly<Record<Kind, readonly Offered[]>> = {
  word: [
    PDF, { format: 'docx', label: 'Word', type: `${OPEN_XML}.wordprocessingml.document` }, { format: 'odt', label: 'OpenDocument', type: `${OASIS}.text` },
    { format: 'rtf', label: 'Rich text', type: 'application/rtf' }, { format: 'html', label: 'Web page', type: 'text/html' }, { format: 'epub', label: 'E-book', type: 'application/epub+zip' },
    { format: 'md', label: 'Markdown', type: 'text/markdown' }, { format: 'txt', label: 'Plain text', type: 'text/plain' },
    { format: 'dotx', label: 'Word template', type: `${OPEN_XML}.wordprocessingml.template` }, { format: 'doc', label: 'Word 97\u20132003', type: 'application/msword' },
  ],
  sheets: [
    PDF, { format: 'xlsx', label: 'Excel', type: `${OPEN_XML}.spreadsheetml.sheet` }, { format: 'ods', label: 'OpenDocument', type: `${OASIS}.spreadsheet` },
    { format: 'csv', label: 'This sheet as CSV', type: 'text/csv' }, { format: 'html', label: 'Web page', type: 'text/html' },
    { format: 'xltx', label: 'Excel template', type: `${OPEN_XML}.spreadsheetml.template` }, { format: 'xls', label: 'Excel 97\u20132003', type: 'application/vnd.ms-excel' },
  ],
  slides: [
    PDF, { format: 'pptx', label: 'PowerPoint', type: `${OPEN_XML}.presentationml.presentation` }, { format: 'odp', label: 'OpenDocument', type: `${OASIS}.presentation` },
    { format: 'png', label: 'This slide as a picture', type: 'image/png' },
    { format: 'ppsx', label: 'PowerPoint show', type: `${OPEN_XML}.presentationml.slideshow` }, { format: 'potx', label: 'PowerPoint template', type: `${OPEN_XML}.presentationml.template` },
    { format: 'ppt', label: 'PowerPoint 97\u20132003', type: 'application/vnd.ms-powerpoint' },
  ],
  visio: [
    PDF, { format: 'vsdx', label: 'Visio', type: 'application/vnd.ms-visio.drawing' }, { format: 'png', label: 'This page as a picture', type: 'image/png' }, { format: 'svg', label: 'This page as a vector picture', type: 'image/svg+xml' }, { format: 'vstx', label: 'Visio template', type: 'application/vnd.ms-visio.template' },
    { format: 'excalidraw', label: 'Excalidraw', type: 'application/json' },
  ],
};

export const downloads = ({ document }: FileUi): readonly Item<FileUi>[] =>
  OFFERED[document.kind].map((offered) => ({ label: offered.label, note: `.${offered.format}`, run: (ui) => download(ui, offered) }));

const NAMES: Readonly<Record<Kind, string>> = { word: 'Document', sheets: 'Spreadsheet', slides: 'Slideshow', visio: 'Drawing' };

// Without what a file cannot have in its name on one computer or another.
export function nameOf({ kind, properties }: AnyDocument, given?: string): string {
  // eslint-disable-next-line no-control-regex
  const name = (given ?? properties?.title ?? '').replace(/[\u0000-\u001f\\/:*?"<>|]/g, ' ').trim().slice(0, 120);
  return name || NAMES[kind];
}

export async function download(ui: FileUi, { format, type }: Offered): Promise<void> {
  const file = await patiently(ui, async (document, name) => ({ name: `${name}.${format}`, type, data: await dataOf(ui, document, format, name) }));
  giveFile(ui, file);
}
// Of what was made out of the document that is open: 'Report compared.docx'.
export const typeOf = (kind: Kind, format: string): string => OFFERED[kind].find((offered) => offered.format === format)!.type;
export type Made = NonNullable<OfficeFile['made']>;
export const giveMade = (ui: FileUi, made: Made, format: string, type: string, data: Uint8Array<ArrayBuffer>): void => { giveFile(ui, { name: `${madeName(ui, made)}.${format}`, type, data, made }); };
export async function giveDocument(ui: FileUi, document: AnyDocument, format: string, made: Made): Promise<void> {
  giveMade(ui, made, format, typeOf(document.kind, format), await dataOf(ui, document, format, madeName(ui, made)));
}
const madeName = ({ document, options }: FileUi, made: Made): string => `${nameOf(document, options.fileName)} ${made}`;
export const giveFile = ({ options }: Pick<FileUi, 'options'>, file: OfficeFile): void => { (options.onFile ?? downloaded)(file); };

export async function dataOf({ view: { web }, index = 0 }: FileUi, document: AnyDocument, format: string, title: string): Promise<Uint8Array<ArrayBuffer>> {
  const paper = { fonts: web, now: new Date(), fileName: title };
  if (format === 'pdf') return write(document, 'pdf', { ...paper, title: document.properties?.title ?? title });
  if (format === 'png' || format === 'svg') return picture(document, { ...paper, slides: { hidden: true }, page: index + 1, type: format });
  // (the format is one of this kind, by the list above)
  return write(document as never, format as never, (format === 'csv' ? { sheet: index } : {}) as never);
}

// On paper, or as a PDF for whoever prints it instead: a page in a frame may not be let open the browser's dialog. Of a workbook that is the
// sheet that is seen unless something else is said.
export async function printOf(ui: FileUi, chosen: Pick<PrintDocumentOptions, 'sheets' | 'slides'> = ui.document.kind === 'sheets' ? { sheets: [ui.index ?? 0] } : {}, make?: () => Promise<AnyDocument>): Promise<void> {
  const { onPrint } = ui.options;
  const given = (title: string): PrintDocumentOptions & { readonly title: string } => ({ fonts: ui.view.web, now: new Date(), fileName: title, title, ...chosen });
  if (!onPrint) { await patiently(ui, (document, name) => print(document, given(name)), make); return; }
  onPrint(await patiently(ui, async (document, name) => ({ name: `${name}.pdf`, type: PDF.type, data: await write(document, 'pdf', given(name)) }), make));
}

// A long document takes a while, in which somebody should know that something is happening.
export async function patiently<T, D extends AnyDocument = AnyDocument>(ui: FileUi, make: (document: D, name: string) => Promise<T>, from: () => Promise<AnyDocument> = () => ui.toSave()): Promise<T> {
  const timer = setTimeout(() => { ui.kit.say('One moment\u2026'); }, 400);
  try {
    const document = await from() as D;
    return await make(document, nameOf(document, ui.options.fileName));
  } finally { clearTimeout(timer); }
}

function downloaded({ name, type, data }: OfficeFile): void {
  const href = URL.createObjectURL(new Blob([data], { type })), link = h('a', { href, download: name });
  link.click();
  setTimeout(() => { URL.revokeObjectURL(href); }, 60_000); // not before the browser has taken it
}
