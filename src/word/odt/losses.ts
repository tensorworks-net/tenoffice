// What a text document has that OpenDocument, or whoever reads it, has no way to say. Whoever saves one is told what the
// file will not have, each kind of thing once. What drawings lose is told in core/odf.
import { equal } from '../../core/equal.ts';
import { parseKept } from '../../core/odf/kept.ts';
import { isParagraph, type Inline, type RichText } from '../../core/text/text.ts';
import type { BorderLine, CharacterProps, ParagraphProps } from '../../core/text/properties.ts';
import { sectionOf, type ControlStart, type FieldStart, type InlineDrawing, type PageVariants, type RawEmbed, type SectionProps, type Style, type Table, type WordDocument, type WordEmbed } from '../model.ts';
import { styleSheet } from '../resolve/index.ts';
import { textsIn } from '../walk.ts';

type Losses<T> = readonly (readonly [what: string, has: (one: T) => boolean])[];

const isLine = (line: BorderLine | undefined): boolean => line !== undefined && line.style !== 'none' && line.style !== 'nil';

const OF_DOCUMENTS: Losses<WordDocument> = [
  ['The protection of the document, or of parts of it, is left out', ({ settings: { protection } }) => protection?.enforced === true],
  ['Lines and texts of the document\'s own between its text and the notes become the usual line', ({ noteSeparators }) =>
    Object.values(noteSeparators ?? {}).some(({ first, continued }) => [first, continued].some((text) => text && says(text)))],
  ['The sources of citations are left out; the citations and the bibliography stay as they are', ({ bibliography }) => Boolean(bibliography?.sources.length)],
  ['Rules of the document\'s own on where lines may break are left out', ({ settings: { lineBreakRules: rules } }) => Boolean(rules?.notAtStart ?? rules?.notAtEnd)],
  ['That it is printed as a booklet is left out', ({ settings: { bookFold } }) => bookFold === true],
  ['The background is left out, which Word shows on the web only', ({ settings, background, backgroundFill }) => Boolean(background ?? backgroundFill) && !settings.showBackground],
];
const says = ({ blocks }: RichText): boolean => blocks.some((block) => !isParagraph(block) || block.content.some(({ text, embed }) => text?.trim() || (embed && embed.type !== 'separator')));

const OF_SECTIONS: Losses<SectionProps> = [
  ['Numbers of chapters before those of pages are left out', ({ pageNumbers }) => pageNumbers?.chapterStyle !== undefined],
  ['Text in the middle or at the bottom of its page is written at the top', ({ verticalAlign }) => verticalAlign !== undefined && verticalAlign !== 'top'],
  ['Changes of the pages that are tracked are left out', ({ formatChange }) => formatChange !== undefined],
  ['Footnotes in columns of their own are written like the text', ({ noteColumns, columns }) => noteColumns !== undefined && noteColumns !== (columns?.count ?? 1)],
];

const OF_TABLES: Losses<Table> = [
  ['Rows and cells that are tracked as inserted or deleted are written as they are now', ({ rows }) => rows.some(({ props, cells }) => props.inserted ?? props.deleted ?? cells.some((cell) => cell.props.inserted ?? cell.props.deleted))],
  ['Content controls around rows and cells are left out', ({ rows }) => rows.some(({ props, cells }) => Boolean(props.controls?.start?.length) || cells.some((cell) => cell.props.controls?.start?.length))],
  ['Changes of the looks of tables that are tracked are left out', ({ props, rows }) => Boolean(props.formatChange) || rows.some((row) => Boolean(row.props.formatChange) || row.cells.some((cell) => cell.props.formatChange))],
];

const OF_PARAGRAPHS: Losses<ParagraphProps> = [
  ['What formatting was before it was changed is not in the file', ({ formatChange }) => formatChange !== undefined],
  ['Lines beside paragraphs, and between those with the same borders, are left out', ({ borderBar, borderBetween }) => isLine(borderBar) || isLine(borderBetween)],
  ['Lines that tabs draw down a paragraph are left out', ({ tabs }) => tabs?.some(({ align }) => align === 'bar') ?? false],
  ['Indents that change sides on left pages are written as those of right pages', ({ mirrorIndents, indentStart, indentEnd }) => mirrorIndents === true && indentStart !== indentEnd],
];

const PLAIN: ReadonlySet<string | undefined> = new Set([undefined, 'none', 'default', 'standard', 'contextual', 'standardContextual']);
const OF_TEXT: Losses<CharacterProps> = [
  ['What formatting was before it was changed is not in the file', ({ formatChange }) => formatChange !== undefined],
  ['Text that was moved is written as deleted in one place and inserted in another', ({ movedFrom, movedTo }) => Boolean(movedFrom ?? movedTo)],
  ['Ligatures that are not the usual ones, forms of numbers and stylistic sets are left out', ({ ligatures, numberForm, numberSpacing, stylisticSets }) =>
    !PLAIN.has(ligatures) || !PLAIN.has(numberForm) || !PLAIN.has(numberSpacing) || Boolean(stylisticSets?.length)],
  ['Text that is to fill a width is written as wide as it is', ({ fitText }) => fitText !== undefined],
  ['Paragraphs that go on in the line of the one before them begin a line', ({ runIn }) => runIn === true],
];

const isMarkup = ({ kind }: ControlStart): boolean => kind === 'customXml' || kind === 'smartTag';
const isKept = ({ extra }: { readonly extra?: string }): boolean => /^<(text|loext|field|office):/.test(extra ?? '');
const control = (has: (one: ControlStart) => boolean) => (embed: WordEmbed): boolean => embed.type === 'controlStart' && !isKept(embed as ControlStart) && has(embed as ControlStart);
const OF_EMBEDS: Losses<WordEmbed> = [
  ['Custom XML and smart tags around text are left out', control(isMarkup)],
  ['Content controls no longer show what is in a part of the file, or a property of the document', control(({ binding }) => binding !== undefined)],
  ['Content controls around whole paragraphs become sections if they have a name or are locked, others are left out', control((one) => one.block === true && !isMarkup(one) && one.kind !== 'gallery')],
  ['Fields and other things in the instructions of fields are written as text', (embed) => embed.type === 'fieldStart' && !isKept(embed as FieldStart) && (/\x13/.test((embed as FieldStart).instruction) || (embed as FieldStart).code !== undefined)],
  ['What add-ins keep with their fields is left out', (embed) => (embed as FieldStart).data !== undefined && embed.type === 'fieldStart'],
  ['Who may edit parts of the document is left out', ({ type }) => type === 'permissionStart'],
  ['Tabs that align with the margins become simple ones', ({ type }) => type === 'positionedTab'],
  ['What was not known when the document was read is left out', (embed) => embed.type === 'raw' && parseKept((embed as RawEmbed).xml).some(({ name }) => !/^(text|office|field|loext):/.test(name))],
  ['Text goes around the shape itself, and not around the outline that was drawn for that', (embed) => embed.type === 'drawing' && isOutline((embed as InlineDrawing).anchor)],
];
// A box is what Word gives every drawing that text is to go around closely.
const isOutline = (anchor: InlineDrawing['anchor']): boolean => {
  const { wrap, wrapPolygon: points } = anchor ?? {};
  return (wrap === 'tight' || wrap === 'through') && Boolean(points?.some(([x, y]) => (x > 0.02 && x < 0.98) && (y > 0.02 && y < 0.98)));
};

const OF_STYLES: Losses<Style> = [
  ['Styles of tables are written as the looks of their cells', ({ type, default: usual, table, conditions }) => type === 'table' && !usual && Boolean(table ?? conditions)],
];

export function tellLosses(document: WordDocument, fromOdf: boolean, warn: (message: string) => void): void {
  const told = new Set<string>(), tell = <T>(losses: Losses<T>, one: T | undefined): void => {
    if (one) for (const [what, has] of losses) if (!told.has(what) && has(one)) told.add(what);
  };
  const { body, headers, comments, settings, section } = document, sheet = styleSheet(document), sections = [section], used = new Set<string | undefined>();
  const text = (whole: RichText): void => {
    for (const { blocks } of textsIn(whole)) for (const block of blocks) {
      if (isParagraph(block)) {
        const own = sectionOf(block.props);
        if (own) sections.push(own);
        used.add(block.props.style);
        tell(OF_PARAGRAPHS, block.props);
        tell(OF_TEXT, block.mark);
        for (const inline of block.content) one(inline);
      } else embed(block as WordEmbed);
    }
  };
  const one = ({ props, embed: inner }: Inline): void => {
    tell(OF_TEXT, props);
    if (inner) embed(inner as WordEmbed);
  };
  const embed = (inner: WordEmbed): void => {
    tell(OF_EMBEDS, inner);
    if (inner.type === 'table') {
      tell(OF_TABLES, inner as Table);
      used.add((inner as Table).props.style);
    }
    if (inner.type === 'footnote' || inner.type === 'endnote') text((inner as { readonly content: RichText }).content);
  };
  [body, ...Object.values(headers), ...Object.values(comments).map(({ content }) => content)].forEach(text);
  tell(OF_DOCUMENTS, document);
  for (const own of sections) tell(OF_SECTIONS, own);
  for (const style of new Set([...used].flatMap((id) => sheet.chain(id)))) {
    tell(OF_STYLES, style);
    tell(OF_PARAGRAPHS, style.paragraph);
    tell(OF_TEXT, style.character);
  }
  if (!fromOdf && sections.some(({ lineNumbers }) => !equal(lineNumbers, section.lineNumbers))) told.add('Line numbers of single sections become those of the whole document, or go');
  if (!fromOdf && sections.some(({ headers: above, footers: below, firstPageDiffers }) => [above, below].some((variants: PageVariants = {}) => (variants.first && !firstPageDiffers) || (variants.even && !settings.evenAndOddHeaders)))) {
    told.add('Headers and footers for first and even pages that are switched off are left out');
  }
  told.forEach(warn);
}
