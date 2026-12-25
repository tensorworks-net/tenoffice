// The clipboard, whose entries are texts by their type, as the events of a browser have them: what goes there for something
// that has been copied, and what is there to be pasted.
import { isParagraph } from '../../../core/text/text.ts';
import { read as readHtml } from '../../html/read.ts';
import type { WordDocument } from '../../model.ts';
import { read as readRtf } from '../../rtf/read.ts';
import { plainLines } from '../../text/write.ts';
import type { TextEdit, TextSelection } from '../../../core/text/edit/index.ts';
import { nothing, typeText } from '../text.ts';
import { FRAGMENT_TYPE, readFragment, writeFragment } from './copy.ts';
import { asFragment, paste, plain, type PasteMode } from './paste.ts';

export type Clipboard = Readonly<Record<string, string>>;

// Programs that take text alone want cells with tabs between them, and what stands in a letter with its numbers.
export function toClipboard(fragment: WordDocument): Clipboard {
  const { blocks } = fragment.body, isTable = blocks.every((block) => !isParagraph(block));
  return { [FRAGMENT_TYPE]: writeFragment(fragment), 'text/plain': isTable ? plain(fragment.body) : plainLines(fragment, fragment.body).join('\n') };
}

// Our own if it is there, and else what tells most.
export function fromClipboard(data: Clipboard): WordDocument | undefined {
  const own = data[FRAGMENT_TYPE], html = data['text/html'], rtf = data['text/rtf'] ?? data['application/rtf'];
  if (own) {
    const fragment = readFragment(own);
    if (fragment) return fragment;
  }
  if (html) return asFragment(readHtml(html));
  return rtf ? asFragment(readRtf(Uint8Array.from(rtf, (letter) => letter.charCodeAt(0)))) : undefined;
}

export function pasteFrom(document: WordDocument, selection: TextSelection, data: Clipboard, mode?: PasteMode): TextEdit {
  const text = data['text/plain'], fragment = mode === 'text' && text !== undefined ? undefined : fromClipboard(data);
  return fragment ? paste(document, selection, fragment, mode) : text ? typeText(document, selection, text) : nothing(selection);
}
