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

export function readChanges(element: XmlElement | undefined): ReadonlyMap<string, Change> {
  const changes = new Map<string, Change>();
  for (const region of elements(element, 'text:changed-region')) {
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

export class ChangeReader {
  readonly #changes: ReadonlyMap<string, Change>;
  readonly #read: (content: XmlElement) => RichText;
  readonly #open = new Map<string, Change>();

  constructor(changes: ReadonlyMap<string, Change>, read: (content: XmlElement) => RichText) {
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

  // The paragraph with its marks turned into properties; more than one if a deleted one ended in it.
  apply(block: Paragraph): readonly Block[] {
    if (!this.#open.size && !block.content.some(({ embed }) => embed?.type === 'change')) return [block];
    const blocks: Block[] = [];
    let content: Inline[] = [];
    const add = (inline: Inline): void => {
      const last = content.at(-1);
      if (inline.text !== undefined && last?.text !== undefined && equal(last.props, inline.props)) content[content.length - 1] = { text: last.text + inline.text, props: last.props };
      else content.push(inline);
    };
    for (const inline of block.content) {
      const mark = inline.embed?.type === 'change' ? (inline.embed as ChangeMark) : undefined, open = [...this.#open.values()];
      if (!mark) add(open.length ? { ...inline, props: change(inline.props, open) } : inline);
      else if (mark.at !== 'point') this.mark(mark.at, mark.id);
      else {
        const known = this.#changes.get(mark.id);
        if (known?.kind !== 'deletion') continue;
        const gone = this.#read(known.content).blocks, inserted = open.filter(({ kind }) => kind === 'insertion');
        gone.forEach((inner, i) => {
          const last = i === gone.length - 1;
          if (!isParagraph(inner)) {
            if (content.length) blocks.push({ ...block, content });
            content = [];
            blocks.push(deletedBlock(inner, known.revision));
            return;
          }
          const { content: own, props, mark: end } = deletedParagraph(inner, known.revision, !last);
          for (const inline of own) add(inserted.length ? { ...inline, props: change(inline.props, inserted) } : inline);
          if (last) return;
          blocks.push({ type: 'paragraph', props, ...(end && { mark: end }), content });
          content = [];
        });
      }
    }
    const open = [...this.#open.values()].filter(({ kind }) => kind === 'insertion'), mark = open.length ? change(block.mark ?? {}, open) : block.mark;
    const { pageBreakBefore, ...props } = block.props, first = blocks[0];
    // The break is before all of it.
    if (pageBreakBefore && first && isParagraph(first)) blocks[0] = { ...first, props: { ...first.props, pageBreakBefore } };
    const kept: ParagraphProps = blocks.length ? props : block.props;
    blocks.push({ type: 'paragraph', props: kept, ...(mark && !isEmpty(mark) && { mark }), content });
    return blocks;
  }
}
