// What anyone may put into a document that is shared: what the model says, so that who lays it out or writes it finds what
// they look for. What there is to say of a document as a whole, such as whether a style is there, is for `validate`.
import type { DocumentProperties, FontInfo, KeptPart, Media } from '../../core/document/document.ts';
import { chartsOf } from '../../core/edit/shapes/chart.ts';
import { COLOR_MAP, drawingsOf, EFFECTS, FILL, INSETS, LINE, THEMED, type Texts } from '../../core/edit/shapes/drawing.ts';
import { between, both, byType, BYTES, either, fitsIn, later, listOf, NEVER, objectOf, only, recordOf, TEXT, XML, type OfType, type Shape } from '../../core/edit/shapes/shape.ts';
import { BORDER, changeOf, charactersOf, COLOR, COUNT, NUMBER, paragraphsOf, REVISION, SHADING, textOf } from '../../core/edit/shapes/text.ts';
import type { TextField } from '../../core/drawing/model.ts';
import type {
  Anchor, AnchorPosition, Bibliography, CellMargins, CellProps, Comment, Controls, ControlStart, ControlSymbol, DrawingSource, FormField, FrameProps, InlineDrawing, List, ListDefinition, ListLevel,
  NoteProps, NoteSeparator, NoteSeparators, OlderSpacing, PageVariants, Person, RowProps, SectionProps, Settings, Source, Style, StyleCondition, TableBorders, TableCell, TableProps, TableRow, TableWidth, WordDocument,
  WordEmbed,
} from '../model.ts';

type Of<K extends string> = OfType<WordEmbed, K>;
type At<T, K extends keyof T> = Exclude<T[K], undefined>;

const TEXTS = recordOf(TEXT);

// ---- text ----

const PLACE = objectOf<AnchorPosition>({ relativeTo: TEXT }, { offset: NUMBER, align: TEXT, percent: NUMBER });
const HEIGHT = objectOf<At<FrameProps, 'height'>>({ points: NUMBER, rule: TEXT }, {});
const FRAMED = objectOf<FrameProps>({}, { dropCap: TEXT, lines: COUNT, width: NUMBER, height: HEIGHT, x: PLACE, y: PLACE, marginX: NUMBER, marginY: NUMBER, wrap: TEXT });
const VARIANTS = objectOf<PageVariants>({}, { default: TEXT, first: TEXT, even: TEXT });
const NOTES = objectOf<NoteProps>({}, { position: TEXT, format: TEXT, start: NUMBER, restart: TEXT });
const SECTION: Shape<SectionProps> = objectOf<SectionProps>({
  width: NUMBER, height: NUMBER, marginTop: NUMBER, marginBottom: NUMBER, marginLeft: NUMBER, marginRight: NUMBER, headerDistance: NUMBER, footerDistance: NUMBER,
}, {
  start: TEXT, gutter: NUMBER, gutterSide: TEXT, headers: VARIANTS, footers: VARIANTS, verticalAlign: TEXT, footnotes: NOTES, endnotes: NOTES, direction: TEXT, paper: NUMBER, extra: XML,
  columns: objectOf<At<SectionProps, 'columns'>>({ count: COUNT, gap: NUMBER }, { widths: listOf(objectOf<{ width: number; gap: number }>({ width: NUMBER, gap: NUMBER }, {})) }),
  pageNumbers: objectOf<At<SectionProps, 'pageNumbers'>>({}, { start: NUMBER, format: TEXT, chapterStyle: NUMBER, chapterSeparator: TEXT }),
  lineNumbers: objectOf<At<SectionProps, 'lineNumbers'>>({ every: COUNT }, { start: NUMBER, distance: NUMBER, restart: TEXT }),
  borders: objectOf<At<SectionProps, 'borders'>>({}, { top: BORDER, bottom: BORDER, left: BORDER, right: BORDER, offsetFrom: TEXT, display: TEXT }),
  grid: objectOf<At<SectionProps, 'grid'>>({}, { type: TEXT, linePitch: NUMBER, characterSpace: NUMBER }), formatChange: changeOf(() => SECTION),
});

const CHARACTERS = charactersOf(FILL, LINE, EFFECTS), PARAGRAPHS = paragraphsOf(FRAMED, SECTION), CONTENT = textOf(CHARACTERS, PARAGRAPHS, later(() => EMBEDS));
const IN_TEXT: Texts = { characters: CHARACTERS, paragraphs: PARAGRAPHS, text: CONTENT };
const DRAWINGS = drawingsOf(IN_TEXT, chartsOf(IN_TEXT));

// ---- tables ----

const WIDTH: Shape<TableWidth> = either(NUMBER, objectOf<{ percent: number }>({ percent: NUMBER }, {}), only('auto'));
const BORDERS = objectOf<TableBorders>({}, { top: BORDER, bottom: BORDER, start: BORDER, end: BORDER, insideHorizontal: BORDER, insideVertical: BORDER, diagonalDown: BORDER, diagonalUp: BORDER });
const MARGINS = objectOf<CellMargins>({}, { top: NUMBER, bottom: NUMBER, start: NUMBER, end: NUMBER });
const TABLE = {
  style: TEXT, width: WIDTH, align: TEXT, indent: NUMBER, layout: TEXT, borders: BORDERS, shading: SHADING, cellMargins: MARGINS, cellSpacing: NUMBER, look: objectOf<At<TableProps, 'look'>>({}, {}),
  rowBandSize: COUNT, columnBandSize: COUNT, floating: objectOf<At<TableProps, 'floating'>>({}, { x: PLACE, y: PLACE, margin: MARGINS }), title: TEXT, description: TEXT, formatChange: changeOf(() => TABLE_PROPS), extra: XML,
};
const TABLE_PROPS: Shape<TableProps> = objectOf<TableProps>({}, TABLE);

const SYMBOL = objectOf<ControlSymbol>({ text: TEXT }, { font: TEXT });
const CONTROL = objectOf<Of<'controlStart'>>({ kind: TEXT }, {
  id: TEXT, element: objectOf<At<ControlStart, 'element'>>({ name: TEXT }, { uri: TEXT }), alias: TEXT, tag: TEXT, lock: TEXT, items: listOf(objectOf<{ text: string; value: string }>({ text: TEXT, value: TEXT }, {})),
  symbols: objectOf<At<ControlStart, 'symbols'>>({ checked: SYMBOL, unchecked: SYMBOL }, {}), appearance: TEXT, color: COLOR, character: CHARACTERS,
  binding: objectOf<At<ControlStart, 'binding'>>({ path: TEXT }, { store: TEXT, prefixes: TEXT, version: only(15), shown: TEXT }),
  date: objectOf<At<ControlStart, 'date'>>({}, { value: TEXT, format: TEXT, language: TEXT, calendar: TEXT, stored: TEXT }), extra: XML,
});
const CONTROLS = objectOf<Controls>({}, { start: listOf(CONTROL), end: COUNT }), CHANGED = { inserted: REVISION, deleted: REVISION, conditional: TEXT, controls: CONTROLS, extra: XML };
const ROW: Shape<RowProps> = objectOf<RowProps>({}, {
  ...CHANGED, height: HEIGHT, align: TEXT, cellSpacing: NUMBER, columnsBefore: COUNT, columnsAfter: COUNT, widthBefore: WIDTH, widthAfter: WIDTH, exceptions: TABLE_PROPS, formatChange: changeOf(() => ROW),
});
const CELL: Shape<CellProps> = objectOf<CellProps>({}, {
  ...CHANGED, width: WIDTH, span: COUNT, merge: TEXT, borders: BORDERS, shading: SHADING, margins: MARGINS, verticalAlign: TEXT, direction: TEXT, formatChange: changeOf(() => CELL),
});

// ---- what stands in the text ----

const SOURCE = objectOf<DrawingSource>({ xml: XML, of: TEXT }, {}), RELATIVE = objectOf<At<Anchor, 'width'>>({ relativeTo: TEXT, percent: NUMBER }, {});
const FORM = objectOf<FormField>({ type: TEXT }, {
  name: TEXT, default: either(TEXT, NUMBER, only(true, false)), entries: listOf(TEXT), selected: NUMBER, input: TEXT, maxLength: NUMBER, format: TEXT, size: NUMBER, extra: XML,
});
const NAMED = objectOf<{ id: string }>({ id: TEXT }, {}), NOTHING = objectOf<object>({}, {}), PAIR = listOf(NUMBER);
const NOTE = objectOf<Of<'footnote'>>({ content: CONTENT }, { mark: TEXT }), MOVED = objectOf<Of<'moveToStart'>>({ id: TEXT }, { name: TEXT, revision: REVISION });
const EMBEDS: Shape = byType<Exclude<WordEmbed, { type: 'math' }> | TextField | { type: 'math'; omml: string; display?: unknown }>({
  table: objectOf<Of<'table'>>({ props: TABLE_PROPS, columns: listOf(NUMBER), rows: listOf(objectOf<TableRow>({ props: ROW, cells: listOf(objectOf<TableCell>({ props: CELL, content: CONTENT }, {})) }, {})) }, {}),
  drawing: objectOf<Of<'drawing'>>({ drawing: DRAWINGS }, {
    anchor: objectOf<Anchor>({ x: PLACE, y: PLACE, wrap: TEXT }, { wrapSide: TEXT, wrapPolygon: listOf(PAIR), z: NUMBER, width: RELATIVE, height: RELATIVE }), margin: INSETS, overhang: INSETS,
    rule: objectOf<At<InlineDrawing, 'rule'>>({ align: TEXT }, { percent: NUMBER }), vml: SOURCE, canvas: SOURCE, alternative: SOURCE,
  }),
  fieldStart: objectOf<Of<'fieldStart'>>({ instruction: TEXT }, { code: CONTENT, form: FORM, data: TEXT, extra: XML }), fieldEnd: NOTHING,
  footnote: NOTE, endnote: NOTE, noteMark: NOTHING, bookmarkStart: objectOf<Of<'bookmarkStart'>>({ id: TEXT, name: TEXT }, { columns: PAIR }), bookmarkEnd: NAMED, commentStart: NAMED, commentEnd: NAMED,
  controlStart: CONTROL, controlEnd: NOTHING, math: objectOf<{ omml: string; display?: unknown }>({ omml: XML }, { display: either(TEXT, only(true, false)) }),
  ruby: objectOf<Of<'ruby'>>({ base: CONTENT, text: CONTENT }, { align: TEXT, raise: NUMBER, size: NUMBER, baseSize: NUMBER, language: TEXT }),
  positionedTab: objectOf<Of<'positionedTab'>>({ align: TEXT, relativeTo: TEXT }, { leader: TEXT }), clearingBreak: objectOf<{ side: string }>({ side: TEXT }, {}), separator: NOTHING,
  moveFromStart: MOVED, moveFromEnd: MOVED, moveToStart: MOVED, moveToEnd: MOVED, permissionStart: objectOf<Of<'permissionStart'>>({ id: TEXT }, { editor: TEXT, group: TEXT, columns: PAIR }), permissionEnd: NAMED,
  raw: objectOf<{ xml: string }>({ xml: XML }, {}), field: objectOf<Omit<TextField, 'type' | 'block'>>({ field: TEXT, text: TEXT }, { id: TEXT }),
});

// ---- the document ----

const LOOKS = { character: CHARACTERS, paragraph: PARAGRAPHS, table: TABLE_PROPS, row: ROW, cell: CELL };
const LEVEL = objectOf<ListLevel>({ format: TEXT, text: TEXT }, {
  start: NUMBER, customFormat: TEXT, align: TEXT, follow: TEXT, distance: NUMBER, restart: NUMBER, style: TEXT, picture: TEXT, pictureSize: objectOf<At<ListLevel, 'pictureSize'>>({ width: NUMBER, height: NUMBER }, {}),
  paragraph: PARAGRAPHS, character: CHARACTERS, extra: XML,
});
const NOTE_LINES = objectOf<NoteSeparator>({}, { first: CONTENT, continued: CONTENT, notice: CONTENT });
const STYLE = objectOf<Style>({ type: TEXT, name: TEXT }, {
  basedOn: TEXT, next: TEXT, linked: TEXT, priority: NUMBER, aliases: TEXT, ...LOOKS, conditions: recordOf(objectOf<StyleCondition>({}, LOOKS)), extra: XML,
});
const PERSON = objectOf<Person>({}, { last: TEXT, first: TEXT, middle: TEXT }), RELATIONSHIPS = listOf(objectOf<{ id: string; type: string; target: string }>({ id: TEXT, type: TEXT, target: TEXT }, {}));
const SETTINGS = objectOf<Settings>({ defaultTabSize: NUMBER, compatibility: recordOf(either(TEXT, only(true, false))) }, {
  zoom: NUMBER, hyphenation: objectOf<At<Settings, 'hyphenation'>>({}, { zone: NUMBER, consecutive: NUMBER }), footnotes: NOTES, endnotes: NOTES,
  protection: objectOf<At<Settings, 'protection'>>({ type: TEXT }, { extra: XML }), colorMap: COLOR_MAP, themeLanguages: objectOf<At<Settings, 'themeLanguages'>>({}, { latin: TEXT, eastAsian: TEXT, complex: TEXT }),
  decimalSymbol: TEXT, listSeparator: TEXT, lineBreakRules: objectOf<At<Settings, 'lineBreakRules'>>({}, { language: TEXT, notAtStart: TEXT, notAtEnd: TEXT }), characterSpacing: TEXT, math: TEXT, variables: TEXTS,
  latentStyles: XML, textRules: TEXT, olderSpacing: objectOf<OlderSpacing>({}, { belowCellText: TEXT }), extra: XML,
});

export const fits = fitsIn(objectOf<Omit<WordDocument, 'kind'>>({
  body: CONTENT, section: SECTION, headers: recordOf(CONTENT), styles: recordOf(STYLE),
  defaults: objectOf<WordDocument['defaults']>({ character: CHARACTERS, paragraph: PARAGRAPHS }, {}),
  listDefinitions: recordOf(objectOf<ListDefinition>({ levels: listOf(LEVEL) }, { type: TEXT, name: TEXT, styleLink: TEXT, numberingStyle: TEXT, code: TEXT, extra: XML })),
  lists: recordOf(objectOf<List>({ definition: TEXT }, { overrides: recordOf(objectOf<At<List, 'overrides'>[number]>({}, { start: NUMBER, level: LEVEL })) })),
  comments: recordOf(objectOf<Comment>({ author: TEXT, content: CONTENT }, { initials: TEXT, date: TEXT, utc: TEXT, durableId: TEXT, parent: TEXT, extra: XML })),
  settings: SETTINGS, theme: THEMED,
  media: recordOf(objectOf<Media>({ type: TEXT, data: BYTES }, { name: TEXT, relationships: RELATIONSHIPS })),
  properties: objectOf<DocumentProperties>({}, {
    title: TEXT, subject: TEXT, author: TEXT, lastAuthor: TEXT, keywords: TEXT, description: TEXT, category: TEXT, status: TEXT, language: TEXT, revision: NUMBER, created: TEXT, modified: TEXT, printed: TEXT,
    application: TEXT, company: TEXT, manager: TEXT, template: TEXT, custom: recordOf(either(TEXT, between(-Infinity, Infinity), only(true, false))), extra: XML,
  }),
}, {
  background: COLOR, backgroundFill: FILL, noteSeparators: objectOf<NoteSeparators>({}, { footnote: NOTE_LINES, endnote: NOTE_LINES }),
  bibliography: objectOf<Bibliography>({
    style: either(TEXT, objectOf<{ name: string; file: string; version?: string }>({ name: TEXT, file: TEXT }, { version: TEXT })),
    sources: listOf(both(objectOf<{ tag: string; type: string }>({ tag: TEXT, type: TEXT }, {}), recordOf(either(TEXT, recordOf(either(listOf(PERSON), TEXT))))) as Shape<Source>),
  }, {}),
  fonts: recordOf(objectOf<FontInfo>({}, { alternative: TEXT, panose: TEXT, charset: TEXT, family: TEXT, pitch: TEXT, embedded: TEXTS, extra: XML })),
  kept: objectOf<At<WordDocument, 'kept'>>({ format: TEXT, parts: recordOf(objectOf<KeptPart>({ type: TEXT, data: BYTES }, {
    relationships: RELATIONSHIPS, from: objectOf<At<KeptPart, 'from'>>({ source: TEXT, id: TEXT, type: TEXT }, { uri: TEXT }),
  })) }, {}),
}));
