// Letters and paragraphs that say something of their own, as rows of their shape. In a drawing that is edited, a run says
// that it is bold beside the number of its row; in a file only a row can say that. So before one is written, each look
// that there is in a text gets a row: its own, if no other text has that, or else a new one.
import { entryOf, setEntry } from '../../core/entries.ts';
import type { CharacterProps, ParagraphProps, TabStop } from '../../core/text/properties.ts';
import { isParagraph, type Block, type Inline } from '../../core/text/text.ts';
import { placeOf } from '../formula/parse.ts';
import { cellValue } from '../formula/value.ts';
import { THEMED, type Cell, type Contents, type Row, type Section, type VisioDocument, type VisioShape } from '../model.ts';
import { pageSheets, type SheetView } from '../resolve/sheets.ts';
import { characterCells, characterProps, paragraphCells } from '../resolve/text.ts';
import { says, saysMore, tabsMark, tabsRow } from './text.ts';

type Cells = Readonly<Record<string, Cell>>;

// Which row each look goes to. A look is a row and what is said beside it.
class Rows<P extends object> {
  readonly rows: Record<string, Row> = {};
  readonly #view: SheetView;
  readonly #section: string;
  readonly #cells: (own: P, row: string) => Cells;
  readonly #used = new Map<string, Set<string>>();
  readonly #given = new Map<string, string>();
  #last: number;

  constructor(view: SheetView, section: string, cells: (own: P, row: string) => Cells) {
    this.#view = view;
    this.#section = section;
    this.#cells = cells;
    this.#last = Math.max(0, ...view.rows(section).map(Number).filter(Number.isFinite));
  }

  #key(own: P): string { return JSON.stringify(Object.entries(own).sort(([a], [b]) => (a < b ? -1 : 1))); }
  uses(row: string, own: P): void { const all = this.#used.get(row); if (all) all.add(this.#key(own)); else this.#used.set(row, new Set([this.#key(own)])); this.#last = Math.max(this.#last, Number(row) || 0); }

  rowFor(row: string, own: P): string {
    if (!Object.keys(own).length) return row;
    const look = this.#key(own), key = `${row} ${look}`, known = this.#given.get(key);
    if (known !== undefined) return known;
    const next = this.#used.get(row)?.size === 1 ? row : String(++this.#last), there = new Set(this.#view.levels.flatMap(({ sections: { [this.#section]: section } }) => Object.keys(entryOf(section?.rows, row)?.cells ?? {})));
    const before = Object.fromEntries([...there].flatMap((name) => {
      const place = placeOf(name, this.#section, row), found = this.#view.find(place), value = this.#view.value(place);
      if (!found) return [];
      return [[name, found.formula === undefined ? found.cell : { ...found.cell, ...(value !== undefined && found.cell.value !== THEMED && { value: cellValue(value, found.cell.unit) }), formula: found.formula }]];
    }));
    setEntry(this.rows, next, { cells: { ...before, ...this.#cells(own, row) } });
    this.#given.set(key, next);
    return next;
  }
}

const tabCells = (tabs: readonly TabStop[]): Cells => Object.fromEntries(tabs.flatMap(({ at, align }, i): [string, Cell][] => [
  [`Position${i}`, { value: Number((at / 72).toPrecision(15)) }], [`Alignment${i}`, { value: Math.max(0, ['start', 'center', 'end', 'decimal'].indexOf(align ?? 'start')) }], [`Leader${i}`, { value: 0 }],
]));

const lettersOf = ({ style: _, ...own }: CharacterProps): Omit<CharacterProps, 'style'> => own;
const linesOf = ({ style: _, extra: __, tabs: ___, ...own }: ParagraphProps): Omit<ParagraphProps, 'style' | 'extra' | 'tabs'> => own;
function shapeWithRows(shape: VisioShape, viewOf: (id: string) => SheetView | undefined): VisioShape {
  const shapes = shape.shapes?.map((one) => shapeWithRows(one, viewOf)), inner = shapes?.some((one, i) => one !== shape.shapes![i]) ? { ...shape, shapes } : shape, { text } = shape, view = text && saysMore(text) ? viewOf(shape.id) : undefined;
  if (!text || !view) return inner;
  const characters = new Rows<CharacterProps>(view, 'Character', (own, row) => characterCells(own, characterProps(view, row))), paragraphs = new Rows<ParagraphProps>(view, 'Paragraph', (own) => paragraphCells(own)), tabs = new Rows<{ readonly tabs?: readonly TabStop[] }>(view, 'Tabs', ({ tabs: all = [] }) => tabCells(all));
  for (const block of text.blocks) {
    if (!isParagraph(block)) continue;
    paragraphs.uses(block.props.style ?? '0', linesOf(block.props));
    tabs.uses(tabsRow(block.props), block.props.tabs ? { tabs: block.props.tabs } : {});
    for (const { props } of block.content) characters.uses(props.style ?? '0', lettersOf(props));
    if (block.mark) characters.uses(block.mark.style ?? '0', lettersOf(block.mark));
  }
  const letters = (props: CharacterProps): CharacterProps => { const row = characters.rowFor(props.style ?? '0', lettersOf(props)); return row === '0' ? {} : { style: row }; };
  const blocks = text.blocks.map((block): Block => {
    if (!isParagraph(block)) return block;
    const row = paragraphs.rowFor(block.props.style ?? '0', linesOf(block.props)), stops = tabs.rowFor(tabsRow(block.props), block.props.tabs ? { tabs: block.props.tabs } : {});
    const content = block.content.map((inline): Inline => ({ ...inline, props: letters(inline.props) }));
    return { ...block, props: { ...(row !== '0' && { style: row }), ...(stops !== '0' && { extra: tabsMark(stops) }) }, content, ...(block.mark && { mark: letters(block.mark) }) };
  });
  const sections: Record<string, Section> = { ...shape.sections };
  for (const [name, { rows }] of [['Character', characters], ['Paragraph', paragraphs], ['Tabs', tabs]] as const) if (Object.keys(rows).length) sections[name] = { ...sections[name], rows: { ...sections[name]?.rows, ...rows } };
  return { ...inner, sections, text: { blocks } };
}

export function withRows(drawing: VisioDocument): VisioDocument {
  const all = <C extends Contents>(list: readonly C[]): readonly C[] => list.map((contents) => { if (!says(contents.shapes)) return contents; const sheets = pageSheets(drawing, contents); return { ...contents, shapes: contents.shapes.map((shape) => shapeWithRows(shape, (id) => sheets.get(id))) }; });
  return { ...drawing, pages: all(drawing.pages), masters: all(drawing.masters) };
}
