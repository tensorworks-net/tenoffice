// The clipboard, whose entries are texts by their type, as the events of a browser have them: what goes there for something
// that has been copied, and what is there to be pasted.
import { isParagraph } from '../../../core/text/text.ts';
import type { WordDocument } from '../../model.ts';
import { FRAGMENT_TYPE, readFragment, writeFragment } from './copy.ts';
import { asFragment, plain, type PasteMode } from './paste.ts';

export type Clipboard = Readonly<Record<string, string>>;

// Loads what writes for the clipboard, and gives what does it at once: a copy event does not wait, so this is to be asked for
// before there is one. Programs that take text alone want cells with tabs between them, and other text as one would write
// it, with the numbers of lists.
export async function clipboardWriter(): Promise<(fragment: WordDocument) => Clipboard> {
  const [{ writeFragment: writeHtml }, { writeFragment: writeRtf }, { plainLines }] = await Promise.all([import('../../html/write.ts'), import('../../rtf/write.ts'), import('../../text/write.ts')]);
  return (fragment) => {
    const { body } = fragment, last = body.blocks.at(-1), isTable = body.blocks.every((block) => !isParagraph(block));
    return {
      [FRAGMENT_TYPE]: writeFragment(fragment), 'text/html': writeHtml(fragment) + (isParagraph(last) && last.open ? '' : ENDED), 'text/rtf': new TextDecoder().decode(writeRtf(fragment, body)), // it is all ASCII
      'text/plain': isTable ? plain(body) : plainLines(fragment, body).join('\n'),
    };
  };
}

// Whether what has been copied goes up to the end of its last paragraph. Browsers say so by a line break that they put after it; what
// the programs of an office give are whole paragraphs, unless it ends in bare text.
const ENDED = '<!--ended-->';                // we do
function isEnded(html: string): boolean {
  if (html.endsWith(ENDED) || html.includes('Apple-interchange-newline')) return true;
  const end = html.lastIndexOf('<!--EndFragment-->'), tail = html.slice(0, end < 0 ? undefined : end).slice(-1000).replace(/(?:<\/(?:body|html|div)>|\s)+$/i, '');
  return /<meta[^>]+(?:ProgId|Generator)[^>]+(?:Word|Excel|PowerPoint|OneNote|LibreOffice|OpenOffice)/i.test(html) && /<\/(?:p|h\d|li|[uo]l|div|table)>$/i.test(tail);
}

const WORD = /<meta[^>]+(?:ProgId[^>]+Word\.Document|Generator[^>]+Microsoft Word)/i;

// RTF is ASCII, or else a letter stands for a byte.
function bytesOf(text: string): Uint8Array {
  const bytes = new Uint8Array(text.length);
  for (let i = 0; i < bytes.length; i++) bytes[i] = text.charCodeAt(i);
  return bytes;
}

// Our own if it is there, and else what tells most. The readers are loaded when there is something for them. By then the
// document may be another one, so what comes out is for `paste`, with the document and the selection of that moment.
export async function fromClipboard(data: Clipboard, mode?: PasteMode): Promise<WordDocument | string | undefined> {
  const own = data[FRAGMENT_TYPE], html = data['text/html'], rtf = data['text/rtf'] ?? data['application/rtf'], text = data['text/plain'];
  if (mode === 'text' && text !== undefined) return text;
  const fragment = own ? readFragment(own) : undefined;
  if (fragment) return fragment;
  // What Word says in RTF is all there is, with its pictures, to which its HTML only has the names of files.
  if (rtf && (!html || WORD.test(html.slice(0, 5000)))) return (await import('../../rtf/read.ts')).readFragment(bytesOf(rtf));
  if (html) return asFragment((await import('../../html/read.ts')).read(html), isEnded(html));
  return text;
}
