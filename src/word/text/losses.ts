// What a document has that a format has no way to say. Formats of text know much less than a document does, so whoever saves
// one in them is told what the file will not have, each kind of thing once.
import type { Warning } from '../../core/document/document.ts';
import { entryOf } from '../../core/entries.ts';
import { languageId } from '../../core/text/languages.ts';
import type { CharacterProps } from '../../core/text/properties.ts';
import { isParagraph, type RichText } from '../../core/text/text.ts';
import type { InlineDrawing, Note, SectionProps, Table, WordDocument } from '../model.ts';
import { drawingsIn, textsIn } from '../walk.ts';

interface Found {
  readonly document: WordDocument;
  readonly embeds: ReadonlySet<string>;    // by their types, drawings by those of the shapes in them
  readonly props: ReadonlySet<string>;     // what runs and paragraphs say of themselves
  readonly tables: ReadonlySet<string>;    // what tables and rows say of themselves
  readonly languages: ReadonlySet<string>;
  readonly sections: readonly SectionProps[]; // but the last
  readonly isHidden: boolean;              // some of its text
}

const some = (value: object): boolean => Object.keys(value).length > 0;
const LOSSES = {
  comments: ['Comments', ({ document }) => some(document.comments)],
  resolved: ['Which comments are resolved', ({ document }) => Object.values(document.comments).some(({ resolved }) => resolved)],
  headers: ['Headers and footers', ({ document }) => some(document.headers)],
  hidden: ['Hidden text', ({ isHidden }) => isHidden],
  sections: ['The page layout of sections but the last', ({ sections }) => sections.length > 0],
  revisions: ['Tracked changes', ({ props }) => ['inserted', 'deleted', 'movedFrom', 'movedTo', 'formatChange'].some((name) => props.has(name))],
  formatChanges: ['Tracked changes of formatting', ({ props }) => props.has('formatChange')],
  looks: ['Fonts, colors and spacing', ({ props }) => ['font', 'size', 'color', 'highlight', 'shading', 'align', 'indentStart', 'spaceBefore', 'spaceAfter', 'lineSpacing'].some((name) => props.has(name))],
  effects: ['Effects of text, such as a glow', ({ props }) => props.has('effects')],
  openType: ['Ligatures and other choices among the letters of a font', ({ props }) => ['ligatures', 'numberForm', 'numberSpacing', 'stylisticSets', 'contextualAlternates'].some((name) => props.has(name))],
  languages: ['Languages without a number', ({ languages }) => [...languages].some((tag) => languageId(tag) === undefined)],
  tableTexts: ['Titles and descriptions of tables', ({ tables }) => tables.has('title') || tables.has('description')],
  hiddenRows: ['That rows are hidden', ({ tables }) => tables.has('hidden')],
  pageWords: ['Page numbers as words', ({ document, sections }) => [...sections, document.section].some(({ pageNumbers }) => /^(?:ordinal|cardinal)/.test(pageNumbers?.format ?? ''))],
  controls: ['Content controls', ({ embeds }) => embeds.has('controlStart')],
  fields: ['How fields are computed', ({ embeds }) => embeds.has('fieldStart')],
  shapes: ['Shapes and charts', ({ embeds }) => ['drawing shape', 'drawing group', 'drawing chart', 'drawing diagram'].some((type) => embeds.has(type))],
  pictures: ['Pictures', ({ embeds }) => embeds.has('drawing picture')],
  objects: ['Embedded documents', ({ embeds }) => embeds.has('drawing object')],
  unknown: ['XML that is not understood', ({ embeds }) => embeds.has('raw')],
  parts: ['Macros and other parts of the original file', ({ document }) => document.kept !== undefined],
} as const satisfies Readonly<Record<string, readonly [what: string, has: (found: Found) => boolean]>>;

export type Loss = keyof typeof LOSSES;

export function tellLosses(document: WordDocument, onWarning: ((warning: Warning) => void) | undefined, losses: readonly Loss[]): void {
  if (!onWarning) return;
  const found = survey(document);
  for (const loss of losses) { const [what, has] = LOSSES[loss]; if (has(found)) onWarning({ message: `${what} cannot be written in this format` }); }
}

function survey(document: WordDocument): Found {
  const embeds = new Set<string>(), props = new Set<string>(), tables = new Set<string>(), languages = new Set<string>(), sections: SectionProps[] = [];
  let isHidden = false;
  const say = (own: object | undefined, names = props): void => { for (const name in own) names.add(name); };
  const visit = (outer: RichText): void => {
    for (const { blocks } of textsIn(outer)) {
      for (const block of blocks) {
        if (!isParagraph(block)) {
          embeds.add(block.type);
          if (block.type === 'table') for (const { props } of [block as unknown as Table, ...(block as unknown as Table).rows]) say(props, tables);
          continue;
        }
        if (block.props.section) sections.push(block.props.section as SectionProps);
        say(block.props);
        say(block.mark);
        for (const { text, embed, props } of block.content) {
          say(props);
          isHidden ||= !!text && hides(document, props, block.props.style);
          for (const tag of languagesOf(props)) languages.add(tag);
          if (!embed) continue;
          embeds.add(embed.type);
          if (embed.type === 'drawing') for (const { type } of drawingsIn((embed as InlineDrawing).drawing)) embeds.add(`drawing ${type}`);
          if (embed.type === 'footnote' || embed.type === 'endnote') visit((embed as Note).content);
        }
      }
    }
  };
  for (const text of [document.body, ...Object.values(document.headers), ...Object.values(document.comments).map(({ content }) => content)]) visit(text);
  return { document, embeds, props, tables, languages, sections, isHidden };
}

// Said by the text itself, or else by its style, or that of its paragraph.
function hides({ styles }: WordDocument, { hidden, style }: CharacterProps, paragraph: string | undefined): boolean {
  const says = (id: string | undefined, depth = 0): boolean | undefined => {
    const own = id === undefined || depth > DEEPEST ? undefined : entryOf(styles, id);
    return own && (own.character?.hidden ?? says(own.basedOn, depth + 1));
  };
  return hidden ?? says(style) ?? says(paragraph) ?? false;
}
const DEEPEST = 20;                        // styles that are based on each other

const languagesOf = ({ language, languageEastAsian, languageComplex }: CharacterProps): readonly string[] => [language, languageEastAsian, languageComplex].filter((tag) => tag !== undefined);
