// What a page says of its text is often what goes without saying: every piece copied from a browser has all of its
// formatting with it. So what a paragraph and a run have from their styles is left out, and what says nothing.
import { entryOf, setEntry } from '../../core/entries.ts';
import { equal } from '../../core/equal.ts';
import type { CharacterProps, ParagraphProps } from '../../core/text/properties.ts';
import { isParagraph, type Block, type Embed, type Inline, type Paragraph, type RichText } from '../../core/text/text.ts';
import type { Note, Ruby, Table, WordDocument } from '../model.ts';
import { markScripts } from '../scripts.ts';
import { NOTHING, resolveParagraph, resolveRun, type ResolvedParagraph } from '../resolve/index.ts';

// `below` is what there is without them.
function different<P extends object>(props: P, below: object): P {
  const result: Record<string, unknown> = {};
  for (const [key, value] of Object.entries(props)) {
    const under = entryOf(below as Record<string, unknown>, key) ?? entryOf(NOTHING, key);
    if (value === undefined || equal(value, under) || (isNone(value) && (under === undefined || isNone(under)))) continue;
    setEntry(result, key, key === 'font' ? fontsOf(value as object, (under ?? {}) as object) : value);
    if (entryOf(result, key) === undefined) delete result[key];
  }
  return result as P;
}
const isNone = (value: unknown): boolean => typeof value === 'object' && value !== null && (value as { readonly style?: string }).style === 'none';
function fontsOf(own: object, below: object): object | undefined {
  const left = Object.entries(own).filter(([slot, name]) => name !== entryOf(below as Record<string, unknown>, slot));
  return left.length ? Object.fromEntries(left) : undefined;
}

const leftToLetters = ({ props: { rtl, ...props }, ...inline }: Inline): Inline => ({ ...inline, props: rtl === false ? { ...props, rtl } : props }) as Inline;

export class Settler {
  readonly #document: WordDocument;
  readonly #isMarked: boolean;
  readonly #known = new Map<string, { readonly resolved: ResolvedParagraph; readonly runs: Map<string, CharacterProps> }>();

  // Pages of Word's own say of each piece whether it runs from right to left (`isMarked`), and others leave that to the letters.
  constructor(document: WordDocument, isMarked = false) {
    this.#document = document;
    this.#isMarked = isMarked;
  }

  text({ blocks }: RichText): RichText {
    return { blocks: blocks.map((block) => (isParagraph(block) ? this.#paragraph(block) : block.type === 'table' ? this.#table(block as unknown as Table) as Block : block)) };
  }

  #table(table: Table): Table {
    return { ...table, rows: table.rows.map((row) => ({ ...row, cells: row.cells.map((cell) => ({ ...cell, content: this.text(cell.content) })) })) };
  }

  #paragraph(block: Paragraph): Paragraph {
    const { style = 'Normal', list, section, ...rest } = block.props, key = `${style} ${list ? `${list.id} ${list.level}` : ''}`;
    let known = this.#known.get(key);
    if (!known) this.#known.set(key, (known = { resolved: resolveParagraph(this.#document, { ...(style !== 'Normal' && { style }), ...(list && { list }) }), runs: new Map() }));
    const { resolved, runs } = known;
    const below = (style: string | undefined): CharacterProps => {
      let found = runs.get(style ?? '');
      if (!found) runs.set(style ?? '', (found = resolveRun(this.#document, style === undefined ? {} : { style }, resolved).props));
      return found;
    };
    const character = ({ style, link, ...props }: CharacterProps): CharacterProps => {
      const own = different(props, below(style));
      return style === undefined && !link ? own : { ...(style !== undefined && { style }), ...own, ...(link && { link }) };
    };
    const content: Inline[] = [];
    const isRtl = rest.rtl ?? resolved.props.rtl ?? false;
    // In a paragraph from right to left every run has inherited that.
    const pieces = this.#isMarked ? block.content : markScripts(isRtl ? block.content.map(leftToLetters) : block.content, isRtl ? 'rtl' : 'ltr');
    for (const { text, embed, props } of pieces) {
      const own = character(props), last = content.at(-1);
      if (text === undefined) content.push({ embed: this.#embed(embed!), props: own });
      else if (last?.text !== undefined && equal(last.props, own)) content[content.length - 1] = { text: last.text + text, props: last.props };
      else content.push({ text, props: own });
    }
    const { mark: said, ...others } = block, mark = said && character(said), props: ParagraphProps = { ...(style !== 'Normal' && { style }), ...(list !== undefined && { list }), ...different(rest, resolved.props), ...(section !== undefined && { section }) };
    return { ...others, props, content, ...(mark && Object.keys(mark).length > 0 && { mark }) };
  }

  #embed(embed: Embed): Embed {
    if (embed.type === 'footnote' || embed.type === 'endnote') return { ...embed, content: this.text((embed as Note).content) } as Note;
    if (embed.type === 'ruby') return { ...embed, base: this.text((embed as Ruby).base), text: this.text((embed as Ruby).text) } as Ruby;
    return embed;
  }
}
