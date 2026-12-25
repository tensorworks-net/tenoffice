// Where a document is not as an application's `fits` wants it: the innermost values that do not suit their place.
import { isParagraph, isRichText } from '../src/core/text/text.ts';

export type Fits = (place: readonly string[], value: unknown) => boolean;
export type Found = readonly [place: string, value: unknown];

function* parts(value: unknown): Generator<readonly [place: readonly string[], value: unknown]> {
  if (isRichText(value)) for (const block of value.blocks) {
    if (!isParagraph(block)) { yield [['*'], block]; continue; }
    for (const [key, one] of Object.entries(block.props)) yield [['paragraph', key], one];
    for (const { props, embed } of [...block.content, { props: block.mark ?? {}, embed: undefined }]) {
      for (const [key, one] of Object.entries(props)) yield [['props', key], one];
      if (embed) yield [['*'], embed];
    }
  } else if (Array.isArray(value)) for (const one of value) yield [['*'], one];
  else if (typeof value === 'object' && value !== null && !(value instanceof Uint8Array)) for (const [key, one] of Object.entries(value)) yield [[key], one];
}
// The innermost that do not fit.
export function* misfits(check: Fits, place: readonly string[], value: unknown): Generator<Found> {
  if (check(place, value)) return;
  let isInside = false;
  for (const [key, one] of parts(value)) for (const found of misfits(check, [...place, ...key], one)) { isInside = true; yield found; }
  if (!isInside) yield [place.join('/').replace(/^(layouts|masters|themes|tableStyles|media|commentAuthors)\/[^/]*/, '$1/?'), value];
}
