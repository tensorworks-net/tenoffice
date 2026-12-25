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
    const { body } = fragment, isTable = body.blocks.every((block) => !isParagraph(block));
    return {
      [FRAGMENT_TYPE]: writeFragment(fragment), 'text/html': writeHtml(fragment), 'text/rtf': new TextDecoder().decode(writeRtf(fragment, body)), // it is all ASCII
      'text/plain': isTable ? plain(body) : plainLines(fragment, body).join('\n'),
    };
  };
}

// Our own if it is there, and else what tells most. The readers are loaded when there is something for them. By then the
// document may be another one, so what comes out is for `paste`, with the document and the selection of that moment.
export async function fromClipboard(data: Clipboard, mode?: PasteMode): Promise<WordDocument | string | undefined> {
  const own = data[FRAGMENT_TYPE], html = data['text/html'], rtf = data['text/rtf'] ?? data['application/rtf'], text = data['text/plain'];
  if (mode === 'text' && text !== undefined) return text;
  const fragment = own ? readFragment(own) : undefined;
  if (fragment) return fragment;
  if (html) return asFragment((await import('../../html/read.ts')).read(html));
  if (rtf) return (await import('../../rtf/read.ts')).readFragment(Uint8Array.from(rtf, (letter) => letter.charCodeAt(0)));
  return text;
}
