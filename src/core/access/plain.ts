// Text that is not laid out where it is told of: comments, the notes of a speaker. Its paragraphs, without places.
import { entryOf } from '../entries.ts';
import { blockStarts, isParagraph, type Paragraph, type RichText } from '../text/text.ts';
import type { AccessNode } from './tree.ts';

const known = new WeakMap<Paragraph, readonly AccessNode[]>();

const SIGNS: Readonly<Record<string, string>> = { '\v': '\n', '\f': '', '\x0e': '', '\u00ad': '' };

function piecesOf(paragraph: Paragraph): readonly AccessNode[] {
  let pieces = known.get(paragraph);
  if (!pieces) {
    // Fields on slides have what they say in them; other objects say nothing here.
    const text = paragraph.content.map(({ text, embed }) => text ?? (embed && 'text' in embed && typeof embed.text === 'string' ? embed.text : '')).join('').replace(/[\v\f\x0e\u00ad]/g, (sign) => entryOf(SIGNS, sign)!);
    known.set(paragraph, (pieces = text ? [{ role: 'text', text, start: 0 }] : []));
  }
  return pieces;
}

export function plainParagraphs(text: RichText): AccessNode[] {
  const starts = blockStarts(text);
  return text.blocks.flatMap((block, i): AccessNode[] => (isParagraph(block) ? [{ role: 'paragraph', start: starts[i]!, children: piecesOf(block) }] : []));
}
