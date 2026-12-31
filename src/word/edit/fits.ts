// What anyone may put into a document that is shared: what the model says, so that who lays it out or writes it finds what
// they look for. What there is to say of a document as a whole, such as whether a style is there, is for `validate`.
import { chartsOf } from '../../core/edit/shapes/chart.ts';
import { DOCUMENT, MORE } from '../../core/edit/shapes/document.ts';
import { COLOR_MAP, drawingsOf, EFFECTS, FILL, INSETS, LINE, THEMED, type Texts } from '../../core/edit/shapes/drawing.ts';
import { byType, either, ELEMENT, fitsIn, later, listOf, NEVER, objectOf, only, recordOf, TEXT, tupleOf, WORD, XML, type OfType, type Shape } from '../../core/edit/shapes/shape.ts';
import { BORDER, changeOf, charactersOf, COLOR, COUNT, INTEGER, NUMBER, paragraphsOf, REVISION, SHADING, textOf } from '../../core/edit/shapes/text.ts';
import type { TextField } from '../../core/drawing/model.ts';
import type {
  Anchor, AnchorPosition, Bibliography, CellMargins, CellProps, Comment, Controls, ControlStart, ControlSymbol, DrawingSource, FormField, FrameProps, InlineDrawing, List, ListDefinition, ListLevel,
  HeaderRoom, NoteProps, NoteSeparator, NoteSeparators, OlderSpacing, PageBackground, PageVariants, Person, RowProps, SectionProps, Settings, Source, Style, StyleCondition, TableBorders, TableCell, TableProps, TableRow, TableWidth, WordDocument,
  WordEmbed,
} from '../model.ts';

type Of<K extends string> = OfType<WordEmbed, K>;
type At<T, K extends keyof T> = Exclude<T[K], undefined>;

const TEXTS = recordOf(TEXT);

// ---- text ----

const PLACE = objectOf<AnchorPosition>({
  relativeTo: only('margin', 'page', 'column', 'character', 'paragraph', 'line', 'leftMargin', 'rightMargin', 'insideMargin', 'outsideMargin', 'topMargin', 'bottomMargin'),
}, { offset: NUMBER, align: WORD, percent: NUMBER, above: WORD });
const HEIGHT = objectOf<At<FrameProps, 'height'>>({ points: NUMBER, rule: WORD }, {});
const FRAMED = objectOf<FrameProps>({}, { dropCap: WORD, lines: COUNT, width: NUMBER, height: HEIGHT, x: PLACE, y: PLACE, marginX: NUMBER, marginY: NUMBER, wrap: WORD });
const VARIANTS = objectOf<PageVariants>({}, { default: TEXT, first: TEXT, even: TEXT });
const NOTES = objectOf<NoteProps>({}, { position: WORD, format: WORD, start: INTEGER, restart: WORD });
const ROOM = objectOf<HeaderRoom>({ least: NUMBER, gap: NUMBER }, { borders: objectOf<At<HeaderRoom, 'borders'>>({}, { top: BORDER, bottom: BORDER, left: BORDER, right: BORDER }), fill: FILL }), GROUND = objectOf<PageBackground>({ fill: FILL }, {});
const TEXT_COLUMNS = objectOf<At<SectionProps, 'columns'>>({ count: COUNT, gap: NUMBER }, { widths: listOf(objectOf<{ width: number; gap: number }>({ width: NUMBER, gap: NUMBER }, {})) });
const SECTION: Shape<SectionProps> = objectOf<SectionProps>({
  width: NUMBER, height: NUMBER, marginTop: NUMBER, marginBottom: NUMBER, marginLeft: NUMBER, marginRight: NUMBER, headerDistance: NUMBER, footerDistance: NUMBER,
}, {
  start: WORD, gutter: NUMBER, gutterSide: WORD, headers: VARIANTS, footers: VARIANTS, verticalAlign: WORD, footnotes: NOTES, endnotes: NOTES, direction: WORD, paper: NUMBER, extra: XML,
  laterPages: objectOf<At<SectionProps, 'laterPages'>>({}, { marginTop: NUMBER, marginBottom: NUMBER, marginLeft: NUMBER, marginRight: NUMBER, headerDistance: NUMBER, footerDistance: NUMBER, headerRoom: ROOM, footerRoom: ROOM, background: GROUND, extra: XML }),
  headerRoom: ROOM, footerRoom: ROOM, background: GROUND,
  columns: TEXT_COLUMNS,
  pageNumbers: objectOf<At<SectionProps, 'pageNumbers'>>({}, { start: INTEGER, format: WORD, chapterStyle: INTEGER, chapterSeparator: WORD }),
  noteColumns: COUNT, lineNumbers: objectOf<At<SectionProps, 'lineNumbers'>>({ every: COUNT }, { start: INTEGER, distance: NUMBER, restart: WORD }),
  borders: objectOf<At<SectionProps, 'borders'>>({}, { top: BORDER, bottom: BORDER, left: BORDER, right: BORDER, offsetFrom: WORD, display: WORD }),
  grid: objectOf<At<SectionProps, 'grid'>>({}, { type: WORD, linePitch: NUMBER, characterSpace: NUMBER, lines: COUNT, ruby: NUMBER }), formatChange: changeOf(() => SECTION),
});

const CHARACTERS = charactersOf(FILL, LINE, EFFECTS), PARAGRAPHS = paragraphsOf(FRAMED, SECTION), CONTENT = textOf(CHARACTERS, PARAGRAPHS, later(() => EMBEDS));
const IN_TEXT: Texts = { characters: CHARACTERS, paragraphs: PARAGRAPHS, text: CONTENT };
const DRAWINGS = drawingsOf(IN_TEXT, chartsOf(IN_TEXT));

// ---- tables ----

const WIDTH: Shape<TableWidth> = either(NUMBER, objectOf<{ percent: number }>({ percent: NUMBER }, {}), only('auto'));
const BORDERS = objectOf<TableBorders>({}, { top: BORDER, bottom: BORDER, start: BORDER, end: BORDER, insideHorizontal: BORDER, insideVertical: BORDER, diagonalDown: BORDER, diagonalUp: BORDER });
const MARGINS = objectOf<CellMargins>({}, { top: NUMBER, bottom: NUMBER, start: NUMBER, end: NUMBER });
const TABLE = {
  style: TEXT, width: WIDTH, align: WORD, indent: NUMBER, spaceBefore: NUMBER, spaceAfter: NUMBER, layout: WORD, borders: BORDERS, shading: SHADING, cellMargins: MARGINS, cellSpacing: NUMBER, look: objectOf<At<TableProps, 'look'>>({}, {}),
  rowBandSize: COUNT, columnBandSize: COUNT, floating: objectOf<At<TableProps, 'floating'>>({}, { x: PLACE, y: PLACE, margin: MARGINS }), title: TEXT, description: TEXT, formatChange: changeOf(() => TABLE_PROPS), extra: XML,
};
const TABLE_PROPS: Shape<TableProps> = objectOf<TableProps>({}, TABLE);

const SYMBOL = objectOf<ControlSymbol>({ text: TEXT }, { font: TEXT });
const CONTROL = objectOf<Of<'controlStart'>>({ kind: WORD }, {
  columns: TEXT_COLUMNS,
  id: TEXT, element: objectOf<At<ControlStart, 'element'>>({ name: TEXT }, { uri: TEXT }), alias: TEXT, tag: TEXT, lock: WORD, items: listOf(objectOf<{ text: string; value: string }>({ text: TEXT, value: TEXT }, {})),
  symbols: objectOf<At<ControlStart, 'symbols'>>({ checked: SYMBOL, unchecked: SYMBOL }, {}), appearance: WORD, color: COLOR, character: CHARACTERS,
  binding: objectOf<At<ControlStart, 'binding'>>({ path: TEXT }, { store: TEXT, prefixes: TEXT, version: only(15), shown: TEXT }),
  date: objectOf<At<ControlStart, 'date'>>({}, { value: TEXT, format: TEXT, language: TEXT, calendar: TEXT, stored: TEXT }), extra: XML,
});
const CONTROLS = objectOf<Controls>({}, { start: listOf(CONTROL), end: COUNT }), CHANGED = { inserted: REVISION, deleted: REVISION, conditional: TEXT, controls: CONTROLS, extra: XML };
const ROW: Shape<RowProps> = objectOf<RowProps>({}, {
  ...CHANGED, height: HEIGHT, align: WORD, cellSpacing: NUMBER, columnsBefore: COUNT, columnsAfter: COUNT, widthBefore: WIDTH, widthAfter: WIDTH, exceptions: TABLE_PROPS, formatChange: changeOf(() => ROW),
});
const CELL: Shape<CellProps> = objectOf<CellProps>({}, {
  ...CHANGED, width: WIDTH, span: COUNT, merge: WORD, borders: BORDERS, shading: SHADING, margins: MARGINS, verticalAlign: WORD, direction: WORD, formatChange: changeOf(() => CELL),
});

// ---- what stands in the text ----

const SOURCE = objectOf<DrawingSource>({ xml: XML, of: TEXT }, {}), RELATIVE = objectOf<At<Anchor, 'width'>>({ relativeTo: WORD, percent: NUMBER }, {});
const FORM = objectOf<FormField>({ type: only('text', 'checkbox', 'dropdown') }, {
  name: TEXT, default: either(TEXT, NUMBER, only(true, false)), entries: listOf(TEXT), selected: NUMBER, input: WORD, maxLength: NUMBER, format: TEXT, size: NUMBER, extra: XML,
});
const NAMED = objectOf<{ id: string }>({ id: TEXT }, {}), NOTHING = objectOf<object>({}, {});
const COLUMNS = listOf(NUMBER); // of a table, and the two that a bookmark goes from and to: at the same place, so what is put there has to suit both
const NOTE = objectOf<Of<'footnote'>>({ content: CONTENT }, { mark: TEXT }), MOVED = objectOf<Of<'moveToStart'>>({ id: TEXT }, { name: TEXT, revision: REVISION });
const EMBEDS: Shape = byType<Exclude<WordEmbed, { type: 'math' }> | TextField | { type: 'math'; omml: string; display?: unknown }>({
  table: objectOf<Of<'table'>>({ props: TABLE_PROPS, columns: COLUMNS, rows: listOf(objectOf<TableRow>({ props: ROW, cells: listOf(objectOf<TableCell>({ props: CELL, content: CONTENT }, {})) }, {})) }, { previousColumns: COLUMNS }),
  drawing: objectOf<Of<'drawing'>>({ drawing: DRAWINGS }, {
    anchor: objectOf<Anchor>({ x: PLACE, y: PLACE, wrap: only('none', 'square', 'tight', 'through', 'topAndBottom') }, { wrapSide: WORD, wrapPolygon: listOf(tupleOf(NUMBER, NUMBER)), z: NUMBER, width: RELATIVE, height: RELATIVE }), margin: INSETS, overhang: INSETS,
    rule: objectOf<At<InlineDrawing, 'rule'>>({ align: WORD }, { percent: NUMBER }), vml: SOURCE, canvas: SOURCE, alternative: SOURCE,
  }),
  fieldStart: objectOf<Of<'fieldStart'>>({ instruction: TEXT }, { code: CONTENT, form: FORM, data: TEXT, extra: XML }), fieldEnd: NOTHING,
  footnote: NOTE, endnote: NOTE, noteMark: NOTHING, bookmarkStart: objectOf<Of<'bookmarkStart'>>({ id: TEXT, name: TEXT }, { columns: COLUMNS }), bookmarkEnd: NAMED, commentStart: NAMED, commentEnd: NAMED,
  controlStart: CONTROL, controlEnd: NOTHING, math: objectOf<{ omml: string; display?: unknown; margin?: { left: number; right: number } }>({ omml: ELEMENT }, { display: either(WORD, only(true, false)), margin: objectOf<{ left: number; right: number }>({ left: NUMBER, right: NUMBER }, {}) }),
  ruby: objectOf<Of<'ruby'>>({ base: CONTENT, text: CONTENT }, { position: only('below', 'beside'), align: WORD, raise: NUMBER, size: NUMBER, baseSize: NUMBER, language: TEXT }),
  positionedTab: objectOf<Of<'positionedTab'>>({ align: WORD, relativeTo: WORD }, { leader: WORD }), clearingBreak: objectOf<{ side: string }>({ side: WORD }, {}), separator: NOTHING,
  moveFromStart: MOVED, moveFromEnd: MOVED, moveToStart: MOVED, moveToEnd: MOVED, permissionStart: objectOf<Of<'permissionStart'>>({ id: TEXT }, { editor: TEXT, group: TEXT, columns: COLUMNS }), permissionEnd: NAMED,
  raw: objectOf<{ xml: string }>({ xml: XML }, {}), field: objectOf<Omit<TextField, 'type' | 'block'>>({ field: TEXT, text: TEXT }, { id: TEXT }),
});

// ---- the document ----

const LOOKS = { character: CHARACTERS, paragraph: PARAGRAPHS, table: TABLE_PROPS, row: ROW, cell: CELL };
const LEVEL = objectOf<ListLevel>({ format: WORD, text: TEXT }, {
  start: INTEGER, customFormat: TEXT, align: WORD, follow: WORD, distance: NUMBER, room: objectOf<At<ListLevel, 'room'>>({ width: NUMBER, distance: NUMBER }, {}), restart: INTEGER, style: TEXT, picture: TEXT, pictureSize: objectOf<At<ListLevel, 'pictureSize'>>({ width: NUMBER, height: NUMBER }, {}),
  paragraph: PARAGRAPHS, character: CHARACTERS, extra: XML,
});
const NOTE_LINES = objectOf<NoteSeparator>({}, { first: CONTENT, continued: CONTENT, notice: CONTENT });
const STYLE = objectOf<Style>({ type: only('paragraph', 'character', 'table', 'list'), name: TEXT }, {
  basedOn: TEXT, next: TEXT, linked: TEXT, priority: NUMBER, aliases: TEXT, ...LOOKS, conditions: recordOf(objectOf<StyleCondition>({}, LOOKS)), extra: XML,
});
const PERSON = objectOf<Person>({}, { last: TEXT, first: TEXT, middle: TEXT });
const SETTINGS = objectOf<Settings>({ defaultTabSize: NUMBER, compatibility: recordOf(either(TEXT, only(true, false))) }, {
  zoom: NUMBER, hyphenation: objectOf<At<Settings, 'hyphenation'>>({}, { zone: NUMBER, consecutive: NUMBER, before: NUMBER, after: NUMBER, word: NUMBER }), footnotes: NOTES, endnotes: NOTES,
  protection: objectOf<At<Settings, 'protection'>>({ type: WORD }, { extra: XML }), colorMap: COLOR_MAP, themeLanguages: objectOf<At<Settings, 'themeLanguages'>>({}, { latin: TEXT, eastAsian: TEXT, complex: TEXT }),
  plainEastAsianLines: either(only(true), only('inGrid')),
  decimalSymbol: TEXT, listSeparator: TEXT, lineBreakRules: objectOf<At<Settings, 'lineBreakRules'>>({}, { language: TEXT, notAtStart: TEXT, notAtEnd: TEXT }), characterSpacing: WORD, math: ELEMENT, variables: TEXTS,
  latentStyles: XML, textRules: WORD, olderSpacing: objectOf<OlderSpacing>({}, { belowCellText: WORD }), extra: XML,
});

export const fits = fitsIn(objectOf<Omit<WordDocument, 'kind'>>({
  body: CONTENT, section: SECTION, headers: recordOf(CONTENT), styles: recordOf(STYLE),
  defaults: objectOf<WordDocument['defaults']>({ character: CHARACTERS, paragraph: PARAGRAPHS }, {}),
  listDefinitions: recordOf(objectOf<ListDefinition>({ levels: listOf(LEVEL) }, { type: WORD, name: TEXT, styleLink: TEXT, numberingStyle: TEXT, code: TEXT, extra: XML })),
  lists: recordOf(objectOf<List>({ definition: TEXT }, { overrides: recordOf(objectOf<At<List, 'overrides'>[number]>({}, { start: INTEGER, level: LEVEL })) })),
  comments: recordOf(objectOf<Comment>({ author: TEXT, content: CONTENT }, { initials: TEXT, date: TEXT, utc: TEXT, durableId: TEXT, parent: TEXT, extra: XML })),
  settings: SETTINGS, theme: THEMED,
  ...DOCUMENT,
}, {
  background: COLOR, backgroundFill: FILL, noteSeparators: objectOf<NoteSeparators>({}, { footnote: NOTE_LINES, endnote: NOTE_LINES }),
  bibliography: objectOf<Bibliography>({
    style: either(only('APA', 'MLA', 'Chicago', 'IEEE'), objectOf<{ name: string; file: string; version?: string }>({ name: TEXT, file: TEXT }, { version: TEXT })),
    sources: listOf(objectOf<Pick<Source, 'tag' | 'type' | 'people' | 'extra'>>({ tag: TEXT, type: WORD }, { people: recordOf(either(listOf(PERSON), TEXT)), extra: XML }, TEXT) as Shape<Source>),
  }, {}),
  ...MORE,
}));
