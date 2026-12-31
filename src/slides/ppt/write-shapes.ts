// The shapes of a slide, a master or a page of notes as records, the opposite of shapes.ts. Old versions find in each shape
// all it looks like; what they cannot say is in its DrawingML beside it, which PowerPoint 2007 and later prefer.
import type { ColorContext } from '../../core/color.ts';
import type { Warning } from '../../core/document/document.ts';
import type { DrawingEnvironment } from '../../core/drawing/paint/environment.ts';
import { paintDrawing } from '../../core/drawing/paint/drawing.ts';
import { drawnShapes } from '../../core/drawing/diagram-shapes.ts';
import type { Drawing, Fill, Frame, Group, ObjectFrame, Picture, Placeholder, Shape } from '../../core/drawing/model.ts';
import { forOffice } from '../../core/drawing/object-charts.ts';
import type { FindDiagram, LayOut } from '../../core/drawing/ooxml/diagrams.ts';
import { fontOf, themeFill } from '../../core/drawing/paint/look.ts';
import { cascadeCharacter } from '../../core/drawing/list-style.ts';
import { textLayout } from '../../core/drawing/paint/text.ts';
import { CLIENT_ANCHOR, CLIENT_DATA, CLIENT_TEXT, closeGroup, fillGroup, fillOf, isFillEnough, NO_CENTER, sceneEmf, sceneShapes, withColor, writeDrawings, writePart, writtenFonts, type ArtNumbers, type ArtPictureStore, type ArtWriteHost } from '../../core/ole/art/index.ts';
import { bytes, utf16, writeContainer, writeRecord } from '../../core/ole/records.ts';
import type { CharacterProps } from '../../core/text/properties.ts';
import { isParagraph, richText, type RichText } from '../../core/text/text.ts';
import type { Background } from '../model.ts';
import { writeBackground as writeBackgroundElement } from '../pptx/write.ts';
import type { ColorMap } from '../../core/drawing/theme.ts';
import { environmentFor, type SlideEnvironment } from '../layout/environment.ts';
import { ancestorsOf, bodyOf, resolveDrawing, stylesOf, type Sheet } from '../resolve/index.ts';
import { isTextEnough } from './enough.ts';
import { SCHEME, T, TEXT, units } from './names.ts';
import { MASTER, ON_SLIDE, SIZES } from './placeholders.ts';
import { isWordArt } from './plain.ts';
import { shrinking, shrunkText } from './shrunk.ts';
import { schemeColor } from './scheme.ts';
import { followsTitle } from './shapes.ts';
import type { ObjectWriter } from './write-objects.ts';
import type { Fonts, LevelFields } from './write-style.ts';
import { tableGroup, tableProps } from './write-tables.ts';
import { writeText, type WrittenText } from './write-text.ts';

// What holds in all of the presentation.
export interface WriteDeck {
  readonly environment: SlideEnvironment;
  readonly layOut?: LayOut | undefined;                        // draws the diagrams that were edited
  readonly objects: ObjectWriter;
  readonly pictures: ArtPictureStore;
  readonly numbers: ArtNumbers;
  readonly fonts: Fonts;
  bullet(media: string): number | undefined;
  readonly plainFont: string;                                  // of text in no placeholder, on the first master
  readonly mistakenFont?: string | undefined; // that plain text names and that is the first theme's too: read again it is taken for that of each slide's theme
  readonly warn: (warning: Warning) => void;
}

// What the shapes are on.
export interface WritePage {
  readonly kind: 'slide' | 'master' | 'notes' | 'notesMaster' | 'handoutMaster';
  readonly sheet: Sheet;
  base(kind: number, level: number): LevelFields;              // what the text has from the master by itself
  layoutNumber?(placeholder: Placeholder): number | undefined; // of the placeholder on the layout
  readonly animations?: ReadonlyMap<string, Uint8Array>;       // how shapes come in, for old versions
  readonly masterBackground?: boolean;                         // that of the master is behind it, whatever the page has
}

export interface WrittenPage {
  readonly drawing: Uint8Array;
  readonly shapes: ReadonlyMap<string, number>;                // the numbers of the shapes, by their ids
  readonly texts: ReadonlyMap<string, readonly number[]>;      // where the paragraphs of their texts end
  readonly diagram: FindDiagram | undefined;
}

export const colorsOn = ({ theme, colorMap }: Sheet): ColorContext => ({ theme: theme.colors, map: colorMap });

// The sizes of those on masters that do not say it, as PowerPoint has them there.
type Sizes = Readonly<Partial<Record<Placeholder['type'], NonNullable<Placeholder['size']>>>>;
const ON_NOTES: Sizes = { body: 'quarter', header: 'quarter', footer: 'quarter', slideNumber: 'quarter' }, ON_SLIDES: Sizes = { ...ON_NOTES, date: 'half', body: 'full' };

export function writePageShapes(given: readonly Drawing[], page: WritePage, deck: WriteDeck, background: Background | undefined): WrittenPage {
  const usable = given.map(forOffice), { mistakenFont } = deck;
  const drawings = mistakenFont === undefined || page.sheet.theme.minor.latin === mistakenFont ? usable : usable.map((drawing) => withFont(drawing, mistakenFont, page.sheet));
  if (usable.some((drawing, i) => drawing !== given[i])) deck.warn({ message: 'A chart of Microsoft Graph or Excel that was edited becomes one of PowerPoint itself' });
  const { sheet, kind } = page, { theme } = sheet, colors = colorsOn(sheet), cells = new Map<Shape, CharacterProps>(), texts = new Map<string, readonly number[]>();
  const environment = environmentFor(sheet, deck.environment), diagram = deck.layOut?.(environment);
  const onMaster = kind !== 'slide' && kind !== 'notes';
  const pictured = new Map<Drawing, number>(); // number of the picture beside a complete shape in DrawingML
  let position = kind === 'master' ? PLACES.length : 0;
  const taken = new Set<number>();          // a master may have a second body, and notes of OpenDocument, too
  const host: ArtWriteHost = {
    pictures: deck.pictures, numbers: deck.numbers, colors, theme, turnsText: true, diagram,
    scheme: (color) => {
      const { theme: slot } = 'theme' in color ? color : {}, index = SCHEME.findIndex((name) => name === slot);
      const mapped = index < 0 ? SCHEME.findIndex((name) => sheet.colorMap[name as keyof ColorMap] === slot) : index; // 'lt1' is what 'bg1' stands for
      return slot === undefined || mapped < 0 ? undefined : mapped;
    },
    replace: (drawing) => {
      const resolved = resolveDrawing(drawing, sheet);
      switch (resolved.type) {
        case 'shape': {
          if (drawing.type === 'shape' && cells.has(drawing)) return resolved;
          const number = verticalPicture(resolved, environment, deck.pictures);
          if (!number) return resolved;
          pictured.set(drawing, number);
          const { id, name, frame } = resolved;
          return { type: 'picture', id, ...(name && { name }), ...(frame && { frame }), image: { type: 'image' } };
        }
        case 'table': return tableGroup(resolved, environment, cells);
        case 'diagram': return asGroup(resolved, drawnShapes(resolved) ?? environment.diagram?.(resolved, environment) ?? []);
        case 'chart': {
          const { width = 0, height = 0 } = resolved.frame ?? {};
          return asGroup(resolved, sceneShapes(environment.chart?.(resolved.chart, width, height, environment) ?? [], resolved.id, writtenFonts));
        }
        case 'picture': return drawing.type === 'picture' && drawing.placeholder ? leftOpen(drawing, resolved) : resolved;
        default: return resolved;
      }
    },
    props: (drawing) => {
      const pib = pictured.get(drawing);
      if (pib) return { pib };
      if (drawing.type === 'table') return tableProps(drawing);
      if (drawing.type === 'object') return { pictureId: objectOf(drawing) };
      return isLoose(resolveDrawing(drawing, sheet), sheet, environment) ? { fFitShapeToText: false } : undefined;
    },
    metro: (drawing) => pictured.has(drawing) ? drawing : blotted(placed(drawing, sheet)),
    enough: { scheme: schemeColor, text: (drawing, child) => !pictured.has(drawing) && isTextEnough(drawing, child) && deck.objects.saysAll(drawing) && !(drawing.placeholder && onMaster) && !(drawing.type === 'shape' && shrinking(bodyOf(drawing, sheet))) && (theme.minor.latin === deck.plainFont || !leavesFont(drawing)) },
    records: (drawing, frame, child) => {
      const written = pictured.has(drawing) ? undefined : textOf(drawing), data = clientData(drawing, written?.nine);
      return [
        ...(child ? [] : [writeAnchor(frame)]), ...(data.length ? [writeContainer(CLIENT_DATA, data)] : []), ...(written ? [writeContainer(CLIENT_TEXT, written.records)] : []),
      ];
    },
  };

  // The number of an embedded document, which the picture names as well: without it LibreOffice sees nothing but a picture.
  const numbered = new Map<ObjectFrame, number | undefined>();
  function objectOf(drawing: ObjectFrame): number | undefined {
    if (!numbered.has(drawing)) numbered.set(drawing, deck.objects.object(drawing));
    return numbered.get(drawing);
  }

  function textOf(drawing: Drawing): WrittenText | undefined {
    if (drawing.type !== 'shape' || (drawing.placeholder ? !drawing.text && drawing.placeholder.type === 'slideImage' : isEmpty(drawing.text) && !(drawing.text && drawing.listStyle)) || isWordArt(drawing)) return undefined;
    const of = kindOf(drawing.placeholder, page), font = resolveDrawing(drawing, sheet).style?.font;
    const cell = cells.get(drawing), defaults = cell ?? (font ? { ...fontOf(font.role), ...(font.color && { color: font.color }) } : {});
    const styles = cell ? [...stylesOf(TABLE, sheet, defaults), drawing.listStyle] : stylesOf(drawing, sheet, defaults), fit = onMaster ? undefined : shrinking(bodyOf(drawing, sheet)), text = drawing.text ?? richText();
    const written = writeText(fit ? shrunkText(text, fit, styles) : text, {
      kind: of, theme, colors, fonts: deck.fonts, bullet: deck.bullet, link: (link) => deck.objects.action(link), base: (level) => page.base(of, level), own: drawing.listStyle, language: cascadeCharacter([sheet.presentation.defaultText], 0).language,
      styles, pattern: onMaster && (of === TEXT.title || of === TEXT.body || of === TEXT.notes),
    });
    texts.set(drawing.id, written.ends);
    return written;
  }

  // In the order that PowerPoint has.
  function clientData(drawing: Drawing, nine: Uint8Array | undefined): Uint8Array[] {
    const { placeholder, link, hoverLink } = drawing, { objects } = deck;
    const object = drawing.type === 'object' ? objectOf(drawing) : drawing.type === 'picture' && drawing.media ? objects.playback(drawing.media) : undefined;
    const known = placeholder && placeholderAtom(placeholder), number = placeholder && page.layoutNumber?.(placeholder), comes = page.animations?.get(drawing.id);
    return [
      ...(object === undefined ? [] : [writeRecord(T.ExObjRef, bytes('u4', object))]), ...(comes ? [writeContainer(T.AnimationInfo, [writeRecord(T.AnimationInfoAtom, comes, { version: 1 })])] : []),
      ...[link && objects.action(link), hoverLink && objects.action(hoverLink, 'hover')].filter((record) => record !== undefined),
      ...(known?.[0] ? [known[0]] : []), ...writeTags({ 9: nine ? [nine] : [] }), ...(number === undefined ? [] : [writeRecord(T.RoundTripShapeId, bytes('u4', number))]), ...(known?.[1] ? [known[1]] : []),
    ];
  }

  // On masters a placeholder has a place among them. On slides, dates, footers and numbers are no placeholders to old versions.
  function placeholderAtom(placeholder: Placeholder): readonly [atom: Uint8Array | undefined, newer?: Uint8Array] {
    const { type, vertical, size = (onMaster && (kind === 'master' ? ON_SLIDES : ON_NOTES)[type]) || 'full' } = placeholder, footer = type === 'date' || type === 'footer' || type === 'header' || type === 'slideNumber';
    const atom = (at: number, number: number) => writeRecord(T.Placeholder, bytes('i4 u1 u1 u2', at, number, SIZES.indexOf(size), 0));
    if (onMaster) {
      const usual = kind === 'master' ? PLACES.indexOf(type) : -1, place = usual < 0 || taken.has(usual) ? position++ : usual, body = kind === 'master' ? MASTER.body : MASTER.notes;
      taken.add(place);
      return [atom(place, type === 'title' || type === 'centeredTitle' ? MASTER.title : footer || type === 'slideImage' ? MASTER[type] : body)];
    }
    if (footer) return [undefined, writeRecord(T.RoundTripFooterPlaceholder, bytes('u1', MASTER[type]))];
    if (kind === 'notes') {
      const usual = type === 'slideImage' ? 0 : 1, place = taken.has(usual) ? NOWHERE : usual;
      taken.add(usual);
      return [atom(place, type === 'slideImage' ? ON_SLIDE.slideImage : ON_SLIDE.notes)];
    }
    if (type === 'picture') return [atom(NOWHERE, ON_SLIDE.object), writeRecord(T.RoundTripNewPlaceholder, bytes('u1', ON_SLIDE.picture))];
    return [atom(NOWHERE, vertical && type === 'title' ? ON_SLIDE.verticalTitle : vertical && type === 'body' ? ON_SLIDE.verticalBody : vertical && type === 'object' ? ON_SLIDE.verticalObject : numberOn(type))];
  }

  const metroOf = (from: Background): Uint8Array => writePart({ part: '/drs/shapexml.xml', relationship: 'shapeXml', uri: 'http://schemas.microsoft.com/office/2006/relationships/shapeXml' }, deck.pictures.media, (context) => (
    { ...writeBackgroundElement(from, context), name: 'p:background' }));
  const fill = background && fillOfBackground(background, sheet);
  const filled = fill ? fillOf(fill, host, NO_CENTER) : { fFilled: false };
  // PowerPoint 2021 takes the exact middle in the records to mean the title even with DrawingML beside them.
  // For a centered background use the nearest other point in 16.16 and keep the exact one in DrawingML.
  const fromTitle = !!(background && 'fill' in background && background.followsTitle), writtenTitle = followsTitle(filled);
  const center = !fromTitle && writtenTitle;
  const isKnown = !background || page.masterBackground || ('fill' in background && !Object.keys(background.effects ?? {}).length &&
    fromTitle === writtenTitle && isFillEnough(background.fill, filled, { pictures: deck.pictures, scheme: schemeColor }));
  const behind = { ...filled, ...(center && { fillToLeft: 0.5 - 1 / 65536, fillToRight: 0.5 - 1 / 65536 }), ...(!isKnown && { metroBlob: metroOf(background) }) };
  const { container, ids } = writeDrawings(drawings.map((drawing) => (drawing.type === 'group' ? closeGroup(drawing) : drawing)), host, behind);
  return { drawing: writeContainer(T.Drawing, [container]), shapes: ids, texts, diagram };
}

// PowerPoint reads text in the old records as running down from the right, even when the DrawingML beside it
// gives another direction. For those boxes it writes the complete, editable shape beside a picture instead.
function verticalPicture(shape: Shape, environment: DrawingEnvironment, pictures: ArtPictureStore): number | undefined {
  const { body, frame } = shape, direction = body?.direction;
  if (!direction || direction === 'horizontal' || direction === 'eastAsian' || shape.placeholder || shape.connector
      || !frame || frame.width <= 0 || frame.height <= 0 || isEmpty(shape.text) || isWordArt(shape)) return undefined;
  const { width, height } = frame, scene = paintDrawing(shape, environment, { x: 0, y: 0, width, height });
  if (!scene.length) return undefined;
  const data = sceneEmf({ width, height, scene, media: pictures.media }, environment.fonts);
  return pictures.addMedium({ type: 'image/x-emf', data });
}

const NOWHERE = -1;
const PLACES: readonly Placeholder['type'][] = ['title', 'body', 'date', 'footer', 'slideNumber']; // which place each has on a master, wherever it stands in the drawing
const TABLE: Drawing = { type: 'table', id: '', table: { columns: [], rows: [] } }; // for the styles that text in tables has

const numberOn = (type: Placeholder['type']): number => (type in ON_SLIDE ? ON_SLIDE[type as keyof typeof ON_SLIDE] : ON_SLIDE.object);

// Which style of the master the text takes.
function kindOf(placeholder: Placeholder | undefined, { kind, sheet }: WritePage): number {
  if (!placeholder) return TEXT.other;
  switch (placeholder.type) {
    case 'title': return TEXT.title;
    case 'centeredTitle': return kind === 'slide' ? TEXT.centerTitle : TEXT.title;
    case 'subtitle': return kind === 'slide' ? TEXT.centerBody : TEXT.body;
    case 'date': case 'footer': case 'header': case 'slideNumber': case 'slideImage': return TEXT.other;
    default: {
      if (sheet.notesMaster) return TEXT.notes;
      const { size } = ancestorsOf({ type: 'shape', id: '', placeholder }, sheet)[0]?.placeholder ?? placeholder;
      return size === 'half' ? TEXT.halfBody : size === 'quarter' ? TEXT.quarterBody : TEXT.body;
    }
  }
}

// Text that has a font only from what the document says of all text states it itself.
function withFont(drawing: Drawing, latin: string, sheet: Sheet): Drawing {
  if (drawing.type === 'group') return { ...drawing, children: drawing.children.map((child) => withFont(child, latin, sheet)) };
  if (drawing.type !== 'shape' || !drawing.text || drawing.placeholder || drawing.style?.font) return drawing;
  const styles = stylesOf(drawing, sheet, {}), named = (props: CharacterProps, level: number): CharacterProps =>
    (props.font?.latin === undefined && cascadeCharacter(styles, level).font?.latin === latin ? { ...props, font: { ...props.font, latin } } : props);
  return { ...drawing, text: { blocks: drawing.text.blocks.map((block) => {
    if (!isParagraph(block)) return block;
    const { level = 0 } = block.props;
    return { ...block, content: block.content.map((inline) => ({ ...inline, props: named(inline.props, level) })), ...(block.mark && { mark: named(block.mark, level) }) };
  }) } };
}

// A shape that is to fit its text and is far larger, as other programs write them. PowerPoint leaves it so until the text is
// changed, but LibreOffice would shrink it at once: that it is to fit is only in the DrawingML then.
function isLoose(drawing: Drawing, sheet: Sheet, environment: DrawingEnvironment): boolean {
  if (drawing.type !== 'shape' || drawing.body?.fit?.type !== 'shape' || drawing.body.warp || !drawing.frame || isEmpty(drawing.text)) return false;
  const along = (drawing.body.direction ?? 'horizontal') === 'horizontal' ? 'height' : 'width', styles = stylesOf(drawing, sheet, {});
  const least = (drawing.text?.blocks ?? []).reduce((sum, block) => // a line of each paragraph: most boxes have no more room than that, and need no closer look
    sum + (isParagraph(block) ? LINE * (block.content[0]?.props.size ?? block.mark?.size ?? cascadeCharacter(styles, block.props.level ?? 0).size ?? 0) : 0), 0);
  const layout = drawing.frame[along] > least * (1 + LOOSE) + LEAST ? textLayout(drawing, environment) : undefined;
  if (!layout) return false;
  const spare = layout.room[along] - layout.block[along];
  return spare > (drawing.frame[along] - spare) * LOOSE + LEAST;
}
const LOOSE = 0.2, LEAST = 6, LINE = 1.2;               // the fonts here are not quite those of the program that wrote it

// Whether the theme decides what the text is written in.
const leavesFont = (drawing: Drawing): boolean =>
  drawing.type === 'shape' && (drawing.text?.blocks.some((block) => isParagraph(block) && block.content.some(({ props }) => !props.font?.latin)) ?? false);

const isEmpty = (text: RichText | undefined): boolean =>
  !text || (text.blocks.length < 2 && text.blocks.every((block) => isParagraph(block) && !block.content.length && !block.mark && !Object.keys(block.props).length));

// Where a placeholder is that has it from the layout. PowerPoint looks there only for shapes that name the one they were made
// from (hspMaster); others whose DrawingML has no place have no size, whatever their anchor says.
function placed(drawing: Drawing, sheet: Sheet): Drawing {
  const frame = drawing.placeholder && !drawing.frame ? resolveDrawing(drawing, sheet).frame : undefined;
  return frame ? { ...drawing, frame } : drawing;
}

// PowerPoint hides what is written in the DrawingML, for old versions change only the records. Not so in tables: there it is
// what PowerPoint shows.
function blotted(drawing: Drawing): Drawing {
  return drawing.type === 'shape' && drawing.text && !isWordArt(drawing) ? { ...drawing, text: blot(drawing.text) } : drawing;
}

const blot = ({ blocks }: RichText): RichText => ({
  blocks: blocks.map((block) => (isParagraph(block) ? { ...block, content: block.content.map((inline) => (inline.text === undefined ? inline : { ...inline, text: inline.text.replace(/[^\s]/g, '_') })) } : block)),
});

// What old versions know no shape for, as what it is drawn with.
function asGroup({ id, name, title, description, hidden, frame = NO_FRAME }: Drawing, children: readonly Drawing[]): Group {
  return fillGroup({
    type: 'group', id, ...(name && { name }), ...(title && { title }), ...(description && { description }), ...(hidden && { hidden }), frame,
    inner: { x: 0, y: 0, width: frame.width, height: frame.height }, children,
  });
}
const NO_FRAME: Frame = { x: 0, y: 0, width: 0, height: 0 };

const SMALL = 0x7fff;

// Top, left, right and bottom, as short numbers where these are enough.
function writeAnchor({ x, y, width, height }: Frame): Uint8Array {
  const [left, top, right, bottom] = [x, y, x + width, y + height].map(units) as [number, number, number, number];
  const isSmall = [left, top, right, bottom].every((side) => Math.abs(side) <= SMALL);
  return writeRecord(CLIENT_ANCHOR, isSmall ? bytes('i2', top, left, right, bottom) : bytes('i4', left, top, right, bottom)); // see `readAnchor`
}

// That a picture is bare is not said for it if only the layout says so: it would stay bare on another one.
function leftOpen({ fill, line, effects }: Picture, { fill: filled, line: lined, effects: changed, ...resolved }: Picture): Picture {
  return {
    ...resolved, ...((fill || (filled && filled.type !== 'none')) && { fill: filled! }), ...((line || (lined?.fill && lined.fill.type !== 'none')) && { line: lined! }),
    ...((effects || (changed && Object.keys(changed).length)) && { effects: changed! }),
  };
}

// A background is a fill, or one of the theme's with a color.
const fillOfBackground = (background: Background, { theme }: Sheet): Fill | undefined =>
  ('fill' in background ? background.fill : withColor(themeFill(background.style, { theme }), background.style.color));

// What later versions added to a record, all of it in one container: PowerPoint does not open a file that has two of them in one place.
export function writeTags(added: Readonly<Record<number, readonly Uint8Array[]>>): Uint8Array[] {
  const tags = Object.entries(added).filter(([, content]) => content.length).map(([version, content]) =>
    writeContainer(T.ProgBinaryTag, [writeRecord(T.String, utf16(`___PPT${version}`)), writeRecord(T.BinaryTagData, [...content])]));
  return tags.length ? [writeContainer(T.ProgTags, tags)] : [];
}
