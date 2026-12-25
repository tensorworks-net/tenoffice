// What a document says about all text has no place in this format but in the styles that are based on nothing. There it wins
// over the style of a table, which it does not where it stands by itself. Text in tables that would look different for it
// says itself what it looked like.
import { entryOf } from '../../core/entries.ts';
import { equal } from '../../core/equal.ts';
import type { CharacterProps } from '../../core/text/properties.ts';
import type { Inline, Paragraph } from '../../core/text/text.ts';
import type { Style, WordDocument } from '../model.ts';
import { resolveParagraph, resolveRun, type Place } from '../resolve/index.ts';

export const onDefaults = <S extends Pick<Style, 'character' | 'paragraph'>>(style: S, { character, paragraph }: WordDocument['defaults']): S =>
  ({ ...style, character: { ...character, ...style.character }, paragraph: { ...paragraph, ...style.paragraph } });

// The document as it is once it is written: all but the fonts of its defaults in the styles, and without what newer
// versions of Word do differently in tables.
export function asWritten(document: WordDocument): WordDocument {
  const { defaults: { character: { font, ...character }, paragraph }, styles, settings } = document;
  const { compatibilityMode: _, overrideTableStyleFontSizeAndJustification: __, ...compatibility } = settings.compatibility;
  return {
    ...document, defaults: { character: font ? { font } : {}, paragraph: {} }, settings: { ...settings, compatibility },
    styles: Object.fromEntries(Object.entries(styles).map(([id, style]) =>
      [id, style.type === 'paragraph' && entryOf(styles, style.basedOn ?? '') === undefined ? onDefaults(style, { character, paragraph }) : style])),
  };
}

export function sayInTable(document: WordDocument, written: WordDocument, paragraph: Paragraph, place: Place): Paragraph {
  const { props, mark, content } = paragraph;
  if (!place.paragraph && !place.character) return paragraph;
  const before = resolveParagraph(document, props, place), after = resolveParagraph(written, props, place);
  const inRun = (run: CharacterProps): CharacterProps => {
    const more = different(place.character, resolveRun(document, run, before).props, resolveRun(written, run, after).props);
    return more ? { ...run, ...more } : run;
  };
  const own = different(place.paragraph, before.props, after.props), newMark = inRun(mark ?? {});
  return {
    ...paragraph, ...(own && { props: { ...props, ...own } }), ...(Object.keys(newMark).length && { mark: newMark }),
    content: content.map((inline): Inline => ({ ...inline, props: inRun(inline.props) })),
  };
}

// Of what the style of the table says, that which looks different.
function different<P extends object>(said: P | undefined, before: P, after: P): Partial<P> | undefined {
  const keys = (Object.keys(said ?? {}) as (keyof P)[]).filter((key) => before[key] !== undefined && !equal(before[key], after[key]));
  return keys.length ? Object.fromEntries(keys.map((key) => [key, before[key]])) as Partial<P> : undefined;
}
