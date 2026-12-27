// The shapes of a slide, a master or a page of notes, with their text, their links and what they show.
import type { ArtHost, ArtProps, ArtShape } from '../../core/ole/art/index.ts';
import { SHADE_CENTER, SHADE_SHAPE, SHADE_TITLE } from '../../core/ole/art/fill.ts';
import type { Warning } from '../../core/document/document.ts';
import { ArtPictures, openMetro, readBackground as readBackgroundShape, readDrawings, readLook, readShapes, type ArtDrawing } from '../../core/ole/art/index.ts';
import { fitChart, readChartObject } from '../../core/ole/chart/object.ts';
import { findRecord, records, type OleRecord } from '../../core/ole/records.ts';
import type { Chart } from '../../core/chart/model.ts';
import type { Drawing, Frame, Group, ListStyle, ObjectFrame, Picture, Placeholder, Shape, TextLevel } from '../../core/drawing/model.ts';
import { shownBy } from '../../core/drawing/object-charts.ts';
import type { CharacterProps, Hyperlink, ParagraphProps } from '../../core/text/properties.ts';
import { isEmpty, isParagraph, paragraph, plainText, richText, type Inline, type RichText } from '../../core/text/text.ts';
import type { Background } from '../model.ts';
import { readBackground } from '../pptx/read.ts';
import { readClient, readAnchor, type Client } from './client.ts';
import { markText, type Footers } from './footers.ts';
import { add, mergeText } from './merge.ts';
import { T } from './names.ts';
import { readAction, type EmbeddedObject, type Objects, type Places } from './objects.ts';
import { recolor, recolorChart } from './recolor.ts';
import { NOWHERE } from './placeholders.ts';
import { isWordArt } from './plain.ts';
import { schemeColor, schemeOn, type Scheme } from './scheme.ts';
import { asListStyle, difference, levelsOf, type Alike, type Styles } from './styles.ts';
import { mergeTable, readTable } from './tables.ts';
import { readBody, saysMore, type Body, type Ruler } from './text.ts';
import { NO_LEVEL, overLevel, overPpt, settle, type PptLevel, type StyleContext } from './text-style.ts';

// What holds in all of the presentation.
export interface Deck {
  readonly pictures: ArtPictures;
  readonly style: StyleContext;
  readonly text: PptLevel;                 // the defaults of the document
  readonly environment: Styles;
  readonly defaultText: ListStyle;         // of text that is in no placeholder
  readonly objects: Objects;
  readonly places: Places;
  readonly warn: (warning: Warning) => void;
}

// What the shapes are on.
export interface Page {
  readonly kind: 'slide' | 'layout' | 'master' | 'notes' | 'notesMaster' | 'handoutMaster';
  readonly styles: Styles;                 // of the master
  readonly scheme: Scheme;
  readonly behind?: ArtProps | undefined;  // the background, where it is not the page's own
  readonly footers?: Footers | undefined;
  readonly number?: number;
  // The outline: for each text that a shape takes from there its records, and the formatting that later versions add.
  readonly outline?: readonly OutlineText[];
  // Which placeholder this is on the layout; what its text looks like there, which undefined leaves open.
  place?(placeholder: Placed): Placeholder;
  inherited?(placeholder: Placeholder): ListStyle | undefined;
  readonly alike?: Alike | undefined;      // what counts as the same there; if absent only what is
  frame?(placeholder: Placeholder): Frame | undefined;         // where it is if the slide does not say so
  master?(id: number): ArtProps | undefined;
  id?(shape: ArtShape): string;            // what to call a shape, if not by its number
}

// `id` is what the shape is called on the layout, `known` what its DrawingML says.
export interface Placed { readonly position: number; readonly kind: Omit<Placeholder, 'index'>; readonly id?: number | undefined; readonly known?: Placeholder | undefined }

export interface OutlineText { readonly records: readonly OleRecord[]; readonly nine?: OleRecord; readonly ten?: OleRecord }

export interface PageShapes {
  readonly shapes: readonly Drawing[];
  readonly background?: Background;
  readonly behind?: ArtProps;                                  // the background's
  readonly ids: ReadonlyMap<number, string>;                   // what the shapes with these numbers are called here
  readonly clients: ReadonlyMap<string, Client>;               // by these ids
  readonly props: ReadonlyMap<number, ArtProps>;               // for shapes made from these
  readonly texts: ReadonlyMap<string, Body>;
}

const NOTHING: ArtDrawing = { shapes: [], connections: [] };

const drawingOf = (list: readonly OleRecord[]): OleRecord | undefined => { const drawing = findRecord(list, T.Drawing); return drawing && records(drawing)[0]; };

// What a page has behind its shapes, for what has to be known before them.
export const behindOf = (list: readonly OleRecord[]): ArtProps | undefined => { const drawing = drawingOf(list); return drawing && readBackgroundShape(drawing)?.props; };

export function readPageShapes(list: readonly OleRecord[], given: Page, deck: Deck): PageShapes {
  const container = drawingOf(list);
  const art = container ? readShapes(container, deck.warn) : NOTHING;
  const page: Page = { ...given, behind: given.behind ?? art.background?.props };
  const ids = new Map<number, string>(), clients = new Map<ArtShape, Client>(), byId = new Map<string, Client>(), props = new Map<number, ArtProps>(), texts = new Map<string, Body>();
  const clientOf = (shape: ArtShape): Client => {
    let client = clients.get(shape);
    if (!client) clients.set(shape, client = readClient(shape));
    return client;
  };
  const host: ArtHost = {
    pictures: deck.pictures, scheme: schemeColor, turnsText: true, box: readAnchor, ...(page.id && { id: page.id }),
    knows: ({ name }) => name !== 'wp:e2oholder',              // what was pasted from Word is a picture for PowerPoint
    master: ({ props: { hspMaster } }) => (hspMaster ? page.master?.(hspMaster) : undefined),
    inherits: (shape) => page.kind !== 'master' && page.kind !== 'notesMaster' && page.kind !== 'handoutMaster' && clientOf(shape).placeholder !== undefined,
    finish: (drawn, shape, known) => {
      const client = clientOf(shape);
      ids.set(shape.id, drawn.id);
      byId.set(drawn.id, client);
      props.set(shape.id, shape.props);
      const done = finish(drawn, shape, client, page, deck, texts);
      return known && !(known.frame && shape.props.hspMaster) ? whereUsual(done, page) : done;
    },
  };
  // The drawing group has properties too, but only for shapes that are to be drawn next: those that are there do not take
  // from it what they leave out, as the DrawingML that PowerPoint has beside them shows.
  const shapes = readDrawings(art, host), background = art.background && readPageBackground(art.background, host);
  return { shapes, ...(background && { background }), ...(art.background && { behind: art.background.props }), ids, clients: byId, props, texts };
}

function readPageBackground(shape: ArtShape, host: ArtHost): Background | undefined {
  const known = shape.props.metroBlob && openMetro(shape.props.metroBlob, host.pictures);
  const read = known ? readBackground(known.root, known.context) : undefined;
  if (read) return read;
  const { fill } = readLook(shape, host);
  if (!fill || fill.type === 'none') return undefined;
  if (fill.type !== 'gradient' || !followsTitle(shape.props)) return { fill };
  return { fill: shape.props.fillType === SHADE_TITLE ? { ...fill, path: 'rect' } : fill, followsTitle: true };
}

// PowerPoint 2021 also reads a gradient exactly from the middle of a slide as one from its title.
// A point even one fixed-point unit away stays where it is. DrawingML beside the records takes precedence.
export function followsTitle({ fillType, fillToLeft, fillToTop, fillToRight, fillToBottom }: ArtProps): boolean {
  return fillType === SHADE_TITLE || ((fillType === SHADE_CENTER || fillType === SHADE_SHAPE) &&
    fillToLeft === 0.5 && fillToTop === 0.5 && fillToRight === 0.5 && fillToBottom === 0.5);
}

function omit<T extends object, K extends keyof T>(value: T, ...names: readonly K[]): Omit<T, K> {
  const result: Partial<T> = { ...value };
  for (const name of names) delete result[name];
  return result as Omit<T, K>;
}

// ---- one shape ----

const CLOSE = 0.2; // points: how much the whole numbers of an anchor may be off

// A placeholder whose DrawingML does not say where it is stands where the layout has it, if it still does and has a place for it.
// One that names no shape it was made from has to say it in any case.
function whereUsual(drawn: Drawing, page: Page): Drawing {
  const { placeholder, frame } = drawn, usual = placeholder && placeholder.index !== NOWHERE ? page.frame?.(placeholder) : undefined;
  const same = usual && frame && (['x', 'y', 'width', 'height'] as const).every((side) => Math.abs(usual[side] - frame[side]) < CLOSE) && (usual.rotation ?? 0) === (frame.rotation ?? 0);
  return same ? omit(drawn, 'frame') as Drawing : drawn;
}

const TABLE = 1, RIGHT_TO_LEFT = 4;        // bits of tableProperties

function finish(drawn: Drawing, shape: ArtShape, client: Client, page: Page, deck: Deck, texts: Map<string, Body>): Drawing {
  const { objects, places } = deck;
  const placeholder = client.placeholder && page.place ? page.place({ ...client.placeholder, id: client.id, known: drawn.placeholder }) : drawn.placeholder ?? client.placeholder?.kind;
  const link = client.click && readAction(client.click, objects, places), hoverLink = client.hover && readAction(client.hover, objects, places);
  const common: { placeholder?: Placeholder; link?: Hyperlink; hoverLink?: Hyperlink } = {
    ...(placeholder && { placeholder }), ...((link ?? drawn.link) && { link: link ?? drawn.link! }), ...((hoverLink ?? drawn.hoverLink) && { hoverLink: hoverLink ?? drawn.hoverLink! }),
  };
  const table = shape.children && (drawn.type === 'table' || (shape.props.tableProperties ?? 0) & TABLE) ? tableOf(drawn, shape, page, deck) : undefined;
  if (table) return { ...table, ...common };
  if (drawn.type === 'shape') {
    const withText = readText(drawn, client, placeholder, page, deck, texts);
    return client.object === undefined ? { ...withText, ...common } : { ...showing(withText, client.object, deck), ...common };
  }
  if (drawn.type === 'picture') {
    const changed = client.recolor ? recolor(drawn, client.recolor, page.scheme, deck.pictures) : drawn;
    return { ...(client.object === undefined ? changed : recolored(showing(changed, client.object, deck), client, page)), ...common };
  }
  if (drawn.type === 'object' && client.object !== undefined) {
    const object = objects.embedded.get(client.object), chart = object && chartOf(object, drawn.frame, deck);
    return { ...recolored({ ...drawn, ...(!drawn.data && object?.data && { data: object.data }), ...(object?.follows && { follows: object.follows }), ...(chart && { chart }) }, client, page), ...common };
  }
  return { ...drawn, ...common };
}

// The children stand beside a table that was read from DrawingML, and are the group when it was not.
function tableOf(drawn: Drawing, shape: ArtShape, page: Page, deck: Deck): Drawing | undefined {
  const group = drawn.type === 'group' ? drawn : cellsOf(shape, page, deck), rtl = ((shape.props.tableProperties ?? 0) & RIGHT_TO_LEFT) !== 0;
  const table = group && readTable(group, rtl);
  if (drawn.type === 'table') return { ...drawn, table: mergeTable(drawn.table, table) };
  if (!table) return undefined;
  const { locks = [], ...frame } = omit(group!, 'type', 'inner', 'children', 'fill', 'effects'), kept = locks.filter((lock) => lock !== 'rotate' && lock !== 'ungroup');
  return { ...frame, ...(kept.length && { locks: kept }), type: 'table', table };
}

function cellsOf(shape: ArtShape, page: Page, deck: Deck): Group | undefined {
  const { metroBlob: _, ...props } = shape.props, texts = new Map<string, Body>();
  const [group] = readDrawings({ shapes: [{ ...shape, props }], connections: [] }, {
    pictures: deck.pictures, scheme: schemeColor, turnsText: true, box: readAnchor, ...(page.id && { id: page.id }),
    finish: (cell, { host, props: { tableProperties } }) => (cell.type === 'shape' && !tableProperties ? readText(cell, readClient({ ...shape, host }), undefined, page, deck, texts) : cell),
  });
  return group?.type === 'group' ? group : undefined;
}

// ---- text ----

type StylesOf = (kind: number) => readonly PptLevel[];
function stylesOn(page: Page, deck: Deck): StylesOf {
  const styles = new Map<number, readonly PptLevel[]>();
  return (kind) => {
    let levels = styles.get(kind);
    if (!levels) styles.set(kind, levels = levelsOf(kind, page.styles, deck.environment, deck.text));
    return levels;
  };
}

function bodyOf(client: Client, page: Page, deck: Deck, stylesOf: StylesOf): Body | undefined {
  const reference = findRecord(client.text, T.OutlineTextRef), index = reference?.data[0], outline = index === undefined ? undefined : page.outline?.[index];
  const from = outline?.records.length ? [...client.text.filter(({ type }) => type === T.TextRuler), ...outline.records] : client.text;
  return readBody(from, {
    ...deck.style, nine: client.nine ?? outline?.nine, ten: client.ten ?? outline?.ten, level: (kind, level) => stylesOf(kind)[level] ?? NO_LEVEL,
    link: (record) => readAction(record, deck.objects, deck.places), mark: (mark) => markText(mark, page.footers, page.number), scheme: schemeOn(page.behind, page.scheme),
    damaged: () => deck.warn({ message: `The formatting of a text is damaged${page.kind === 'slide' && page.number !== undefined ? ` on slide ${page.number}` : ''}` }),
  });
}

// What a date, footer or number of a master says on this page, if it is more than its mark: that alone is what the page says.
export function textFromMaster(client: Client, page: Page, deck: Deck): RichText | undefined {
  if (!saysMore(client.text)) return undefined;
  const body = bodyOf(client, page, deck, stylesOn(page, deck));
  return body && patternOf(body.text).text;
}

function readText(drawn: Shape, client: Client, placeholder: Placeholder | undefined, page: Page, deck: Deck, texts: Map<string, Body>): Shape {
  const stylesOf = stylesOn(page, deck), body = bodyOf(client, page, deck, stylesOf);
  if (!body) return withoutText(drawn, client, placeholder);
  texts.set(drawn.id, body);
  const merged = drawn.text && mergeText(drawn.text, body.text);
  if (merged) return { ...drawn, text: merged };
  const alike = placeholder && page.alike, style = drawn.listStyle ?? styleOf(stylesOf(body.kind), schemeOn(page.behind, page.scheme), body.ruler, placeholder ? page.inherited?.(placeholder) : deck.defaultText, alike);
  const listStyle = alike && !drawn.listStyle ? style && leftOpen(style, body.text) : style;
  const read: Shape = { ...drawn, text: body.text, ...(listStyle && { listStyle }) };
  return placeholder && isPattern(placeholder, page) && !drawn.listStyle ? asPattern(read) : read;
}

// A shape without text still says how text in it would be laid out, which DrawingML has no place for but with text.
function withoutText({ body, ...drawn }: Shape, client: Client, placeholder: Placeholder | undefined): Shape {
  const never = drawn.connector || placeholder?.type === 'slideImage' || (drawn.geometry && 'preset' in drawn.geometry && drawn.geometry.preset === 'line');
  if (drawn.text && body && isWordArt({ body }) && /[^\s_]/.test(plainText(drawn.text))) return { ...drawn, body }; // has it in the DrawingML, also as a placeholder
  if (drawn.text && (client.text.length || placeholder)) return { ...drawn, ...(body && { body }), text: richText() };
  return !body || never ? drawn : { ...drawn, body, text: drawn.text ?? richText() };
}

// On masters the formatting of dates, footers and numbers is in their text, and slides have it from there. So it is with
// all that is on the title master.
const isPattern = ({ type }: Placeholder, { kind }: Page): boolean =>
  (kind === 'layout' || ((kind === 'master' || kind === 'notesMaster' || kind === 'handoutMaster') && ['date', 'footer', 'header', 'slideNumber'].includes(type)));

function asPattern(shape: Shape): Shape {
  const { levels, text } = patternOf(shape.text ?? richText()), from = shape.listStyle?.levels ?? [];
  const all = Array.from({ length: Math.max(levels.length, from.length) }, (_, i) => overLevel(from[i], levels[i]));
  return all.some((level) => Object.keys(level).length) ? { ...shape, listStyle: { levels: all }, text } : shape;
}

// The formatting of a text, and the text without it.
function patternOf(text: RichText): { readonly levels: readonly (TextLevel | undefined)[]; readonly text: RichText } {
  const levels: (TextLevel | undefined)[] = [], blocks = text.blocks.map((block) => {
    if (!isParagraph(block)) return block;
    const { level = 0, ...props } = block.props, first = block.content[0]?.props ?? block.mark ?? {}, plain = ({ language, languageEastAsian, link }: CharacterProps): CharacterProps => ({
      ...(language && { language }), ...(languageEastAsian && { languageEastAsian }), ...(link && { link }),
    });
    if (!levels[level]) levels[level] = { paragraph: props, character: omit(first, 'language', 'languageEastAsian', 'link') };
    const content: Inline[] = [];
    for (const inline of block.content) {
      if (inline.text === undefined) content.push({ ...inline, props: plain(inline.props) });
      else add(content, inline.text, plain(inline.props));
    }
    return paragraph(content, level ? { level } : {}, block.mark && plain(block.mark));
  });
  return { levels, text: { blocks } };
}

// What the text looks like by its kind, with the indents of its ruler, where it would not look so by itself.
function styleOf(levels: readonly PptLevel[], scheme: Scheme, ruler: Ruler | undefined, inherited: ListStyle | undefined, alike?: Alike): ListStyle | undefined {
  if (inherited) return difference(asListStyle(ruler ? levels.map((level, i) => ({ ...level, paragraph: overPpt(level.paragraph, ruler[i] ?? { props: {} }) })) : levels, scheme), inherited, alike);
  return ruler && { levels: ruler.map((paragraph, i) => ({ paragraph: settle(paragraph, levels[i]?.paragraph) })) };
}

// Bullets and fonts can be said in part.
const says = ({ bullet, font, ...props }: ParagraphProps & CharacterProps, name: string): boolean =>
  (name === 'bullet' ? bullet?.type !== undefined : name === 'font' ? font?.latin !== undefined : Object.hasOwn(props, name));

// Only what the text does not say itself, so that the rest of it goes by the layout.
function leftOpen({ levels }: ListStyle, { blocks }: RichText): ListStyle | undefined {
  const paragraphs = blocks.filter(isParagraph), open = <P extends object>(style: P | undefined, own: readonly object[]): P | undefined => {
    const entries = Object.entries(style ?? {}).filter(([name]) => own.some((props) => !says(props, name)));
    return entries.length ? Object.fromEntries(entries) as P : undefined;
  };
  const kept = levels.map((level, i): TextLevel => {
    const own = paragraphs.filter(({ props }) => (props.level ?? 0) === i);
    const props = open(level.paragraph, own.map((one) => one.props)), character = open(level.character, own.flatMap(({ content, mark }) => (content.length ? content.map((run) => run.props) : [mark ?? {}])));
    return { ...(props && { paragraph: props }), ...(character && { character }) };
  });
  while (kept.length && isEmpty(kept.at(-1)!)) kept.pop();
  return kept.length ? { levels: kept } : undefined;
}

// ---- objects and media ----

const CHART = /^(Excel|MSGraph)\.Chart/;

function chartOf({ program = '', storage, follows }: EmbeddedObject, frame: Frame | undefined, { pictures, warn }: Deck): Chart | undefined {
  if (!storage || !CHART.test(program)) return undefined;
  try {
    const found = readChartObject(storage, { media: pictures, text: { theme: 'tx1' }, background: { theme: 'bg1' }, follows: follows === 'scheme', sharesTheme: true });
    return found && (frame ? fitChart(found, frame) : found.chart);
  } catch (error) {
    if (!(error instanceof Error)) throw error;
    warn({ message: `The data of a chart could not be read: ${error.message}` });
    return undefined;
  }
}

// The chart in the colors of the slide. That of an object is known by them when it is written.
function recolored(drawing: Drawing, { recolor: record }: Client, { scheme }: Page): Drawing {
  if (!('chart' in drawing) || !drawing.chart) return drawing;
  const chart = record ? recolorChart(drawing.chart, record, scheme) : drawing.chart;
  return drawing.type === 'object' ? { ...drawing, ...shownBy(chart) } : { ...drawing, chart };
}

function showing(drawn: Shape | Picture, number: number, deck: Deck): Drawing {
  const media = deck.objects.media.get(number), object = deck.objects.embedded.get(number);
  if (media) {
    const playback = omit(media, 'loop', 'rewind');
    if (drawn.type === 'picture') return { ...drawn, media: { ...playback, ...drawn.media } };
    return { ...omit(drawn, 'type', 'text', 'body', 'listStyle', 'connector', 'textBox'), type: 'picture', image: { type: 'image' }, media: playback };
  }
  if (!object || drawn.type !== 'picture') return drawn;
  const { image, geometry, fill, line, effects, style, scene3d, blackWhite } = drawn;
  const rest = omit(drawn, 'type', 'image', 'geometry', 'fill', 'line', 'effects', 'style', 'scene3d', 'blackWhite', 'media');
  const framed = line && line.fill?.type !== 'none', filled = fill && fill.type !== 'none', changed = effects && Object.keys(effects).length > 0;
  const look = { ...(geometry && { geometry }), ...(filled && { fill }), ...(framed && { line }), ...(changed && { effects }), ...(style && { style }), ...(scene3d && { scene3d }), ...(blackWhite && { blackWhite }) };
  const chart = chartOf(object, drawn.frame, deck), shown = image.media !== undefined || image.url !== undefined;
  if (chart && !shown) return { ...rest, type: 'chart', chart };
  return {
    ...rest, type: 'object', ...(object.program && { program: object.program }), ...(object.label && { label: object.label }), ...(object.data && { data: object.data }), ...(object.icon && { icon: true }), ...(object.follows && { follows: object.follows }),
    ...(shown && { image }), ...(Object.keys(look).length && { look }), ...(chart && { chart }),
  } satisfies ObjectFrame;
}
