// What a document has that a format has no way to say. Formats of text know much less than a document does, so whoever saves
// one in them is told what the file will not have, each kind of thing once.
import type { Warning } from '../../core/document/document.ts';
import { isParagraph, type RichText } from '../../core/text/text.ts';
import type { InlineDrawing, Note, WordDocument } from '../model.ts';
import { drawingsIn, textsIn } from '../walk.ts';

interface Found {
  readonly document: WordDocument;
  readonly embeds: ReadonlySet<string>;    // by their types, drawings by those of the shapes in them
  readonly props: ReadonlySet<string>;     // what runs and paragraphs say of themselves
  readonly sections: number;
}

const some = (value: object): boolean => Object.keys(value).length > 0;
const LOSSES = {
  comments: ['Comments', ({ document }) => some(document.comments)],
  resolved: ['Which comments are resolved', ({ document }) => Object.values(document.comments).some(({ resolved }) => resolved)],
  headers: ['Headers and footers', ({ document }) => some(document.headers)],
  sections: ['The page layout of sections but the last', ({ sections }) => sections > 0],
  revisions: ['Tracked changes', ({ props }) => ['inserted', 'deleted', 'movedFrom', 'movedTo', 'formatChange'].some((name) => props.has(name))],
  formatChanges: ['Tracked changes of formatting', ({ props }) => props.has('formatChange')],
  looks: ['Fonts, colors and spacing', ({ props }) => ['font', 'size', 'color', 'highlight', 'shading', 'align', 'indentStart', 'spaceBefore', 'spaceAfter', 'lineSpacing'].some((name) => props.has(name))],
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
  const embeds = new Set<string>(), props = new Set<string>();
  let sections = 0;
  const say = (own: object | undefined): void => { for (const name in own) props.add(name); };
  const visit = (outer: RichText): void => {
    for (const { blocks } of textsIn(outer)) {
      for (const block of blocks) {
        if (!isParagraph(block)) { embeds.add(block.type); continue; }
        if (block.props.section) sections++;
        say(block.props);
        say(block.mark);
        for (const { embed, props } of block.content) {
          say(props);
          if (!embed) continue;
          embeds.add(embed.type);
          if (embed.type === 'drawing') for (const { type } of drawingsIn((embed as InlineDrawing).drawing)) embeds.add(`drawing ${type}`);
          if (embed.type === 'footnote' || embed.type === 'endnote') visit((embed as Note).content);
        }
      }
    }
  };
  for (const text of [document.body, ...Object.values(document.headers), ...Object.values(document.comments).map(({ content }) => content)]) visit(text);
  return { document, embeds, props, sections };
}
