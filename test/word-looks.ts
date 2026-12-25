// What a document looks like, whatever its styles are called and wherever it says something: for each paragraph and run all
// that holds for it in the end. Two documents that look the same have the same, though one says more than the other.
import { equal } from '../src/core/equal.ts';
import type { Drawing, Picture, Shape } from '../src/core/drawing/model.ts';
import type { CharacterProps, Shading } from '../src/core/text/properties.ts';
import { isParagraph, type Embed, type RichText } from '../src/core/text/text.ts';
import type { Comment, FieldStart, InlineDrawing, Note, PageVariants, SectionProps, Table, TableBorders, WordDocument } from '../src/word/model.ts';
import { labelsOf, resolveParagraph, resolveRun, resolveTable, type Place, type TextLabels } from '../src/word/resolve/index.ts';
import { completeResolved, completeRun } from '../src/word/rtf/absolute.ts';

type Looks = Readonly<Record<string, unknown>>;
const NOWHERE: Place = {};

// `sayable` leaves out of a look what a format has no word for, so that runs that differ in nothing else are one.
export function looksOf(document: WordDocument, sayable: (look: Looks) => Looks = (look) => look): Looks {
  const { body, section, comments, properties, settings: { compatibility: _, latentStyles: _1, math: _2, ...settings }, background, backgroundFill } = document;
  const looks = new Looker(document, sayable);
  return sayable({ body: looks.text(body), section: looks.section(section), comments: Object.values(comments).map((comment) => looks.comment(comment)), properties: without(properties, 'extra', 'application'), settings, background, backgroundFill });
}

const without = (value: object, ...keys: readonly string[]): Looks => Object.fromEntries(Object.entries(value).filter(([key]) => !keys.includes(key)));

class Looker {
  readonly #document: WordDocument;
  readonly #sayable: (look: Looks) => Looks;
  constructor(document: WordDocument, sayable: (look: Looks) => Looks) { [this.#document, this.#sayable] = [document, sayable]; }

  text(text: RichText, place: Place = NOWHERE, labels: TextLabels = labelsOf(this.#document, text)): readonly Looks[] {
    return text.blocks.flatMap((block, i): readonly Looks[] => {
      if (!isParagraph(block) && block.type !== 'table') return []; // where a range begins or ends
      if (!isParagraph(block)) return [this.#table(block as unknown as Table, place, labels, i)];
      const resolved = resolveParagraph(this.#document, block.props, place), { section, frame, tabs, shading, list: _, formatChange, extra: _1, style: _2, ...props } = completeResolved(resolved.props), label = labels.paragraphs.get(i);
      const run = (own: CharacterProps): Looks => {
        const { style: _, extra: _1, link: _2, shading, formatChange, ...props } = completeRun(resolveRun(this.#document, own, resolved).props);
        return this.#sayable({ ...props, shading: plainer(shading), ...(formatChange && { formatChange: without(formatChange, 'before') }) });
      };
      return [{
        paragraph: { ...props, tabs: tabs?.map((tab) => ({ align: 'start', leader: 'none', ...tab })), shading: plainer(shading) }, runs: joined(block.content.filter(({ embed }) => !isAround(embed)).map(({ text, embed, props }) => ({ ...(text === undefined ? { embed: this.#embed(embed!, place) } : { text }), ...(!/End$|Start$/.test(embed?.type ?? '') && { props: run(props) }) }))), mark: run(block.mark ?? {}),
        ...(label && { label: label.text }), ...(frame ? { frame } : {}), ...(section ? { section: this.section(section as SectionProps) } : {}), ...(formatChange && { formatChange: without(formatChange, 'before') }),
      }];
    });
  }

  #table(table: Table, place: Place, labels: TextLabels, index: number): Looks {
    const { props, rows } = resolveTable(this.#document, table, place), within = labels.tables.get(index);
    return {
      table: { indent: 0, align: 'start', ...without(props, 'style', 'look', 'borders', 'extra', 'layout', 'shading', 'cellSpacing') }, columns: table.columns,
      rows: rows.map((row, r) => ({
        ...without(row.props, 'exceptions', 'extra', 'conditional', 'align', 'controls'), cellSpacing: row.props.cellSpacing || row.table.cellSpacing || 0,
        cells: row.cells.map((cell, c) => ({ ...without(cell.props, 'extra', 'conditional', 'borders', 'shading', 'width', 'controls'), shading: plainer(cell.props.shading), borders: sides(cell.props.borders), content: this.text(table.rows[r]!.cells[c]!.content, cell.place, within?.[r]?.[c]) })),
      })),
    };
  }

  #embed(embed: Embed, place: Place): unknown {
    switch (embed.type) {
      case 'footnote': case 'endnote': { const { content, ...rest } = embed as Note; return { ...rest, content: this.text(content) }; }
      case 'fieldStart': return without(embed as FieldStart, 'code', 'extra');
      case 'drawing': {
        const { drawing, anchor: { x, y, wrapSide = 'both', ...anchor } = {}, margin = { top: 0, right: 0, bottom: 0, left: 0 }, ...rest } = embed as InlineDrawing;
        return { ...without(rest, 'extra'), ...('wrap' in anchor && anchor.wrap !== 'none' && { margin }), anchor: { ...anchor, wrapSide, x: { offset: 0, ...x }, y: { offset: 0, ...y } }, drawing: { ...drawn(drawing), ...('text' in drawing && drawing.text && { text: this.text(drawing.text as RichText, place) }) } };
      }
      case 'bookmarkStart': case 'bookmarkEnd': case 'commentStart': case 'commentEnd': case 'permissionStart': case 'permissionEnd': return without(embed, 'id');
      default: return without(embed, 'extra');
    }
  }

  section({ headers = {}, footers = {}, extra: _, columns, direction = 'horizontal', start = 'nextPage', ...section }: SectionProps): Looks {
    const texts = (which: PageVariants): Looks => Object.fromEntries(Object.entries(which).map(([key, id]) => [key, this.#document.headers[id as string] && this.text(this.#document.headers[id as string]!)]));
    return { ...section, start, direction, ...(columns && columns.count > 1 && { columns }), headers: texts(headers), footers: texts(footers) };
  }

  comment({ content, ...rest }: Comment): Looks { return { ...without(rest, 'parent', 'extra'), content: this.text(content) }; }
}

const plainer = (shading: Shading | undefined): unknown => { const { color, ...rest } = shading ?? {}; return color && 'auto' in color ? rest : shading ?? {}; };

// What stands around text and is written in other ways: content controls, and links, which are formatting or fields.
let linkDepth = 0;
function isAround(embed: Embed | undefined): boolean {
  if (embed?.type === 'fieldStart') { if (linkDepth || /^HYPERLINK\b/i.test((embed as FieldStart).instruction)) return !!++linkDepth && linkDepth === 1; }
  return embed?.type === 'controlStart' || embed?.type === 'controlEnd' || (embed?.type === 'fieldEnd' && linkDepth > 0 && !--linkDepth);
}

// What is seen of a drawing. Nothing is a line that has no color.
function drawn(drawing: Drawing): Looks {
  const { type, frame, geometry, fill, line, image, link, name } = drawing as Partial<Omit<Shape, 'type'> & Omit<Picture, 'type'>> & { readonly type: string }, crop = image?.crop;
  const isSeen = (fill: { readonly type: string } | undefined): boolean => fill !== undefined && fill.type !== 'none';
  return { type, frame, geometry: geometry && 'preset' in geometry ? geometry.preset : typeof geometry, ...(isSeen(fill) && { fill }), ...(isSeen(line?.fill) && { line }), ...(crop && { crop }), ...(link && { link: without(link, 'target') }), name };
}

// Lines that are not there are the same whether that is said or not.
const sides = (borders: TableBorders = {}): Looks => Object.fromEntries(Object.entries(borders).filter(([, line]) => line && line.style !== 'none' && line.style !== 'nil'));

function joined(runs: readonly { readonly text?: string; readonly embed?: unknown; readonly props?: Looks }[]): readonly unknown[] {
  const result: { text?: string; embed?: unknown; props?: Looks }[] = [];
  for (const run of runs) {
    const last = result.at(-1);
    if (last?.text !== undefined && run.text !== undefined && equal(last.props, run.props)) last.text += run.text;
    else if (run.text !== '') result.push({ ...run });
  }
  return result;
}
