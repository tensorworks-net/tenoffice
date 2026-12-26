// Tracked changes (§5.5). They are described once, in text:tracked-changes, and the text has marks where they are. What
// was deleted is only there: here it goes back to its place, for in Word it stands in the text and is struck out.
import { child, elements, textContent, type XmlElement } from '../../core/package/xml.ts';
import { equal } from '../../core/equal.ts';
import type { CharacterProps, ParagraphProps, Revision } from '../../core/text/properties.ts';
import { isEmpty, isParagraph, type Block, type Embed, type Inline, type Paragraph, type RichText } from '../../core/text/text.ts';
import type { Table } from '../model.ts';

export interface Change {
  readonly kind: 'insertion' | 'deletion' | 'format-change';
  readonly revision: Revision;
  readonly content: XmlElement;            // of a deletion
}
export interface ChangeMark extends Embed { readonly type: 'change'; readonly at: 'start' | 'end' | 'point'; readonly id: string }

// The lists are at the start of the text, and of each header.
export function readChanges(lists: readonly XmlElement[]): ReadonlyMap<string, Change> {
  const changes = new Map<string, Change>();
  for (const region of lists.flatMap((list) => [...elements(list, 'text:changed-region')])) {
    const id = region.attributes['xml:id'] ?? region.attributes['text:id'], [content] = elements(region);
    const kind = content?.name.slice(5);
    if (!id || !content || (kind !== 'insertion' && kind !== 'deletion' && kind !== 'format-change')) continue;
    const info = child(content, 'office:change-info'), author = textContent(child(info, 'dc:creator')) || info?.attributes['office:chg-author'], date = textContent(child(info, 'dc:date')) || info?.attributes['office:chg-date-time'];
    changes.set(id, { kind, content, revision: { ...(author && { author }), ...(date && !date.startsWith(NO_DATE) && { date: toWordDate(date) }) } });
  }
  return changes;
}

export const NO_DATE = '1970-01-01T00:00:00'; // where one has to be said

// Both mean the time on the clock there, but Word adds a Z.
export const toWordDate = (date: string): string => (/^\d{4}-\d\d-\d\dT\d\d:\d\d/.test(date) ? `${date.replace(/(\.\d*)?(Z|[+-]\d\d:\d\d)?$/, '')}Z` : date);
export const toOdfDate = (date: string): string => date.replace(/Z$/, '');

const change = <T extends CharacterProps>(props: T, revisions: readonly Change[]): T => {
  let result = props;
  for (const { kind, revision } of revisions) {
    if (kind === 'insertion') result = { ...result, inserted: revision };
    if (kind === 'format-change') result = { ...result, formatChange: { ...revision, before: props } };
  }
  return result;
};

const deletedProps = <T extends { readonly deleted?: Revision }>(props: T, revision: Revision): T => ({ ...props, deleted: revision });
const deletedParagraph = (block: Paragraph, revision: Revision, mark = true): Paragraph => ({
  ...block, content: block.content.map((inline) => ({ ...inline, props: deletedProps(inline.props, revision) })), ...(mark && { mark: deletedProps(block.mark ?? {}, revision) }),
});
const deletedBlock = (block: Block, revision: Revision): Block => {
  if (isParagraph(block)) return deletedParagraph(block, revision);
  if (block.type !== 'table') return block;
  const table = block as unknown as Table;
  return { ...table, rows: table.rows.map((row) => ({ ...row, props: deletedProps(row.props, revision) })) } as Table;
};

// `character` is what its last paragraph says for all of its text.
interface DeletedText extends RichText { readonly character: CharacterProps }

export class ChangeReader {
  readonly #changes: ReadonlyMap<string, Change>;
  readonly #read: (content: XmlElement) => DeletedText;
  readonly #open = new Map<string, Change>();

  constructor(changes: ReadonlyMap<string, Change>, read: (content: XmlElement) => DeletedText) {
    this.#changes = changes;
    this.#read = read;
  }

  // What was deleted between paragraphs.
  between(id: string): readonly Block[] {
    const known = this.#changes.get(id);
    return known?.kind === 'deletion' ? this.#read(known.content).blocks.map((block) => deletedBlock(block, known.revision)) : [];
  }
  mark(at: ChangeMark['at'], id: string): void {
    const known = this.#changes.get(id);
    if (known && at === 'start') this.#open.set(id, known);
    if (at === 'end') this.#open.delete(id);
  }

  // The paragraph with its marks turned into properties; more than one if a deleted one ended in it. What is said of the
  // paragraph is for the first of them then, and the last one deleted says what is to be said of the rest. `character` is
  // what the paragraph says for all of its text.
  apply(block: Paragraph, character: CharacterProps): readonly Block[] {
    if (!this.#open.size && !block.content.some(({ embed }) => embed?.type === 'change')) return [block];
    const blocks: Block[] = [];
    let content: Inline[] = [], { props } = block, common = character;
    const add = (inline: Inline): void => {
      const last = content.at(-1);
      if (inline.text !== undefined && last?.text !== undefined && equal(last.props, inline.props)) content[content.length - 1] = { text: last.text + inline.text, props: last.props };
      else content.push(inline);
    };
    for (const inline of block.content) {
      const mark = inline.embed?.type === 'change' ? (inline.embed as ChangeMark) : undefined, open = [...this.#open.values()];
      if (!mark) {
        const own = common === character ? inline.props : rebased(inline.props, character, common);
        add(open.length || own !== inline.props ? { ...inline, props: change(own, open) } : inline);
      } else if (mark.at !== 'point') this.mark(mark.at, mark.id);
      else {
        const known = this.#changes.get(mark.id);
        if (known?.kind !== 'deletion') continue;
        const { blocks: gone, character: below } = this.#read(known.content), inserted = open.filter(({ kind }) => kind === 'insertion');
        gone.forEach((inner, i) => {
          if (!isParagraph(inner)) {
            if (content.length) blocks.push({ ...block, props, content });
            content = [];
            blocks.push(deletedBlock(inner, known.revision));
            return;
          }
          const isLast = i === gone.length - 1, { content: own, mark: end } = deletedParagraph(inner, known.revision, !isLast);
          if (i > 0) props = inner.props;
          if (i > 0 && isLast) common = below;
          for (const inline of own) add(inserted.length ? { ...inline, props: change(inline.props, inserted) } : inline);
          if (isLast) return;
          blocks.push({ type: 'paragraph', props, ...(end && { mark: end }), content });
          content = [];
        });
      }
    }
    const open = [...this.#open.values()].filter(({ kind }) => kind === 'insertion'), own = common === character ? block.mark ?? {} : rebased(block.mark ?? {}, character, common), mark = open.length ? change(own, open) : own;
    blocks.push({ type: 'paragraph', props, ...(!isEmpty(mark) && { mark }), content });
    return blocks;
  }
}

// The properties of text that comes under another paragraph.
const rebased = (props: CharacterProps, from: CharacterProps, to: CharacterProps): CharacterProps => {
  const own = Object.fromEntries(Object.entries(props).filter(([key, value]) => !equal(value, from[key as keyof CharacterProps]))) as CharacterProps;
  return { ...to, ...own };
};
