// The shapes of a slide, a master or a page of notes as records, the opposite of shapes.ts. Old versions find in each shape
// all it looks like; what they cannot say is in its DrawingML beside it, which PowerPoint 2007 and later prefer.
import type { ColorContext } from '../../core/color.ts';
import type { Warning } from '../../core/document/document.ts';
import type { Drawing, Frame, Group, Placeholder, Shape } from '../../core/drawing/model.ts';
import { fontOf } from '../../core/drawing/paint/look.ts';
import { CLIENT_ANCHOR, CLIENT_DATA, CLIENT_TEXT, fillOf, writeDrawings, type ArtNumbers, type ArtPictureStore, type ArtWriteHost } from '../../core/ole/art/index.ts';
import { bytes, utf16, writeContainer, writeRecord } from '../../core/ole/records.ts';
import type { CharacterProps } from '../../core/text/properties.ts';
import { isParagraph, richText, type RichText } from '../../core/text/text.ts';
import type { Background } from '../model.ts';
import { ancestorsOf, resolveDrawing, stylesOf, type Sheet } from '../resolve/index.ts';
import { SCHEME, T, TEXT, units } from './names.ts';
import { MASTER, ON_SLIDE, SIZES } from './placeholders.ts';
import type { ObjectWriter } from './write-objects.ts';
import type { Fonts, LevelFields } from './write-style.ts';
import { tableGroup, tableProps, type TableEnvironment } from './write-tables.ts';
import { writeText, type WrittenText } from './write-text.ts';

// What holds in all of the presentation.
export interface WriteDeck {
  readonly objects: ObjectWriter;
  readonly pictures: ArtPictureStore;
  readonly numbers: ArtNumbers;
  readonly fonts: Fonts;
  bullet(media: string): number | undefined;
  readonly warn: (warning: Warning) => void;
}

// What the shapes are on.
export interface WritePage {
  readonly kind: 'slide' | 'master' | 'notes' | 'notesMaster' | 'handoutMaster';
  readonly sheet: Sheet;
  base(kind: number, level: number): LevelFields;              // what the text has from the master by itself
  layoutNumber?(placeholder: Placeholder): number | undefined; // of the placeholder on the layout
}

export interface WrittenPage {
  readonly drawing: Uint8Array;
  readonly shapes: ReadonlyMap<string, number>;                // the numbers of the shapes, by their ids
  readonly texts: ReadonlyMap<string, readonly number[]>;      // where the paragraphs of their texts end
}

export const colorsOn = ({ theme, colorMap }: Sheet): ColorContext => ({ theme: theme.colors, map: colorMap });

export function writePageShapes(drawings: readonly Drawing[], page: WritePage, deck: WriteDeck, background: Background | undefined): WrittenPage {
  const { sheet, kind } = page, { theme, presentation } = sheet, colors = colorsOn(sheet), cells = new Map<Drawing, CharacterProps>(), texts = new Map<string, readonly number[]>();
  const tables: TableEnvironment = { theme, colors, tableStyle: (id) => presentation.tableStyles[id] };
  const onMaster = kind !== 'slide' && kind !== 'notes';
  let position = 0;
  const host: ArtWriteHost = {
    pictures: deck.pictures, numbers: deck.numbers, colors, theme,
    scheme: (color) => {
      const index = 'theme' in color ? SCHEME.findIndex((name) => name === color.theme) : -1;
      return index < 0 ? undefined : index;
    },
    replace: (drawing) => {
      const resolved = resolveDrawing(drawing, sheet);
      return resolved.type === 'table' ? tableGroup(resolved, tables, cells) : resolved.type === 'diagram' ? diagramGroup(resolved) : resolved;
    },
    props: (drawing) => (drawing.type === 'table' ? tableProps(drawing) : undefined),
    metro: blotted,
    records: (drawing, frame, child) => {
      const written = textOf(drawing), data = clientData(drawing, written?.nine);
      return [
        ...(child ? [] : [writeAnchor(frame)]), ...(data.length ? [writeContainer(CLIENT_DATA, data)] : []), ...(written ? [writeContainer(CLIENT_TEXT, written.records)] : []),
      ];
    },
  };

  function textOf(drawing: Drawing): WrittenText | undefined {
    if (drawing.type !== 'shape' || (!drawing.text && !drawing.placeholder) || isWordArt(drawing)) return undefined;
    const of = kindOf(drawing.placeholder, page), font = resolveDrawing(drawing, sheet).style?.font;
    const cell = cells.get(drawing), defaults = cell ?? (font ? { ...fontOf(font.role), ...(font.color && { color: font.color }) } : {});
    const written = writeText(drawing.text ?? richText(), {
      kind: of, theme, colors, fonts: deck.fonts, bullet: deck.bullet, link: (link) => deck.objects.action(link), base: (level) => page.base(of, level),
      styles: cell ? stylesOf(TABLE, sheet, defaults) : stylesOf(drawing, sheet, defaults), pattern: onMaster && (of === TEXT.title || of === TEXT.body || of === TEXT.notes),
    });
    texts.set(drawing.id, written.ends);
    return written;
  }

  // In the order that PowerPoint has.
  function clientData(drawing: Drawing, nine: Uint8Array | undefined): Uint8Array[] {
    const { placeholder, link, hoverLink } = drawing, { objects } = deck;
    const object = drawing.type === 'object' ? objects.object(drawing) : drawing.type === 'picture' && drawing.media ? objects.playback(drawing.media) : undefined;
    const known = placeholder && placeholderAtom(placeholder), number = placeholder && page.layoutNumber?.(placeholder);
    return [
      ...(object === undefined ? [] : [writeRecord(T.ExObjRef, bytes('u4', object))]), ...[link && objects.action(link), hoverLink && objects.action(hoverLink, 'hover')].filter((record) => record !== undefined),
      ...(known?.[0] ? [known[0]] : []), ...(nine ? [writeTag(9, [nine])] : []), ...(number === undefined ? [] : [writeRecord(T.RoundTripShapeId, bytes('u4', number))]), ...(known?.slice(1) ?? []),
    ];
  }

  // On masters a placeholder has a place among them. On slides, dates, footers and numbers are no placeholders to old versions.
  function placeholderAtom(placeholder: Placeholder): (Uint8Array | undefined)[] {
    const { type, vertical, size = 'full' } = placeholder, footer = type === 'date' || type === 'footer' || type === 'header' || type === 'slideNumber';
    const atom = (at: number, number: number) => writeRecord(T.Placeholder, bytes('i4 u1 u1 u2', at, number, SIZES.indexOf(size), 0));
    if (onMaster) return [atom(position++, footer || type === 'slideImage' || type === 'title' || type === 'centeredTitle' ? MASTER[type === 'centeredTitle' ? 'title' : type] : kind === 'master' ? MASTER.body : MASTER.notes)];
    if (footer) return [undefined, writeRecord(T.RoundTripFooterPlaceholder, bytes('u1', MASTER[type]))];
    if (kind === 'notes') return [type === 'slideImage' ? atom(0, ON_SLIDE.slideImage) : atom(1, ON_SLIDE.notes)];
    if (type === 'picture') return [atom(NOWHERE, ON_SLIDE.object), writeRecord(T.RoundTripNewPlaceholder, bytes('u1', ON_SLIDE.picture))];
    return [atom(NOWHERE, vertical && type === 'title' ? ON_SLIDE.verticalTitle : vertical && type === 'body' ? ON_SLIDE.verticalBody : vertical && type === 'object' ? ON_SLIDE.verticalObject : numberOn(type))];
  }

  const fill = background && writeBackground(background, sheet), { container, ids } = writeDrawings(drawings, host, fill ? fillOf(fill, host) : { fFilled: false });
  return { drawing: writeContainer(T.Drawing, [container]), shapes: ids, texts };
}

const NOWHERE = -1;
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

// Text along a path is written with the shape, see `propertiesOf`: there it is no text to edit.
const isWordArt = ({ body }: Shape): boolean => body?.warp !== undefined && body.warp.preset !== 'textNoShape';

// PowerPoint hides what is written in the DrawingML, for old versions change only the records.
function blotted(drawing: Drawing): Drawing {
  if (drawing.type === 'table') {
    const { table } = drawing;
    return { ...drawing, table: { ...table, rows: table.rows.map((row) => ({ ...row, cells: row.cells.map((cell) => ({ ...cell, text: blot(cell.text) })) })) } };
  }
  return drawing.type === 'shape' && drawing.text && !isWordArt(drawing) ? { ...drawing, text: blot(drawing.text) } : drawing;
}

const blot = ({ blocks }: RichText): RichText => ({
  blocks: blocks.map((block) => (isParagraph(block) ? { ...block, content: block.content.map((inline) => (inline.text === undefined ? inline : { ...inline, text: inline.text.replace(/[^\s]/g, '_') })) } : block)),
});

function diagramGroup({ type: _, shapes = [], parts: __, background: ___, ...common }: Extract<Drawing, { type: 'diagram' }>): Group {
  const { width = 0, height = 0 } = common.frame ?? {};
  return { ...common, type: 'group', inner: { x: 0, y: 0, width, height }, children: shapes };
}

const SMALL = 0x7fff;

// Top, left, right and bottom, as short numbers where these are enough.
function writeAnchor({ x, y, width, height }: Frame): Uint8Array {
  const sides = [y, x, x + width, y + height].map(units);
  return writeRecord(CLIENT_ANCHOR, bytes(sides.every((side) => Math.abs(side) <= SMALL) ? 'i2' : 'i4', ...sides));
}

// A background is a fill, or one of the theme's with a color.
function writeBackground(background: Background, { theme }: Sheet) {
  if ('fill' in background && background.fill) return background.fill;
  return undefined;
}

export const writeTag = (version: number, content: readonly Uint8Array[]): Uint8Array => writeContainer(T.ProgTags, [
  writeContainer(T.ProgBinaryTag, [writeRecord(T.String, utf16(`___PPT${version}`)), writeRecord(T.BinaryTagData, [...content])]),
]);
