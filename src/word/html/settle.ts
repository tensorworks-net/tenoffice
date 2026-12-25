// What a page says of its text is often what goes without saying: every piece copied from a browser has all of its
// formatting with it. So what a paragraph and a run have from their styles is left out, and what says nothing.
import { entryOf, setEntry } from '../../core/entries.ts';
import { equal } from '../../core/equal.ts';
import type { CharacterProps, ParagraphProps } from '../../core/text/properties.ts';
import { isParagraph, type Block, type Embed, type Inline, type Paragraph, type RichText } from '../../core/text/text.ts';
import type { Note, Ruby, Table, WordDocument } from '../model.ts';
import { resolveParagraph, resolveRun, type ResolvedParagraph } from '../resolve/index.ts';

const NOTHING: Readonly<Record<string, unknown>> = {
  bold: false, boldComplex: false, italic: false, italicComplex: false, underline: 'none', strike: 'none', caps: 'none', script: 'normal', raise: 0, spacing: 0, scale: 1, kerning: 0, hidden: false, rtl: false, noProof: false,
  color: { auto: true },
  align: 'start', indentStart: 0, indentEnd: 0, indentFirst: 0, spaceBefore: 0, spaceAfter: 0, lineSpacing: { multiple: 1 }, keepWithNext: false, keepLines: false, pageBreakBefore: false, widowControl: true, outlineLevel: 9,
};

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

export class Settler {
  readonly #document: WordDocument;
  readonly #known = new Map<string, { readonly resolved: ResolvedParagraph; readonly runs: Map<string, CharacterProps> }>();

  constructor(document: WordDocument) {
    this.#document = document;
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
    for (const { text, embed, props } of block.content) {
      const own = character(props), last = content.at(-1);
      if (text === undefined) content.push({ embed: this.#embed(embed!), props: own });
      else if (last?.text !== undefined && equal(last.props, own)) content[content.length - 1] = { text: last.text + text, props: last.props };
      else content.push({ text, props: own });
    }
    const props: ParagraphProps = { ...(style !== 'Normal' && { style }), ...(list !== undefined && { list }), ...different(rest, resolved.props), ...(section !== undefined && { section }) };
    return { ...block, props, content };
  }

  #embed(embed: Embed): Embed {
    if (embed.type === 'footnote' || embed.type === 'endnote') return { ...embed, content: this.text((embed as Note).content) } as Note;
    if (embed.type === 'ruby') return { ...embed, base: this.text((embed as Ruby).base), text: this.text((embed as Ruby).text) } as Ruby;
    return embed;
  }
}
