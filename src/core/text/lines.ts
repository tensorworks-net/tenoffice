// Text from formats that have line breaks in it where a document has paragraphs.
import { equal } from '../equal.ts';
import type { CharacterProps } from './properties.ts';
import { paragraph, type Block, type Inline, type RichText } from './text.ts';

// Runs of text with line breaks in them, as paragraphs. Neighbors that look the same are one.
export function richOf(runs: readonly Inline[]): RichText {
  const blocks: Block[] = [];
  let content: Inline[] = [];
  const end = (mark?: CharacterProps): void => {
    // The break looks like the text before it, unless there is a mark that says otherwise
    blocks.push({ ...paragraph(content), ...(mark && !equal(mark, content.at(-1)?.props ?? {}) && { mark }) });
    content = [];
  };
  for (const { text = '', props } of runs) {
    text.split('\n').forEach((line, i) => {
      if (i) end(props);
      const last = content.at(-1);
      if (line && last && equal(last.props, props)) content[content.length - 1] = { text: last.text + line, props };
      else if (line) content.push({ text: line, props });
    });
  }
  end();
  return { blocks };
}
