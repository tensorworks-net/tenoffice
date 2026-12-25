// Where Word leaves out the look of a link. It does not apply the character styles Hyperlink and FollowedHyperlink to what
// a REF or PAGEREF field says, nor to the links in a table of contents, which is why those are not blue. Styles based on
// the two and formatting of the run itself do count there.
import { entryOf } from '../../core/entries.ts';
import type { CharacterProps } from '../../core/text/properties.ts';
import { isParagraph, type RichText } from '../../core/text/text.ts';
import { parseInstruction } from '../fields/instruction.ts';
import type { FieldStart, WordDocument } from '../model.ts';

// By the paragraphs of a text, which of their contents these are.
export type PlainLinks = ReadonlyMap<number, ReadonlySet<number>>;

const LINK_STYLES: ReadonlySet<string> = new Set(['hyperlink', 'followedhyperlink']);
const REFERENCES: ReadonlySet<string> = new Set(['REF', 'PAGEREF']);
const NONE: PlainLinks = new Map();
const known = new WeakMap<RichText, { readonly styles: WordDocument['styles']; readonly links: PlainLinks }>();

export function plainLinksOf(document: WordDocument, text: RichText): PlainLinks {
  const { styles } = document;
  const found = known.get(text);
  if (found?.styles === styles) return found.links;
  const links = findLinks(text, linkStylesOf(styles));
  known.set(text, { styles, links });
  return links;
}

// Remembered, because this is asked for the text of every cell, and some documents have thousands of styles.
const linkStyles = new WeakMap<WordDocument['styles'], ReadonlySet<string>>();
function linkStylesOf(styles: WordDocument['styles']): ReadonlySet<string> {
  let ids = linkStyles.get(styles);
  if (!ids) {
    ids = new Set(Object.keys(styles).filter((id) => entryOf(styles, id)!.type === 'character' && LINK_STYLES.has(entryOf(styles, id)!.name.toLowerCase())));
    linkStyles.set(styles, ids);
  }
  return ids;
}

function findLinks({ blocks }: RichText, styles: ReadonlySet<string>): PlainLinks {
  if (!styles.size) return NONE;
  const links = new Map<number, Set<number>>(), fields: string[] = [];
  for (const [index, block] of blocks.entries()) {
    if (!isParagraph(block)) continue;
    for (const [place, { embed, props: { style, link } }] of block.content.entries()) {
      if (embed?.type === 'fieldStart') fields.push(parseInstruction((embed as FieldStart).instruction).name);
      else if (embed?.type === 'fieldEnd') fields.pop();
      if (!fields.length || style === undefined || !styles.has(style)) continue;
      if (!fields.some((name) => REFERENCES.has(name)) && !(fields.includes('TOC') && (link || fields.includes('HYPERLINK')))) continue;
      const own = links.get(index);
      if (own) own.add(place);
      else links.set(index, new Set([place]));
    }
  }
  return links.size ? links : NONE;
}

// The properties of such a run, for `resolveRun`.
const plain = new WeakMap<CharacterProps, CharacterProps>();
export function withoutStyle(props: CharacterProps): CharacterProps {
  let result = plain.get(props);
  if (!result) {
    const { style: _, ...own } = props;
    plain.set(props, (result = own));
  }
  return result;
}
