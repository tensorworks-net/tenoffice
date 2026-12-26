// Writes pictures, shapes and embedded documents.
import type { Color } from '../../core/color.ts';
import type { Media } from '../../core/document/document.ts';
import type { Drawing, Fill, Frame, ImageFill, ObjectFrame } from '../../core/drawing/model.ts';
import { forOffice } from '../../core/drawing/object-charts.ts';
import { entryOf, setEntries } from '../../core/entries.ts';
import { isBmp } from '../../core/image/dib-header.ts';
import { naturalSize, sniff } from '../../core/image/sniff.ts';
import { ArtPictureStore, fillOf, kindOf, propertiesOf, type ArtArray, type ArtProps } from '../../core/ole/art/index.ts';
import { isCfb, writeCfb } from '../../core/package/cfb.ts';
import type { Hyperlink } from '../../core/text/properties.ts';
import type { Anchor, AnchorPosition, InlineDrawing, SectionProps, WordDocument } from '../model.ts';
import { drawingsIn, embedsIn } from '../walk.ts';
import { themeWord } from './header.ts';
import type { Numbers } from './numbers.ts';
import { escapeRtf, type Output } from './output.ts';
import { writeOle } from './pictures.ts';
import { Newer, type OldLooks } from './write-newer.ts';
import { lessInsets } from '../doc/write-newer.ts';
import type { TextWriter } from './write-text.ts';

const emu = (points: number): number => Math.round(points * 12700), twips = (points: number): number => Math.round(points * 20);
const FIRST_ID = 1025;

// The pictures of shapes, which are written where they are referred to: only their numbers are needed.
class Pictures extends ArtPictureStore {
  readonly #media: Media[] = [];
  readonly #ids = new Map<number, string>();

  override add(id: string | undefined): number | undefined {
    const medium = id === undefined ? undefined : entryOf(this.media, id);
    return medium && this.addMedium(medium, id);
  }
  override addMedium(medium: Media, id?: string): number {
    const number = this.#media.push(medium);
    if (id !== undefined) this.#ids.set(number, id);
    return number;
  }
  override id(number: number): string | undefined { return this.#ids.get(number); }
  get(number: number): Media | undefined { return this.#media[number - 1]; }
}

// Shapes in a group have no place of their own, and what is beside them is beside the group.
interface Placed { readonly anchor?: Anchor | 'inline'; readonly margin?: InlineDrawing['margin']; readonly beside?: Uint8Array }

export class DrawingWriter {
  readonly #numbers: Numbers;
  readonly #pictures: Pictures;
  readonly #schemes: Color[] = [];
  readonly #newer: Newer;
  readonly #looks: OldLooks;
  readonly #host;
  #next = FIRST_ID;
  #chains: Map<string, { id: number; count: number }> | undefined; // boxes that share a text

  constructor(numbers: Numbers) {
    this.#numbers = numbers;
    this.#pictures = new Pictures(numbers.document.media);
    this.#newer = new Newer(numbers);
    this.#host = {
      pictures: this.#pictures, colors: numbers.colors,
      scheme: (color: Color): number | undefined => ('theme' in color && themeWord(color.theme) && numbers.themed ? this.#schemes.push(color) - 1 : undefined),
    };
    this.#looks = {
      pictures: this.#pictures, box: turnedBox, scheme: (index) => this.#schemes[index],
      of: (drawing, frame) => {
        const { type, props, upsideDown } = propertiesOf(drawing, this.#host);
        return { type, props: { ...props, ...turnOf(frame, upsideDown) }, isFlipped: Boolean(frame.flipV) !== Boolean(upsideDown) };
      },
    };
  }

  write = (given: InlineDrawing, writer: TextWriter): void => {
    const { drawing, anchor, margin, rule } = lessInsets({ ...given, drawing: forOffice(given.drawing) }), { out } = writer, plain = drawing.type === 'object' && !drawing.data && !drawing.url && drawing.image ? { ...drawing, type: 'picture' as const, image: drawing.image } : this.#newer.shapes(drawing);
    if (rule) return this.#rule(drawing, rule, out);
    if (!anchor && plain.type === 'object') return this.#object(plain, out);
    const beside = this.#newer.beside(drawing, this.#looks);
    if (!anchor && plain.type === 'picture' && !plain.geometry && this.#mediumOf(plain.image)) this.#inline(plain, plain.image, out, beside);
    else if (anchor) this.#shape(plain, { anchor, margin, beside }, writer);
    else this.#inField(plain, { margin, beside }, writer);
  };

  // As Word does it: a shape in the line is the result of a field, with a picture of nothing after it that keeps its room.
  #inField(drawing: Drawing, placed: Placed, writer: TextWriter): void {
    const { out } = writer, { width, height } = turnedBox(drawing.frame ?? { x: 0, y: 0, width: 0, height: 0 });
    out.add('{\\field\\fldlock{\\*\\fldinst{ SHAPE  \\\\* MERGEFORMAT }}{\\fldrslt{');
    this.#shape(drawing, { ...placed, anchor: 'inline' }, writer);
    out.add(`{\\pict{\\*\\picprop\\defshp\\shplid${this.#next++}`);
    this.#write({ shapeType: 75, fPseudoInline: true, fLockPosition: true, fLockRotation: true }, undefined, out);
    out.add(`}\\picscalex100\\picscaley100\\picwgoal${twips(width)}\\pichgoal${twips(height)}\\wmetafile8 ${NO_PICTURE}}}}}`);
  }

  // ---- pictures ----

  // None for a picture that is only a link: as a shape, it can say where to.
  #mediumOf({ media }: ImageFill): Media | undefined { return media === undefined ? undefined : entryOf(this.#numbers.document.media, media); }

  #inline(given: Drawing, image: ImageFill, out: Output, beside?: Uint8Array): void {
    const drawing = this.#newer.own(given);
    const medium = this.#mediumOf(image), { frame = { x: 0, y: 0, width: 0, height: 0 } } = drawing;
    if (!medium) return;
    const { pib: _, cropFromBottom: _1, cropFromLeft: _2, cropFromRight: _3, cropFromTop: _4, fFilled, fLine, ...props } = this.#properties(drawing, frame).props;
    const own = { ...props, ...(fFilled && { fFilled }), ...(fLine && { fLine }) };
    out.add('{\\*\\shppict');
    this.#picture(medium, out, frame, image.crop, () => {
      if (!Object.keys(own).length && !frame.flipH && !frame.flipV && !drawing.link && !beside) return;
      out.add(`{\\*\\picprop\\shplid${this.#next++}`);
      this.#write({ shapeType: 75, ...flips(frame), ...own, metroBlob: beside }, drawing.link, out);
      out.add('}');
    });
    out.add('}');
  }

  // {\pict …}. Its size is that of all of it, of which `crop` is then taken off.
  #picture(medium: Media, out: Output, frame?: Frame, crop: ImageFill['crop'] = { left: 0, top: 0, right: 0, bottom: 0 }, more?: () => void): void {
    const { data } = medium, found = sniff(data), natural = (found && naturalSize(found)) ?? { width: frame?.width ?? 72, height: frame?.height ?? 72 }, { word, content } = blip(medium);
    const { left, top, right, bottom } = crop, width = twips((frame?.width ?? natural.width) / Math.max(0.01, 1 - left - right)), height = twips((frame?.height ?? natural.height) / Math.max(0.01, 1 - top - bottom));
    const cut = (name: string, part: number, whole: number): string => (part ? `\\piccrop${name}${Math.round(part * whole)}` : '');
    out.add('{\\pict');
    more?.();
    out.add(`\\picscalex100\\picscaley100${cut('l', left, width)}${cut('t', top, height)}${cut('r', right, width)}${cut('b', bottom, height)}`
      + `\\picw${Math.round((width * 2540) / 1440)}\\pich${Math.round((height * 2540) / 1440)}\\picwgoal${width}\\pichgoal${height}\\${word}\n`);
    out.hex(content);
    out.add('}');
  }

  // A line across the column is a picture without a picture.
  #rule(drawing: Drawing, { percent = 1, align }: NonNullable<InlineDrawing['rule']>, out: Output): void {
    const { width = 0, height = 1.5 } = drawing.frame ?? {}, { fillColor = 0xa0a0a0 } = this.#properties(drawing, { x: 0, y: 0, width, height }).props;
    out.add(`{\\pict{\\*\\picprop\\shplid${this.#next++}`);
    this.#write({
      shapeType: 1, fillColor, fFilled: true, fLine: false, ...(width ? { pctHR: 0 } : percent !== 1 && { pctHR: Math.round(percent * 1000) }), alignHR: ['left', 'center', 'right'].indexOf(align),
      dxHeightHR: twips(height), ...(width && { dxWidthHR: twips(width) }), fStandardHR: true, fHorizRule: true,
    }, undefined, out);
    out.add(`}\\picscalex100\\picscaley100\\picwgoal${twips(width || 468 * percent)}\\pichgoal${twips(height)}\\wmetafile8}`);
  }

  // ---- embedded documents ----

  #object(object: ObjectFrame, out: Output): void {
    const { document } = this.#numbers, { program = 'Package', url, image, frame } = object, medium = object.data === undefined ? undefined : entryOf(document.media, object.data);
    out.add(`{\\object${url === undefined ? '\\objemb' : '\\objlink'}${frame ? `\\objw${twips(frame.width)}\\objh${twips(frame.height)}` : ''}{\\*\\objclass ${escapeRtf(program)}}`);
    if (medium || url !== undefined) {
      out.add('{\\*\\objdata ');
      out.hex(url === undefined ? writeOle(program, isCfb(medium!.data) ? medium!.data : packageStorage(program, medium!.data)) : writeOle(program, undefined, url));
      out.add('}');
    }
    out.add('{\\result {');
    if (image) this.#inline({ ...object, type: 'picture', image } as Drawing, image, out);
    out.add('}}}');
  }

  // ---- shapes ----

  #shape(given: Drawing, { anchor, margin, beside }: Placed, writer: TextWriter): void {
    const { out } = writer, drawing = this.#newer.own(given), text = given.type === 'shape' ? this.#newer.text(given) : undefined, { frame = { x: 0, y: 0, width: 0, height: 0 }, link } = drawing, isGroup = drawing.type === 'group';
    const { type, props } = this.#properties(drawing, frame), box = turnedBox(frame), chain = this.#chainOf(drawing);
    out.add(`{\\${isGroup ? 'shpgrp' : 'shp'}{\\*\\shpinst`);
    const own: Record<string, unknown> = { ...props, ...chain?.props };
    if (anchor) {
      const placed = anchor === 'inline' ? undefined : anchor, rooms = roomsOf(this.#numbers.section, writer.isInTable);
      const x = placed ? placeOf(placed.x, box.width, rooms.x) : 0, y = placed ? placeOf(placed.y, box.height, rooms.y) : 0;
      out.add(`\\shpleft${twips(box.x + x)}\\shptop${twips(box.y + y)}\\shpright${twips(box.x + x + box.width)}\\shpbottom${twips(box.y + y + box.height)}\\shpfhdr0${placed ? anchorWords(placed) : INLINE}`);
      setEntries(own, { ...(placed ? anchorProps(placed) : { posrelh: AT_CHARACTER, posrelv: AT_CHARACTER, fPseudoInline: true }), ...marginProps(margin ?? (placed && placed.wrap !== 'none' ? NO_MARGIN : undefined)) });
    }
    out.add(`\\shplid${chain?.id ?? this.#next++}`);
    if (!anchor) setEntries(own, rect('rel', box));
    if (isGroup) setEntries(own, rect('group', drawing.inner.width && drawing.inner.height ? drawing.inner : frame));
    this.#write({ ...(!isGroup && { shapeType: type }), ...flips(frame), ...own, metroBlob: beside }, link, out);
    if (text) {
      out.add('{\\shptxt ');
      writer.apart(() => writer.text(text));
      out.add('}');
    } else if (given.type === 'object') {
      out.add('{\\shptxt \\pard\\plain ');
      this.#object(given, out);
      out.add('}');
    }
    if (isGroup) for (const child of drawing.children) this.#shape(child, {}, writer);
    out.add('}}');
  }

  #properties(drawing: Drawing, frame: Frame): { readonly type: number; readonly props: ArtProps } {
    const { type, props, upsideDown } = propertiesOf(drawing, this.#host);
    return { type, props: { ...props, ...turnOf(frame, upsideDown), ...(upsideDown && ({ fFlipV: !frame.flipV } as ArtProps)) } };
  }

  // A shape's number has to be known before it is written if a box before it goes on in it.
  #chainOf(drawing: Drawing): { readonly id: number; readonly props: { readonly hspNext?: number } } | undefined {
    if (drawing.type !== 'shape' || !drawing.textFlow) return undefined;
    if (!this.#chains) {
      this.#chains = new Map();
      const { body, headers } = this.#numbers.document;
      for (const text of [body, ...Object.values(headers)]) {
        for (const { embed } of embedsIn(text)) {
          if (embed.type !== 'drawing') continue;
          for (const inner of drawingsIn((embed as InlineDrawing).drawing)) {
            if (inner.type !== 'shape' || !inner.textFlow) continue;
            const { id, part } = inner.textFlow, known = this.#chains.get(id);
            if (known) known.count = Math.max(known.count, part + 1);
            else this.#chains.set(id, { id: 0, count: part + 1 });
          }
        }
      }
      for (const chain of this.#chains.values()) {
        chain.id = this.#next;
        this.#next += chain.count;
      }
    }
    const { id, part } = drawing.textFlow, chain = this.#chains.get(id);
    return chain && { id: chain.id + part, props: part + 1 < chain.count ? { hspNext: chain.id + part + 1 } : {} };
  }

  // Only a color of its own may be one of the theme's, and not those in the list of a gradient.
  #plainStops({ size, count, data }: ArtArray): ArtArray {
    const plain = data.slice(), view = new DataView(plain.buffer);
    for (let at = 0; at + size <= plain.length; at += size) {
      const value = view.getUint32(at, true), scheme = value >>> 24 === 8 ? this.#schemes[value & 0xffffff] : undefined;
      if (scheme) view.setUint32(at, this.#numbers.colorNumber(scheme), true);
    }
    return { size, count, data: plain };
  }

  #write(props: Readonly<Record<string, unknown>>, link: Hyperlink | undefined, out: Output): void {
    for (const [name, value] of Object.entries(props)) {
      if (value === undefined) continue;
      out.add(`{\\sp{\\sn ${name}}`);
      const scheme = typeof value === 'number' && /Color$/.test(name) && value >>> 24 === 8 ? this.#schemes[value & 0xffffff] : undefined;
      if (scheme) {
        this.#numbers.usesTheme = true;
        out.add(`{\\sv ${this.#numbers.colorNumber(scheme)}}{\\*\\hsv \\${themeWord((scheme as { readonly theme: string }).theme)}\\ctint255\\cshade255}`);
      } else if (/^(pib|fillBlip|lineFillBlip)$/.test(name)) {
        const medium = this.#pictures.get(value as number);
        out.add('{\\sv ');
        if (medium) this.#picture(medium, out);
        out.add('}');
      } else if (value instanceof Uint8Array) {
        out.add('{\\sv {\\*\\svb ');
        out.hex(value);
        out.add('}}');
      } else out.add(`{\\sv ${valueOf(name, name === 'fillShadeColors' ? this.#plainStops(value as ArtArray) : value)}}`);
      out.add('}');
    }
    if (link) {
      const { url, anchor, tooltip } = link;
      out.add(`{\\sp{\\sn pihlShape}{\\sv {\\*\\hl{\\hlfr }{\\hlsrc ${escapeRtf(url ?? '')}}{\\hlloc ${escapeRtf(anchor ?? '')}}}}}${tooltip ? `{\\sp{\\sn wzTooltip}{\\sv ${escapeRtf(tooltip)}}}` : ''}`);
    }
  }

  // Those of bullets, in a table of their own.
  listPictures(ids: readonly string[], out: Output): void {
    out.add('{\\*\\listpicture');
    for (const id of ids) {
      const medium = entryOf(this.#numbers.document.media, id);
      out.add('{\\*\\shppict');
      if (medium) this.#picture(medium, out);
      out.add('}');
    }
    out.add('}\n');
  }

  // ---- the page's background ----

  background({ background, backgroundFill }: Pick<WordDocument, 'background' | 'backgroundFill'>, out: Output): void {
    const color = background && !('auto' in background) ? background : undefined, fill: Fill | undefined = backgroundFill ?? (color && { type: 'solid', color });
    if (!fill) return;
    out.add('{\\*\\background{\\shp{\\*\\shpinst\\shpleft0\\shptop0\\shpright0\\shpbottom0\\shpfhdr0\\shpbxmargin\\shpbymargin\\shpwr0\\shpwrk0\\shpfblwtxt1\\shpz0\\shplid1025');
    this.#write({ shapeType: 1, ...withFirst(fill, color, (one) => fillOf(one, this.#host)), fLine: false, fBackground: true }, undefined, out);
    out.add('}}}');
  }
}

// The color for those who know nothing but a color is the first of a fill, so that has to be the document's.
function withFirst(fill: Fill, color: Color | undefined, propsOf: (fill: Fill) => ArtProps): ArtProps {
  const props = propsOf(fill);
  if (!color) return props;
  const { fillColor } = propsOf({ type: 'solid', color });
  if (fill.type === 'image' || props.fillShadeColors) return { ...props, fillColor };
  if (fill.type !== 'gradient' || props.fillColor === fillColor || props.fillBackColor !== fillColor || props.fillFocus !== WHOLE) return props;
  return { ...props, fillColor, fillBackColor: props.fillColor, fillOpacity: props.fillBackOpacity, fillBackOpacity: props.fillOpacity, fillFocus: 0 };
}
const WHOLE = 100;

// ---- what a file has ----

const WORDS: Readonly<Record<string, string>> = { 'image/png': 'pngblip', 'image/jpeg': 'jpegblip', 'image/x-emf': 'emfblip', 'image/emf': 'emfblip', 'image/x-wmf': 'wmetafile8', 'image/wmf': 'wmetafile8' };
const PLACEABLE = 0x9ac6cdd7, PLACEABLE_HEADER = 22, BITMAP_HEADER = 14;

// The word for a kind of picture, and the picture without the header that it only has as a file. For those there is no word
// for, programs look at the data, as ours does.
function blip({ type, data }: Media): { readonly word: string; readonly content: Uint8Array } {
  const word = entryOf(WORDS, type) ?? 'pngblip';
  if (type === 'image/bmp') return { word: 'dibitmap0', content: isBmp(data) ? data.subarray(BITMAP_HEADER) : data };
  const isPlaceable = word === 'wmetafile8' && data.length > PLACEABLE_HEADER && new DataView(data.buffer, data.byteOffset).getUint32(0, true) === PLACEABLE;
  return { word, content: isPlaceable ? data.subarray(PLACEABLE_HEADER) : data };
}

// A file of Office since 2007 is embedded in a storage that says whose it is.
const CLASSES: readonly (readonly [program: RegExp, clsid: string])[] = [
  [/^Excel\.Sheet\.12/, '00020830-0000-0000-c000-000000000046'], [/^Excel\.SheetMacroEnabled/, '00020832-0000-0000-c000-000000000046'], [/^Word\.Document\.12/, 'f4754c9b-64f5-4b40-8af4-679732ac0607'],
  [/^PowerPoint\.Show\.12/, 'cf4f55f4-8f87-4d47-80bb-5808164bb3f8'], [/^PowerPoint\.Slide\.12/, '048eb43e-2059-422f-95e0-557da96038af'],
];
function packageStorage(program: string, data: Uint8Array): Uint8Array {
  const clsid = CLASSES.find(([name]) => name.test(program))?.[1];
  return writeCfb({ ...(clsid && { clsid }), entries: [['Package', data]] });
}

// ---- where it is ----

const NO_PICTURE = '010009000003' + '0c000000' + '0000' + '03000000' + '0000' + '030000000000'; // a metafile that only ends
const AT_CHARACTER = 3;
const INLINE = '\\shpbxcolumn\\shpbxignore\\shpbypara\\shpbyignore\\shpwr3\\shpwrk0\\shpfblwtxt0\\shpz0';
const FROM_X: Readonly<Partial<Record<AnchorPosition['relativeTo'], string>>> = { margin: 'shpbxmargin', page: 'shpbxpage', column: 'shpbxcolumn' };
const FROM_Y: Readonly<Partial<Record<AnchorPosition['relativeTo'], string>>> = { margin: 'shpbymargin', page: 'shpbypage', paragraph: 'shpbypara' };
// Those that came later: the number of each, of which older programs are told to take no notice.
const LATER_X: Readonly<Partial<Record<AnchorPosition['relativeTo'], number>>> = { margin: 0, page: 1, column: 2, character: 3, leftMargin: 4, rightMargin: 5, insideMargin: 6, outsideMargin: 7 };
const LATER_Y: Readonly<Partial<Record<AnchorPosition['relativeTo'], number>>> = { margin: 0, page: 1, paragraph: 2, line: 3, topMargin: 4, bottomMargin: 5, insideMargin: 6, outsideMargin: 7 };
const AT_X = [, 'left', 'center', 'right', 'inside', 'outside'], AT_Y = [, 'top', 'center', 'bottom', 'inside', 'outside'];
const WRAPS: Readonly<Record<Anchor['wrap'], number>> = { topAndBottom: 1, square: 2, none: 3, tight: 4, through: 5 }, SIDES = ['both', 'left', 'right', 'largest'];

function anchorWords({ x, y, wrap, wrapSide = 'both', behind, z = 0, locked }: Anchor): string {
  return `\\${FROM_X[x.relativeTo] ?? 'shpbxcolumn'}\\shpbxignore\\${FROM_Y[y.relativeTo] ?? 'shpbypara'}\\shpbyignore\\shpwr${WRAPS[wrap]}\\shpwrk${Math.max(0, SIDES.indexOf(wrapSide))}`
    + `\\shpfblwtxt${behind ? 1 : 0}\\shpz${Math.max(0, Math.min(0x7fffffff, z))}${locked ? '\\shplockanchor' : ''}`;
}
// Where one that is aligned stands. That it is has a word of its own, which not every program knows for every drawing.
type Rooms = Readonly<Partial<Record<AnchorPosition['relativeTo'], number>>>;
function roomsOf({ width, height, marginLeft, marginRight, marginTop, marginBottom, gutter = 0, columns }: SectionProps, isInTable: boolean): { readonly x: Rooms; readonly y: Rooms } {
  const text = width - marginLeft - marginRight - gutter, { count = 1, gap = 0, widths } = columns ?? {}, column = widths?.[0]?.width ?? (text - gap * (count - 1)) / count;
  return { x: { page: width, margin: text, ...(!isInTable && { column }) }, y: { page: height, margin: height - Math.abs(marginTop) - Math.abs(marginBottom) } };
}
function placeOf({ relativeTo, offset = 0, align }: AnchorPosition, size: number, rooms: Rooms): number {
  const room = rooms[relativeTo];
  return !align || room === undefined ? offset : align === 'center' ? (room - size) / 2 : /^(?:right|bottom|outside)$/.test(align) ? room - size : 0;
}
const POLYGON = 21600, PERCENT = 1000, SIZES_X = ['margin', 'page', 'leftMargin', 'rightMargin', 'insideMargin', 'outsideMargin'], SIZES_Y = ['margin', 'page', 'topMargin', 'bottomMargin', 'insideMargin', 'outsideMargin'];
function anchorProps({ x, y, behind, overlap, inCell, width, height, wrapPolygon }: Anchor): Record<string, unknown> {
  return {
    ...(x.align && { posh: Math.max(0, AT_X.indexOf(x.align)) }), posrelh: LATER_X[x.relativeTo] ?? 2, ...(y.align && { posv: Math.max(0, AT_Y.indexOf(y.align)) }), posrelv: LATER_Y[y.relativeTo] ?? 2,
    ...(x.percent !== undefined && { pctHorizPos: Math.round(x.percent * PERCENT) }), ...(y.percent !== undefined && { pctVertPos: Math.round(y.percent * PERCENT) }),
    ...(width && { pctHoriz: Math.round(width.percent * PERCENT), sizerelh: Math.max(0, SIZES_X.indexOf(width.relativeTo)) }),
    ...(height && { pctVert: Math.round(height.percent * PERCENT), sizerelv: Math.max(0, SIZES_Y.indexOf(height.relativeTo)) }),
    ...(wrapPolygon && { pWrapPolygonVertices: `8;${wrapPolygon.length};${wrapPolygon.map(([left, top]) => `(${Math.round(left * POLYGON)},${Math.round(top * POLYGON)})`).join(';')}` }),
    ...(behind && { fBehindDocument: true }), ...(overlap === false && { fAllowOverlap: false }), ...(inCell === false && { fLayoutInCell: false }),
  };
}
// Without what is usual: LibreOffice puts one that is aligned elsewhere if it is said.
const USUAL_MARGIN = { left: 9, top: 0, right: 9, bottom: 0 }, NO_MARGIN = { left: 0, top: 0, right: 0, bottom: 0 }, DISTANCES = { left: 'dxWrapDistLeft', top: 'dyWrapDistTop', right: 'dxWrapDistRight', bottom: 'dyWrapDistBottom' } as const;
const marginProps = (margin: InlineDrawing['margin']): Record<string, number> =>
  Object.fromEntries((['left', 'top', 'right', 'bottom'] as const).flatMap((side) => (margin && margin[side] !== USUAL_MARGIN[side] ? [[DISTANCES[side], emu(margin[side])]] : [])));

// The angle counts before a shape is mirrored.
function turnOf({ rotation = 0, flipH = false, flipV = false }: Frame, isUpsideDown = false): ArtProps {
  return rotation ? { rotation: flipH !== (flipV !== isUpsideDown) ? 360 - rotation : rotation } : {};
}
const flips = ({ flipH, flipV }: Frame): Record<string, boolean> => ({ ...(flipH && { fFlipH: true }), ...(flipV && { fFlipV: true }) });

// One that lies on its side is given by the box it had before it was turned by a quarter.
function turnedBox(frame: Frame): Frame {
  const angle = (((frame.rotation ?? 0) % 180) + 180) % 180, { x, y, width, height } = frame;
  return angle >= 45 && angle < 135 ? { x: x + (width - height) / 2, y: y + (height - width) / 2, width: height, height: width } : frame;
}
const rect = (kind: 'rel' | 'group', { x, y, width, height }: Frame): Record<string, number> =>
  ({ [`${kind}Left`]: emu(x), [`${kind}Top`]: emu(y), [`${kind}Right`]: emu(x + width), [`${kind}Bottom`]: emu(y + height) });

// ---- values ----

const isArray = (value: unknown): value is ArtArray => typeof value === 'object' && value !== null && 'count' in value;
const GUIDES = 'pGuides';
function valueOf(name: string, value: unknown): string {
  if (typeof value === 'boolean') return value ? '1' : '0';
  if (typeof value === 'number') return String(Math.round(kindOf(name) === 'fixed' ? value * 65536 : value) | 0);
  if (!isArray(value)) return String(value).split(/\r\n|[\r\n]/).map(escapeRtf).join("\\'0d");
  const { size, count, data } = value, view = new DataView(data.buffer, data.byteOffset, data.length), isShort = size === 2 || name === GUIDES, width = isShort ? 2 : 4, each = size / width;
  const items = Array.from({ length: count }, (_, i) => {
    const numbers = Array.from({ length: each }, (_, k) => { const at = i * size + k * width; return isShort ? view.getUint16(at, true) : view.getInt32(at, true); });
    return each > 1 ? `(${numbers.join(',')})` : String(numbers[0]);
  });
  return [size, count, ...items].join(';');
}
