// Reads plain text: a paragraph to a line. Where a file does not say how it is encoded, core/package/encoding.ts finds out.
import type { ReadOptions } from '../../core/document/document.ts';
import { decode, decodeFile } from '../../core/package/encoding.ts';
import type { ParagraphProps } from '../../core/text/properties.ts';
import { paragraph, type Paragraph } from '../../core/text/text.ts';
import { createDocument } from '../create.ts';
import { TEMPLATE_STYLES } from '../built-in.ts';
import type { WordDocument } from '../model.ts';
import { markScripts } from '../scripts.ts';
import { CODE_STYLES } from './styles.ts';

export interface ReadTextOptions extends ReadOptions {
  readonly encoding?: string;              // as TextDecoder calls it, instead of a guess
  readonly wrapped?: boolean;              // its lines are as long as a page is wide: put those of a paragraph together
}

const STYLE = 'PlainText', PLAIN: ParagraphProps = { style: STYLE }, RTL: ParagraphProps = { style: STYLE, rtl: true };

export function read(data: Uint8Array, { encoding, wrapped }: ReadTextOptions = {}): WordDocument {
  const lines = linesOf(encoding === undefined ? decodeFile(data).text : decode(data, encoding));
  const content = (wrapped ? unwrap(lines) : lines).map(paragraphOf);
  return createDocument(content, { styles: { ...TEMPLATE_STYLES, [STYLE]: CODE_STYLES.PlainText } });
}

function paragraphOf(line: string): Paragraph {
  const plain = paragraph(line, isRtl(line) ? RTL : PLAIN);
  return { ...plain, content: markScripts(plain.content, plain.props.rtl ? 'rtl' : 'ltr') };
}

// The end of the last line begins no other. A form feed is a new page, and the other control characters are nothing.
export function linesOf(text: string): string[] {
  const lines = text.replace(/^\ufeff/, '').split(/\r\n|[\n\r\x85\u2028\u2029]/).map((line) => line.replace(/[\0-\x08\x0b\x0e-\x1f\x7f]/g, ''));
  if (lines.length > 1 && lines.at(-1) === '') lines.pop();
  return lines;
}

// By its first letter that has a direction.
const isRtl = (line: string): boolean => /^[^\p{L}]*[\p{Script=Hebrew}\p{Script=Arabic}\p{Script=Syriac}\p{Script=Thaana}\p{Script=Nko}\p{Script=Adlam}]/u.test(line);

// ---- lines that were broken to fit ----

const INDENTED = /^[ \t]{2,}\S/, ITEM = /^\s*(?:[-*•‣–+]|\(?(?:\d{1,3}|[a-zA-Z]|[ivxIVX]{1,5})[.)])\s+\S/, RULE = /^\s*([-=_*#~])\1{2,}\s*$/, TABLE = /\S(?: {3,}|\t)\S|[|+].*[|+]/;

// A line goes on in the next unless there is a reason why it ended: it is empty, or shorter than it had to be for the next
// line's first word, or the next begins something of its own.
export function unwrap(lines: readonly string[]): string[] {
  const width = usualWidth(lines), result: string[] = [];
  let isOpen = false;
  for (const [i, line] of lines.entries()) {
    const text = line.trimEnd(), next = lines[i + 1] ?? '', before = lines[i - 1] ?? '';
    const starts = !isOpen || !text || ITEM.test(line) || RULE.test(line) || TABLE.test(line) || (INDENTED.test(line) && !INDENTED.test(before) && !ITEM.test(before));
    if (!text) {
      if (isOpen || !result.length || before.trim() === '') result.push(...(before.trim() === '' && result.length ? [''] : []));
      isOpen = false;
      continue;
    }
    if (starts) result.push(text);
    else {
      const last = result.at(-1)!;
      // An optional hyphen where a word was divided.
      result[result.length - 1] = /\p{Ll}\u00ad$/u.test(last) ? last.slice(0, -1) + text.trimStart() : `${last} ${text.trimStart()}`;
    }
    const word = /\S+/.exec(next)?.[0].length ?? 0, isFull = text.length + 1 + word > width;
    isOpen = isFull && !RULE.test(line) && !TABLE.test(line);
  }
  return result.length ? result : [''];
}

// How long lines are that were broken: as long as the longest, without the few that could not be.
function usualWidth(lines: readonly string[]): number {
  const lengths = lines.map((line) => line.trimEnd().length).filter((length) => length > 0).sort((a, b) => a - b);
  return Math.max(40, Math.min(200, lengths[Math.floor(lengths.length * 0.95)] ?? 0));
}
