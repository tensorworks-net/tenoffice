// The second half of reading. When the whole file has been gone through, its styles and lists are known, and what each
// paragraph and run said of itself can be compared with what they have from these.
import { entryOf } from '../../core/entries.ts';
import type { CharacterProps, ParagraphProps } from '../../core/text/properties.ts';
import { isParagraph, type Block, type Embed, type Inline, type Paragraph, type RichText } from '../../core/text/text.ts';
import type { Drawing } from '../../core/drawing/model.ts';
import { equal } from '../../core/equal.ts';
import { resolveRun, resolveTable, type Place, type ResolvedParagraph } from '../resolve/index.ts';
import type { CellProps, FieldStart, InlineDrawing, Note, Ruby, Table, TableProps, WordDocument } from '../model.ts';
import { characterDifference, complete, completeParagraph, completeRun, paragraphDifference, wholeParagraph } from './absolute.ts';
import { characterOf, type RawCharacter } from './character.ts';
import type { Mutable } from './codec.ts';
import { paragraphOf, type RawParagraph } from './paragraph.ts';
import type { Reader } from './reader.ts';
import { isAuto } from './values.ts';

interface Said { readonly said: CharacterProps; readonly key: string }
interface Known {
  readonly resolved: ResolvedParagraph;
  readonly paragraph: ParagraphProps;      // complete
  readonly settled: Map<string, ParagraphProps>;
  readonly runs: Map<string, { readonly below: CharacterProps; readonly settled: Map<string, CharacterProps> }>; // by character style
}
const NOWHERE: Place = {}, USUAL_LOOK: TableProps['look'] = { bandedRows: true, bandedColumns: true };

export class Settler {
  readonly #document: WordDocument;
  readonly #reader: Reader;
  readonly #plain: CharacterProps;
  readonly #pard: ParagraphProps;
  readonly #flows: ReadonlyMap<string, { readonly id: string; readonly part: number }>;
  readonly #known = new WeakMap<Place, Map<string, Known>>();
  readonly #raw = new WeakMap<RawCharacter, Said>();
  readonly #same = new Map<string, Said>(); // Word says all of it again for each run
  readonly #defaultStyle: string | undefined;
  #fits = 0;

  // `document` has everything but the texts.
  constructor(document: WordDocument, reader: Reader, plain: CharacterProps, pard: ParagraphProps, flows: ReadonlyMap<string, { readonly id: string; readonly part: number }>) {
    [this.#document, this.#reader, this.#plain, this.#pard, this.#flows] = [document, reader, plain, pard, flows];
    this.#defaultStyle = Object.keys(document.styles).find((id) => entryOf(document.styles, id)!.type === 'paragraph' && entryOf(document.styles, id)!.default);
  }

  text(text: RichText, place = NOWHERE): RichText {
    return { blocks: text.blocks.map((block) => this.#block(block, place)) };
  }

  #block(block: Block, place: Place): Block {
    if (isParagraph(block)) return this.#paragraph(block, place);
    return block.type === 'table' ? this.#table(block as unknown as Table, place) as Block : block;
  }

  // ---- paragraphs ----

  #below(place: Place, style: string | undefined, list: ParagraphProps['list']): Known {
    let known = this.#known.get(place);
    if (!known) this.#known.set(place, (known = new Map()));
    const key = `${style ?? ''} ${list ? `${list.id} ${list.level}` : list === null ? 'none' : ''}`;
    let found = known.get(key);
    if (!found) {
      const { resolved, paragraph } = wholeParagraph(this.#document, { ...(style !== undefined && { style }), ...(list !== undefined && { list }) }, place);
      known.set(key, (found = { resolved, paragraph, settled: new Map(), runs: new Map() }));
    }
    return found;
  }

  #paragraph(block: Paragraph, place: Place): Paragraph {
    const { said, below } = this.#said(block.props as RawParagraph, place);
    const content = this.#content(block.content, below, place), mark = block.mark && this.#run(block.mark as RawCharacter, below);
    return {
      type: 'paragraph', props: this.#settleParagraph(said, below), content, ...(mark && Object.keys(mark).length && { mark }), ...(block.open && { open: true }),
    };
  }

  #said(raw: RawParagraph, place: Place): { readonly said: ParagraphProps; readonly below: Known } {
    const { style, list: made, section, ...props } = paragraphOf(raw, this.#reader), { listNumber, listLevel = 0 } = raw;
    const own = style === undefined || style === this.#defaultStyle ? undefined : style;
    const list = made ?? (this.#reader.hasList(listNumber) ? { id: String(listNumber), level: Math.min(8, Math.max(0, listLevel)) } : null);
    // A list that the style has already is not the paragraph's own.
    const styled = this.#below(place, own, undefined), inherits = equal(styled.paragraph.list ?? null, list);
    return { said: { ...(own !== undefined && { style: own }), ...props, list, ...(section !== undefined && { section }) }, below: inherits ? styled : this.#below(place, own, list) };
  }

  #settleParagraph(said: ParagraphProps, below: Known): ParagraphProps {
    const { style, section, formatChange, ...rest } = said, key = JSON.stringify(rest);
    let settled = below.settled.get(key);
    if (!settled) {
      const wanted = completeParagraph(rest, this.#pard), styled = entryOf(this.#document.styles, style ?? '')?.paragraph?.list;
      const different = paragraphDifference(rest.outlineLevel === undefined && below.paragraph.outlineLevel !== undefined && below.paragraph.outlineLevel < 9 ? { ...wanted, outlineLevel: below.paragraph.outlineLevel } : wanted, below.paragraph);
      const known = this.#below(NOWHERE, style, undefined).paragraph.list ?? null, { list: said = null } = rest;
      const list = !(styled && equal(styled, said)) && !equal(known, said) && { list: said };
      const { list: _, ...others } = different;
      settled = { ...(style !== undefined && { style }), ...others, ...list };
      below.settled.set(key, settled);
    }
    if (section === undefined && !formatChange) return settled;
    return {
      ...settled, ...(section !== undefined && { section }),
      ...(formatChange && { formatChange: { ...formatChange, before: this.#before(formatChange.before) } }),
    };
  }
  #before({ style, ...props }: ParagraphProps): ParagraphProps {
    const own = style === this.#defaultStyle ? undefined : style, below = this.#below(NOWHERE, own, undefined);
    return { ...(own !== undefined && { style: own }), ...paragraphDifference(completeParagraph(props, this.#pard), below.paragraph) };
  }

  // ---- runs ----

  #run(raw: RawCharacter, below: Known): CharacterProps {
    let known = this.#raw.get(raw);
    if (!known) {
      const words = JSON.stringify(raw);
      known = this.#same.get(words);
      if (!known) {
        const said = characterOf(raw, this.#reader);
        this.#same.set(words, (known = { said, key: JSON.stringify(said) }));
      }
      this.#raw.set(raw, known);
    }
    const { said, key } = known, style = said.style ?? '';
    let styled = below.runs.get(style);
    if (!styled) {
      const { props } = resolveRun(this.#document, style ? { style } : {}, below.resolved);
      below.runs.set(style, (styled = { below: completeRun(props), settled: new Map() }));
    }
    let settled = styled.settled.get(key);
    if (!settled) styled.settled.set(key, (settled = this.#settleRun(said, styled.below)));
    return settled;
  }

  #settleRun({ style, link, inserted, deleted, movedFrom, movedTo, formatChange, fitText, eastAsianLayout, font, ...rest }: CharacterProps, below: CharacterProps): CharacterProps {
    const { style: _, ...under } = below, { symbol, ...fonts } = font ?? {};
    const different = characterDifference(complete({ ...rest, ...(font && { font: fonts }) }, this.#plain), under);
    return {
      ...(style !== undefined && style !== this.#defaultCharacter && { style }), ...different,
      ...(symbol !== undefined && { font: { ...different.font, symbol } }), ...(eastAsianLayout && { eastAsianLayout }), ...(fitText && { fitText }), ...(link && { link }),
      ...(inserted && { inserted }), ...(deleted && { deleted }), ...(movedFrom && { movedFrom }), ...(movedTo && { movedTo }),
      ...(formatChange && { formatChange: { ...formatChange, before: this.#settleRun(formatChange.before, below) } }),
    };
  }
  get #defaultCharacter(): string | undefined {
    const { styles } = this.#document;
    return Object.keys(styles).find((id) => entryOf(styles, id)!.type === 'character' && entryOf(styles, id)!.default);
  }

  #content(content: readonly Inline[], below: Known, place: Place): readonly Inline[] {
    const result: Inline[] = [];
    let fit: CharacterProps | undefined, fits: string | undefined;
    for (const inline of content) {
      let props = this.#run(inline.props as RawCharacter, below);
      if (inline.text === undefined) {
        const embed = this.#embed(inline.embed!, place);
        if (embed) result.push({ embed, props: isMark(embed) ? {} : props });
        continue;
      }
      if (props.fitText) {
        const { width } = props.fitText, begins: boolean = width >= 0 || fits === undefined;
        if (begins) fits = String(++this.#fits);
        const last: CharacterProps | undefined = result.at(-1)?.props;
        fit = begins ? props : fit ?? props;
        props = { ...props, fitText: { width: Math.abs(begins ? width : fit.fitText!.width), id: fits! } };
        if (last && equal(last, props)) props = last;
      } else fits = undefined;
      const last = result.at(-1);
      if (last?.text !== undefined && equal(last.props, props)) result[result.length - 1] = { text: last.text + inline.text, props };
      else result.push({ text: inline.text, props });
    }
    // Half of a character that was given in two numbers shows as one that is not known, as LibreOffice does it: no other format can say it.
    return result.map(({ text, props, ...rest }) => (text === undefined ? { ...rest, props } : { text: text.isWellFormed() ? text : text.toWellFormed(), props: SIGNS.test(text) ? this.#ofSigns(props) : props })) as readonly Inline[];
  }

  // Signs alone say nothing of the font of letters, and what is typed beside them should be read as letters.
  #ofSigns(props: CharacterProps): CharacterProps {
    const { symbol, ...fonts } = props.font ?? {};
    if (symbol === undefined) return props;
    let signs = this.#signs.get(props);
    if (!signs) this.#signs.set(props, (signs = { ...props, font: { ...Object.fromEntries(Object.entries(fonts).filter(([, name]) => name !== symbol)), symbol } }));
    return signs;
  }
  readonly #signs = new Map<CharacterProps, CharacterProps>();

  // ---- what stands in the text ----

  #embed(embed: Embed, place: Place): Embed | undefined {
    switch (embed.type) {
      case 'footnote': case 'endnote': return { ...embed, content: this.text((embed as Note).content) } as Note;
      case 'drawing': return { ...embed, drawing: this.#drawing((embed as InlineDrawing).drawing) } as InlineDrawing;
      case 'ruby': return { ...embed, base: this.#piece((embed as Ruby).base, place), text: this.#piece((embed as Ruby).text, place) } as Ruby;
      case 'fieldStart': return (embed as FieldStart).code ? { ...embed, code: this.#piece((embed as FieldStart).code!, place) } as FieldStart : embed;
      // Of a comment that is not there.
      case 'commentStart': case 'commentEnd': return entryOf(this.#reader.comments, (embed as { readonly id?: string }).id ?? '') ? embed : undefined;
      default: return embed;
    }
  }
  // Only the text of it counts: it is in a line of the paragraph.
  #piece(text: RichText, place: Place): RichText {
    return { blocks: this.text(text, place).blocks.map((block) => (isParagraph(block) ? { type: 'paragraph', props: {}, content: block.content, ...(block.open && { open: true }) } : block)) };
  }

  #drawing(drawing: Drawing): Drawing {
    if (drawing.type === 'group') return { ...drawing, children: drawing.children.map((child) => this.#drawing(child)) };
    if (drawing.type !== 'shape') return drawing;
    const { text, ...shape } = drawing, textFlow = this.#flows.get(drawing.id);
    return { ...shape, ...(text && !textFlow?.part && { text: this.text(text) }), ...(textFlow && { textFlow }) };
  }

  // ---- tables ----

  #table(table: Table, place: Place): Table {
    const { styles } = this.#document, { style, look, ...rest } = table.props;
    const isDefault = style === undefined || (entryOf(styles, style)?.default ?? !entryOf(styles, style)), own: TableProps = !isDefault ? table.props : { ...rest, ...(look && !equal(look, USUAL_LOOK) && { look }) };
    // First as it would be if it said nothing of itself, then with nothing said of its cells.
    const bare: Table = { ...table, props: { ...(own.style !== undefined && { style: own.style }), ...(own.look && { look: own.look }) }, rows: [] };
    const props = withoutKnown(own, resolveTable(this.#document, bare, place).props, ['borders', 'cellMargins', 'cellSpacing', 'rowBandSize', 'columnBandSize', 'indent', 'align']);
    const plain: Table = { ...table, props, rows: table.rows.map((row) => ({ ...row, cells: row.cells.map((cell) => ({ ...cell, props: placeOnly(cell.props) })) })) };
    const known = resolveTable(this.#document, plain, place);
    const rows = table.rows.map((row, r) => ({ ...row, cells: row.cells.map((cell, c) => ({ ...cell, props: withoutKnownCell(cell.props, known.rows[r]!.cells[c]!.props) })) }));
    const settled: Table = { ...table, props, rows }, places = resolveTable(this.#document, settled, place);
    return { ...settled, rows: rows.map((row, r) => ({ ...row, cells: row.cells.map((cell, c) => ({ ...cell, content: this.text(cell.content, places.rows[r]!.cells[c]!.place) })) })) };
  }
}

// The ends of a comment, a bookmark, a permission: nothing that could be seen.
const SIGNS = /^[\uf000-\uf0ff]+$/;
const isMark = ({ type }: Embed): boolean => /(Start|End)$/.test(type) && !type.startsWith('field');

const placeOnly = ({ span, merge, width }: CellProps): CellProps => ({ ...(span && { span }), ...(merge && { merge }), ...(width !== undefined && { width }) });

// Without what is so already. Of borders and margins each side counts for itself.
function withoutKnown(props: TableProps, known: TableProps, keys: readonly (keyof TableProps)[]): TableProps {
  const result: Mutable<TableProps> = { ...props };
  for (const key of keys) {
    const value = props[key];
    if (value === undefined) continue;
    if (key === 'borders' || key === 'cellMargins') {
      const left = sides(value as object, known[key] as object | undefined);
      if (left) Object.assign(result, key === 'borders' ? { borders: left } : { cellMargins: left });
      else delete result[key];
    } else if (equal(value, known[key] ?? (key === 'indent' ? 0 : undefined))) delete result[key];
  }
  return result;
}

const isNone = (line: unknown): boolean => typeof line === 'object' && line !== null && (line as { readonly style?: string }).style === 'none';
function sides(own: object, known: object = {}): object | undefined {
  const left = Object.entries(own).filter(([side, value]) => {
    const under = entryOf(known as Record<string, unknown>, side);
    return !equal(value, under) && !(isNone(value) && (under === undefined || isNone(under)));
  });
  return left.length ? Object.fromEntries(left) : undefined;
}

function withoutKnownCell(props: CellProps, known: CellProps): CellProps {
  const { borders, margins, shading, verticalAlign, noWrap, ...rest } = props;
  const lines = borders && sides(borders, known.borders), space = margins && sides(margins, known.margins);
  const shaded = shading ?? (known.shading && !isAuto(known.shading.fill) ? { fill: { auto: true as const } } : undefined);
  return {
    ...rest, ...(lines && { borders: lines }), ...(shaded && !equal(shaded, known.shading) && { shading: shaded }), ...(space && { margins: space }),
    ...(verticalAlign && verticalAlign !== (known.verticalAlign ?? 'top') && { verticalAlign }), ...(noWrap && !known.noWrap && { noWrap }),
  };
}
