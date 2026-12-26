// The clipboard, whose entries are texts by their type, as the events of a browser have them: what goes there for something
// that has been copied, and what is there to be pasted.
import { newGuid } from '../../../core/drawing/edit/ids.ts';
import type { ParagraphProps } from '../../../core/text/properties.ts';
import { isParagraph, type RichText } from '../../../core/text/text.ts';
import type { Table, WordDocument } from '../../model.ts';
import { FRAGMENT_TYPE, writeFragment } from './copy.ts';
import { asFragment, plain, type PasteMode } from './paste.ts';

export type Clipboard = Readonly<Record<string, string>>;

// Some browsers only take along the types that they know, and then what was copied here last is known by a mark in its HTML.
let copied: { readonly mark: string; readonly fragment: string } | undefined;

// Loads what writes for the clipboard, and gives what does it at once: a copy event does not wait, so this is to be asked for
// before there is one. Programs that take text alone want cells with tabs between them, and other text as one would write
// it, with the numbers of lists.
export async function clipboardWriter(): Promise<(fragment: WordDocument) => Clipboard> {
  const [{ writeFragment: writeHtml }, { writeFragment: writeRtf }, { plainLines }] = await Promise.all([import('../../html/write.ts'), import('../../rtf/write.ts'), import('../../text/write.ts')]);
  return (fragment) => {
    const { body } = fragment, last = body.blocks.at(-1), isTable = body.blocks.every((block) => !isParagraph(block));
    copied = { mark: `<!--tenoffice ${newGuid()}-->`, fragment: writeFragment(fragment) };
    return {
      [FRAGMENT_TYPE]: copied.fragment, 'text/html': writeHtml(fragment) + copied.mark + (isParagraph(last) && last.open ? '' : ENDED), 'text/rtf': new TextDecoder().decode(writeRtf(fragment, body)), // it is all ASCII
      'text/plain': isTable ? plain(body) : plainLines(fragment, body).join('\n'),
    };
  };
}

// The program of an office that has written it, which says so at the beginning.
const programOf = (html: string): string | undefined => /<meta[^>]+(?:ProgId|Generator)[^>]+?\b(Word|Excel|PowerPoint|OneNote|LibreOffice|OpenOffice)\b/i.exec(html.slice(0, 3000))?.[1]?.toLowerCase();

// Whether what has been copied goes up to the end of its last paragraph. Browsers say so by a line break that they put after it; what
// the programs of an office give are whole paragraphs, unless it ends in bare text.
const ENDED = '<!--ended-->';                // we do
function isEnded(html: string): boolean {
  if (html.endsWith(ENDED) || html.includes('Apple-interchange-newline')) return true;
  const end = html.lastIndexOf('<!--EndFragment-->'), tail = html.slice(0, end < 0 ? undefined : end).slice(-1000).replace(/(?:<\/(?:body|html|div)>|\s)+$/i, '');
  return programOf(html) !== undefined && /<\/(?:p|h\d|li|[uo]l|div|table)>$/i.test(tail);
}

// RTF is ASCII, or else a letter stands for a byte.
function bytesOf(text: string): Uint8Array {
  const bytes = new Uint8Array(text.length);
  for (let i = 0; i < bytes.length; i++) bytes[i] = text.charCodeAt(i);
  return bytes;
}

const ownOf = (data: Clipboard): string | undefined => data[FRAGMENT_TYPE] ?? (copied && data['text/html']?.includes(copied.mark) ? copied.fragment : undefined);
export const isOwn = (data: Clipboard): boolean => ownOf(data) !== undefined; // copied from a Word document here

// Our own if it is there, and else what tells most. The readers are loaded when there is something for them. By then the
// document may be another one, so what comes out is for `paste`, with the document and the selection of that moment.
export async function fromClipboard(data: Clipboard, mode?: PasteMode): Promise<WordDocument | string | undefined> {
  const html = data['text/html'], own = ownOf(data), rtf = data['text/rtf'] ?? data['application/rtf'], text = data['text/plain'];
  if (mode === 'text' && text !== undefined) return text;
  const fragment = own ? (await import('./read.ts')).readFragment(own) : undefined;
  if (fragment) return fragment;
  // What Word says in RTF is all there is, with its pictures, to which its HTML only has the names of files.
  const isWords = html !== undefined && programOf(html) === 'word';
  if (rtf && (!html || isWords)) return (await import('../../rtf/read.ts')).readFragment(bytesOf(rtf));
  if (!html) return text;
  const [{ CONDITIONS, readPage }, { openPage }, { withoutGround }] = await Promise.all([import('../../html/read.ts'), import('../../../core/html/page.ts'), import('../../../core/html/ground.ts')]);
  const page = openPage(html, CONDITIONS), read = readPage({ ...page, root: withoutGround(page.root, { isOffice: programOf(html) !== undefined, keepsCode: true }) });
  return asFragment(isWords ? read : { ...read, body: spaced(read.body, read.styles['Normal']?.paragraph) }, isEnded(html));
}

// What stands close on a page stays so, though paragraphs here may have room between them: Word does so as well.
const spaced = (text: RichText, normal: ParagraphProps | undefined, isCell = false): RichText => ({
  ...text,
  blocks: text.blocks.map((block) => {
    if (block.type === 'table') return { ...block, rows: (block as Table).rows.map((row) => ({ ...row, cells: row.cells.map((cell) => ({ ...cell, content: spaced(cell.content, normal, true) })) })) };
    return isParagraph(block) && block.props.style === undefined ? { ...block, props: { ...(isCell ? CLOSE : NEAR), ...(isCell && normal), ...block.props } } : block;
  }),
});
const NEAR: ParagraphProps = { spaceBefore: 0, spaceAfter: 0 }, CLOSE: ParagraphProps = { ...NEAR, lineSpacing: { multiple: 1 } };
