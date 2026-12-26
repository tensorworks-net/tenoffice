// Every rich text there is in a document or a part of it, however deep: cells, headers, notes, the text of shapes. Not that
// of a shape that is only shown `instead` of an object: it says what the object does, and nobody can write into it.
import type { Path } from '../../document/op.ts';
import { entryOf } from '../../entries.ts';
import { embeds, isRichText, type RichText } from '../text.ts';

export interface TextAt {
  readonly path: Path;
  readonly text: RichText;
}

export function* textsIn(value: unknown, path: Path = []): Generator<TextAt> {
  if (typeof value !== 'object' || value === null || ArrayBuffer.isView(value)) return;
  if (isRichText(value)) {
    yield { path, text: value };
    for (const { offset, embed } of embeds(value)) yield* textsIn(embed, [...path, offset]);
  } else if (Array.isArray(value)) {
    if (typeof value[0] === 'object') for (let i = 0; i < value.length; i++) yield* textsIn(value[i], [...path, i]);
  } else for (const key in value) if (key !== 'instead') yield* textsIn(entryOf(value as Record<string, unknown>, key), [...path, key]);
}
