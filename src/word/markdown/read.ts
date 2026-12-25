// Reads Markdown as the page that it stands for, and gives that the looks of a new document: what a text in Markdown says
// is what things are, not how they look.
import type { DocumentProperties, ReadOptions } from '../../core/document/document.ts';
import { entryOf } from '../../core/entries.ts';
import { decodeFile } from '../../core/package/encoding.ts';
import type { ParagraphProps } from '../../core/text/properties.ts';
import { isParagraph, type Block, type Embed, type Inline, type RichText } from '../../core/text/text.ts';
import { BUILT_IN_STYLES, TEMPLATE_STYLES } from '../built-in.ts';
import { createDocument } from '../create.ts';
import { read as readHtml } from '../html/read.ts';
import type { Note, Style, Table, WordDocument } from '../model.ts';
import { CODE_STYLES } from '../text/styles.ts';
import { markdownToHtml, type MarkdownOptions } from './html.ts';

// Tables have lines, and their heads are not centered.
const LOOK = '<style>table { mso-style-name: "Table Grid"; border-collapse: collapse } td, th { padding: 0 } th:not([align]) { text-align: left }</style>';

const STYLES: Readonly<Record<string, Style>> = {
  ...TEMPLATE_STYLES, ...CODE_STYLES,
  BlockText: { type: 'paragraph', name: 'Block Text', basedOn: 'Normal', priority: 99, unhideWhenUsed: true, paragraph: { indentStart: 30, indentEnd: 30 } },
};
const QUOTED = STYLES['BlockText']!.paragraph!;

export function read(source: Uint8Array | string, { github = true }: ReadOptions & MarkdownOptions = {}): WordDocument {
  const text = typeof source === 'string' ? source : decodeFile(source).text, { properties, rest } = frontMatter(text);
  const { body, media, lists, listDefinitions, styles: used } = readHtml(LOOK + markdownToHtml(rest, { github }));
  const names = Object.keys(used).filter((id) => !(Object.hasOwn(TEMPLATE_STYLES, id)) && id !== 'NormalWeb'), styles = Object.fromEntries(names.map((id) => [id, entryOf(STYLES, id) ?? entryOf(BUILT_IN_STYLES, id) ?? entryOf(used, id)!]));
  return createDocument(restyled(body), { styles: { ...TEMPLATE_STYLES, ...styles }, media, lists, listDefinitions, properties });
}

function restyled({ blocks }: RichText): RichText {
  return { blocks: blocks.map((block): Block => (isParagraph(block) ? { ...block, props: propsOf(block.props), content: block.content.map(inline) } : block.type === 'table' ? table(block as unknown as Table) as Block : block)) };
}

// Space above and below comes from the styles.
function propsOf({ spaceBefore: _, spaceAfter: _1, style, ...props }: ParagraphProps): ParagraphProps {
  const isText = style === undefined || style === 'NormalWeb', isItem = props.list !== undefined || (isText && props.indentStart !== undefined && !(props.indentEnd !== undefined && props.indentStart === QUOTED.indentStart));
  if (!isText) return { style, ...props };
  // An item with `p` in it has space around it.
  return isItem ? { style: 'ListParagraph', ...props, ...(style === 'NormalWeb' && { contextualSpacing: false }) } : props;
}

const inline = ({ embed, ...rest }: Inline): Inline => (embed ? { ...rest, embed: isNote(embed) ? { ...embed, content: restyled(embed.content) } as Note : embed } : rest);
const isNote = (embed: Embed): embed is Note => embed.type === 'footnote' || embed.type === 'endnote';

function table({ props: { style }, rows: all, ...rest }: Table): Table {
  // There is no table without a head: one with a single row has an empty one, see `write`.
  const isEmpty = all.length === 2 && all[0]!.cells.every(({ content: { blocks } }) => blocks.every((block) => isParagraph(block) && !block.content.length)), rows = isEmpty ? all.slice(1) : all;
  return {
    ...rest, props: { ...(style !== undefined && { style }), look: { firstRow: true, bandedRows: true } },
    rows: rows.map(({ props: { header }, cells }) => ({ props: header ? { header } : {}, cells: cells.map(({ props: { span, merge }, content }) => ({ props: { ...(span && { span }), ...(merge && { merge }) }, content: restyled(content) })) })),
  };
}

// Many begin with some lines of YAML between dashes, that say who wrote it and when.
const PROPERTIES: Readonly<Record<string, keyof DocumentProperties>> = { title: 'title', author: 'author', description: 'description', subtitle: 'subject', subject: 'subject', keywords: 'keywords', tags: 'keywords', date: 'created', lang: 'language', category: 'category' };
function frontMatter(text: string): { readonly properties: DocumentProperties; readonly rest: string } {
  const found = /^\ufeff?---[ \t]*\r?\n((?:[\w-]+[ \t]*:.*\r?\n|[ \t]+.*\r?\n|- .*\r?\n|#.*\r?\n|\r?\n)*)(?:---|\.\.\.)[ \t]*(?:\r?\n|$)/.exec(text), properties: Record<string, string> = {};
  if (!found || !/^[\w-]+[ \t]*:/m.test(found[1]!)) return { properties, rest: text };
  for (const line of found[1]!.split(/\r?\n/)) {
    const [, key, said = ''] = /^([\w-]+)[ \t]*:[ \t]*(.*?)[ \t]*$/.exec(line) ?? [], name = entryOf(PROPERTIES, key?.toLowerCase() ?? ''), value = said.replace(/^(["'])(.*)\1$/, '$2').replace(/^\[(.*)\]$/, '$1');
    if (name && value && (name !== 'created' || /^\d{4}-\d\d-\d\d/.test(value))) properties[name] = name === 'created' && value.length === 10 ? `${value}T00:00:00Z` : value;
  }
  return { properties, rest: text.slice(found[0].length) };
}
