// A text that was edited somewhere else as plain lines, brought back: what is the same stays as it is, with its
// formatting and with what others do to it meanwhile, and only what is new is written.
import type { Delta } from '../../core/text/delta.ts';
import { deltaOf, difference, insertion, newMark, propsAt, type Insertion, type Splice } from '../../core/text/edit/index.ts';
import type { ParagraphProps } from '../../core/text/properties.ts';
import { blockStarts, isParagraph, plainText, type RichText } from '../../core/text/text.ts';
import { matchUp } from './matches.ts';

export interface OutlineLine {
  readonly text: string;
  readonly level?: number;                 // absent: as the line that was there, or the one before
}

export const linesOf = (text: RichText): Required<OutlineLine>[] =>
  text.blocks.filter(isParagraph).map((paragraph) => ({ text: plainText({ blocks: [paragraph] }, () => '\ufffc').replace(/\n$/, ''), level: paragraph.props.level ?? 0 }));

// The delta that turns a text into these lines.
export function rewrite(text: RichText, lines: readonly OutlineLine[]): Delta {
  const old = linesOf(text), starts = blockStarts(text), splices: Splice[] = [], wanted: readonly OutlineLine[] = lines.length ? lines : [{ text: '', level: 0 }];
  const marks = new Map<number, ParagraphProps>(); // what paragraphs are to be whose marks are there already
  const propsOf = (index: number, level?: number): ParagraphProps => {
    const block = text.blocks[index], { level: was, ...props } = isParagraph(block) ? block.props : {}, next = level ?? was;
    return next ? { ...props, level: next } : props;
  };
  const pairs = matchUp(old.map((line) => line.text), wanted.map((line) => line.text));
  const change = (from: number, to: number, first: number, last: number): void => {
    // Between two lines that stayed, what stands in the same place is the same line, changed.
    const common = Math.min(to - from, last - first);
    for (let i = 0; i < common; i++) line(from + i, wanted[first + i]!);
    if (to - from > common) {
      const start = starts[from + common]!, end = starts[to]!, atEnd = to === old.length;
      splices.push({ at: atEnd ? start - 1 : start, delete: end - start });
      // The last mark of a text stays, so it is the one before that goes, and the last becomes what that was.
      if (atEnd) marks.set(old.length - 1, propsOf(from + common - 1, wanted[first + common - 1]!.level));
    }
    if (last - first <= common) return;
    const added = wanted.slice(first + common, last), model = Math.max(0, from + common - 1), mark = ({ level }: OutlineLine): Insertion => newMark(propsOf(model, level));
    const at = starts[from + common]!, look = propsAt(text, Math.max(0, at - 1)), written = (item: OutlineLine): Insertion[] => (item.text ? [insertion(item.text, look)] : []);
    if (from + common < old.length) splices.push({ at, insert: added.flatMap((item) => [...written(item), mark(item)]) });
    else {
      // At the end they come before the last mark, which goes on to the last of them; the line it was for gets another.
      splices.push({ at: at - 1, insert: added.flatMap((item, i) => [mark(i ? added[i - 1]! : wanted[first + common - 1]!), ...written(item)]) });
      marks.set(old.length - 1, propsOf(model, added.at(-1)!.level));
    }
  };
  const line = (index: number, { text: next, level }: OutlineLine): void => {
    const { text: before, level: was } = old[index]!, at = starts[index]!;
    let head = 0, tail = 0;
    while (head < before.length && head < next.length && before[head] === next[head]) head++;
    while (tail < before.length - head && tail < next.length - head && before.at(-1 - tail) === next.at(-1 - tail)) tail++;
    if (before.length > head + tail) splices.push({ at: at + head, delete: before.length - head - tail });
    if (next.length > head + tail) splices.push({ at: at + before.length - tail, insert: [insertion(next.slice(head, next.length - tail), propsAt(text, at + head))] });
    if (level !== undefined && level !== was) marks.set(index, propsOf(index, level));
  };
  let from = 0, first = 0;
  for (const [a, b] of [...pairs, [old.length, wanted.length] as const]) {
    change(from, a, first, b);
    if (a < old.length) line(a, wanted[b]!);
    from = a + 1;
    first = b + 1;
  }
  for (const [index, props] of marks) {
    const block = text.blocks[index], paragraph = isParagraph(block) && difference(block.props, props);
    if (paragraph) splices.push({ at: starts[index + 1]! - 1, retain: 1, paragraph });
  }
  return deltaOf(splices);
}
