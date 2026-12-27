// Word numbers a content control when its content ends. Of two with the same
// number it is therefore the inner one, or the earlier sibling, that keeps it.
import type { RichText } from '../../core/text/text.ts';
import type { ControlStart, WordDocument } from '../model.ts';
import { embedsIn } from '../walk.ts';

export function controlNumbers(document: WordDocument): (id: string) => number {
  const used = new Set<number>();
  let reserved: Set<number> | undefined, next = 0;
  return (id) => {
    const value = Number(id);
    let number = Number.isSafeInteger(value) ? value | 0 : 0;
    if (!number || used.has(number)) {
      // Only documents with a collision need a scan. Do not take the number
      // of an unrelated control, even in a later part of the package.
      reserved ??= existing(document);
      do number = ++next; while (reserved.has(number) || used.has(number));
    }
    used.add(number);
    return number;
  };
}

function existing(document: WordDocument): Set<number> {
  const ids = new Set<number>();
  const add = ({ id }: ControlStart) => { if (id !== undefined) ids.add(Number(id) | 0); };
  function visit(text: RichText): void {
    for (const { embed } of embedsIn(text)) {
      if (embed.type === 'controlStart') add(embed);
      else if (embed.type === 'footnote' || embed.type === 'endnote') visit(embed.content);
      else if (embed.type === 'table') for (const row of embed.rows) {
        row.props.controls?.start?.forEach(add);
        for (const cell of row.cells) cell.props.controls?.start?.forEach(add);
      }
    }
  }
  visit(document.body);
  Object.values(document.headers).forEach(visit);
  for (const comment of Object.values(document.comments)) visit(comment.content);
  for (const separator of [document.noteSeparators?.footnote, document.noteSeparators?.endnote]) {
    if (separator) for (const text of [separator.first, separator.continued, separator.notice]) if (text) visit(text);
  }
  return ids;
}
