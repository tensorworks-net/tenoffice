// Pictures, and embedded documents, which are shown by one.
import { entryOf } from '../../core/entries.ts';
import { isBmp } from '../../core/image/dib-header.ts';
import { sniff, naturalSize } from '../../core/image/sniff.ts';
import { readWmfHeader } from '../../core/image/wmf-header.ts';
import type { Drawing, ObjectFrame, Picture } from '../../core/drawing/model.ts';
import { ArtPictures, readSingle, type ArtShape } from '../../core/ole/art/index.ts';
import { bytes, concat, type OleRecord } from '../../core/ole/records.ts';
import { hasStream, isCfb, readCfb, readStream } from '../../core/package/cfb.ts';
import { md5 } from '../../core/package/crypto/hash.ts';
import { withReach } from '../doc/drawings.ts';
import type { InlineDrawing } from '../model.ts';
import type { Mutable } from './codec.ts';
import { capture, captureData, type Destination } from './destination.ts';
import type { Reader } from './reader.ts';
import { hostOf, linkOn, propertiesOf, shapeProperty, type ShapeProperties } from './shapes.ts';
import { ByteBuffer } from './scanner.ts';
import { body } from './text.ts';

// The pictures of shapes are given by a number, in the order in which they come.
export class RtfPictures extends ArtPictures {
  readonly #numbered: string[] = [];

  number(id: string): number { return this.#numbered.push(id); }

  override id(picture: number | Uint8Array | undefined): string | undefined {
    return typeof picture === 'number' ? this.#numbered[picture - 1] : super.id(picture);
  }
}

// ---- pictures ----

interface PictureInfo {
  kind?: 'png' | 'jpeg' | 'emf' | 'wmf' | 'dib' | 'bitmap' | 'pict';
  width?: number;                          // in the picture's own measure
  height?: number;
  goalWidth?: number;                      // in twips
  goalHeight?: number;
  scaleX: number;                          // percent
  scaleY: number;
  left: number;                            // cut off, in twips
  top: number;
  right: number;
  bottom: number;
  bits: number;
  stride: number;
}
const KINDS: Readonly<Record<string, NonNullable<PictureInfo['kind']>>> = {
  pngblip: 'png', jpegblip: 'jpeg', emfblip: 'emf', wmetafile: 'wmf', pmmetafile: 'wmf', dibitmap: 'dib', wbitmap: 'bitmap', macpict: 'pict',
};
const NUMBERS: Readonly<Record<string, Exclude<keyof PictureInfo, 'kind'>>> = {
  picw: 'width', pich: 'height', picwgoal: 'goalWidth', pichgoal: 'goalHeight', picscalex: 'scaleX', picscaley: 'scaleY', piccropl: 'left', piccropt: 'top', piccropr: 'right',
  piccropb: 'bottom', wbmbitspixel: 'bits', wbmwidthbytes: 'stride',
};
const TWIPS_PER_PIXEL = 15, MOST = 1584;   // points: Word's largest page

export function picture(reader: Reader): Destination {
  const info: PictureInfo = { scaleX: 100, scaleY: 100, left: 0, top: 0, right: 0, bottom: 0, bits: 1, stride: 0 }, data = new ByteBuffer(), props: ShapeProperties = {}, { story } = reader.group;
  const at = reader.look, taken = reader.takePicture;
  let isShape = false;
  return {
    data,
    word(name, value) {
      if (entryOf(KINDS, name)) info.kind = entryOf(KINDS, name)!;
      else if (entryOf(NUMBERS, name)) info[entryOf(NUMBERS, name)!] = value ?? 0;
      else if (name === 'picprop') reader.enter({
        word: (inner) => {
          if (inner === 'sp') reader.enter(shapeProperty(reader, props));
          else if (inner === 'defshp') isShape = true;
          else return inner === 'shplid';
          return true;
        },
      });
      else if (name === 'blipuid') reader.enter({ word: () => false });
      else return ['bliptag', 'blipupi', 'picscaled', 'picbmp', 'picbpp', 'wbmplanes'].includes(name);
      return true;
    },
    close() {
      const content = data.take(), rule = ruleOf(props);
      if (rule) {
        const { height, width = 0, ...line } = rule, drawing = drawingOf(undefined, { width, height }, info, props, true, reader);
        if (drawing) story.embed({ type: 'drawing', drawing, rule: line } as InlineDrawing, at);
        return;
      }
      // The room of a shape that stands in the line, for programs that do not know it: right after the shape itself.
      if (isShape && Number(props.fPseudoInline ?? 0) && story.last?.type === 'drawing' && !(story.last as InlineDrawing).anchor) return;
      const media = content.length ? addPicture(content, info, reader) : undefined;
      if (media === undefined && !isShape) return;
      const size = sizeOf(info, content);
      if (taken) {
        if (media !== undefined) taken(media, size);
        return;
      }
      if (reader.group.shapeField?.isFilled) return;
      const drawing = drawingOf(media, size, info, props, isShape, reader);
      if (drawing) story.embed(withReach({ type: 'drawing', drawing: reader.object?.wrap(drawing) ?? drawing }, reader.theme), at);
    },
  };
}

// A line across the column. What the file has as its picture is that line for programs that do not know of any.
const ALIGN_RULE = ['left', 'center', 'right'] as const, ALL = 1000;
function ruleOf({ fHorizRule, shapeType, alignHR, pctHR = ALL, dxHeightHR, dxWidthHR }: ShapeProperties): (NonNullable<InlineDrawing['rule']> & Partial<Size> & Pick<Size, 'height'>) | undefined {
  if (!Number(fHorizRule ?? 0) || Number(shapeType) !== 1) return undefined;
  const share = Number(pctHR), width = Number(dxWidthHR ?? 0) / 20;
  return { align: ALIGN_RULE[Number(alignHR ?? 0)] ?? 'center', height: Number(dxHeightHR ?? 30) / 20, ...(share > 0 ? share < ALL && { percent: share / ALL } : width && { width }) };
}

interface Size { readonly width: number; readonly height: number }

// As large as it would be with nothing cut off, in points before scaling.
function goalOf({ kind, width = 0, height = 0, goalWidth, goalHeight }: PictureInfo, content: Uint8Array): Size {
  if (goalWidth && goalHeight) return { width: goalWidth / 20, height: goalHeight / 20 };
  // Metafiles are measured in hundredths of a millimeter. Others in pixels, but they know themselves how large they are: \\picw may be
  // the size after \\picscalex, as in the files of Westlaw.
  const isMetafile = kind === 'wmf' || kind === 'emf', found = sniff(content), own = found && naturalSize(found);
  const points = (given: number, natural = 0): number => (isMetafile && given ? (given * 72) / 2540 : natural || (given * TWIPS_PER_PIXEL) / 20);
  return { width: goalWidth ? goalWidth / 20 : points(width, own?.width), height: goalHeight ? goalHeight / 20 : points(height, own?.height) };
}
function sizeOf(info: PictureInfo, content: Uint8Array): Size {
  // More may be cut off than there is, where the scale is less than nothing as well.
  const goal = goalOf(info, content), side = (length: number, cut: number, scale: number): number => Math.min(MOST, Math.abs((length - cut / 20) * (scale || 100)) / 100);
  return { width: side(goal.width, info.left + info.right, info.scaleX), height: side(goal.height, info.top + info.bottom, info.scaleY) };
}

function drawingOf(media: string | undefined, { width, height }: Size, info: PictureInfo, props: ShapeProperties, isShape: boolean, reader: Reader): Drawing | undefined {
  const { left, top, right, bottom, goalWidth = 0, goalHeight = 0 } = info, id = reader.nextDrawing(), frame = { x: 0, y: 0, width, height };
  const crop = { left: left / goalWidth || 0, top: top / goalHeight || 0, right: right / goalWidth || 0, bottom: bottom / goalHeight || 0 };
  // Nothing is left of a picture that is cut by more than it has, so that cannot have been meant.
  const cropped = Object.values(crop).some(Boolean) && crop.left + crop.right < 1 && crop.top + crop.bottom < 1 && { crop };
  if (!Object.keys(props).length || !(media || isShape)) return { type: 'picture', id, frame, image: { type: 'image', ...(media !== undefined && { media }), ...cropped } };
  const { type, flags, art } = propertiesOf(props), isPicture = !isShape || type === 75, opens = linkOn(props), link = opens && { link: opens };
  const shape: ArtShape = { id: 0, type: isPicture ? 75 : type, flags, props: !isPicture || media === undefined ? art : { ...art, pib: reader.pictures.number(media) }, host: [], at: 0 };
  const drawing = readSingle(shape, { ...hostOf(reader), box: () => ({ ...frame, isOwn: true }) });
  if (drawing?.type !== 'picture') return drawing && { ...drawing, id, ...link } as Drawing;
  // Nothing behind it and no line around it is what a picture has anyway.
  const { fill, line, ...rest } = drawing;
  return { ...rest, id, ...link, ...(fill && fill.type !== 'none' && { fill }), ...(line && line.fill?.type !== 'none' && { line }), ...(cropped && { image: { ...drawing.image, ...cropped } }) };
}

// ---- their data ----

const record = (type: number, instance: number, data: Uint8Array): OleRecord => ({ type, instance, version: 0, data, at: 0 });
const dib = (content: Uint8Array): OleRecord => record(0xf01f, 0x7a8, concat([md5(content), Uint8Array.of(0xff), content]));

function addPicture(content: Uint8Array<ArrayBuffer>, info: PictureInfo, reader: Reader): string | undefined {
  // What it really is counts for more than what it is said to be.
  const found = sniff(content), { pictures } = reader;
  if (found && found.type !== 'image/x-wmf' && found.type !== 'image/bmp') return pictures.put({ type: found.type, data: content });
  // A bitmap with the head of a file, or without one.
  if (found?.type === 'image/bmp') return isBmp(content) ? pictures.put({ type: found.type, data: content }) : pictures.add(dib(content));
  switch (info.kind) {
    case 'wmf': return pictures.add(metafile(content, info));
    case 'dib': return pictures.add(dib(content));
    case 'bitmap': return pictures.add(dib(bitmap(content, info)));
    case 'pict': return pictures.put({ type: 'image/x-pict', data: concat([new Uint8Array(content.subarray(0, 512).every((byte) => byte === 0) ? 0 : 512), content]) });
    case undefined: return found && pictures.put({ type: found.type, data: content });
    default:
      reader.warn('A picture is damaged');
      return undefined;
  }
}

// With its size, which the file has in words, where a metafile can have it. One that does not say what its coordinates run over
// is as large as what it draws, in units of its own.
function metafile(content: Uint8Array, info: PictureInfo): OleRecord {
  const { width, height } = goalOf(info, new Uint8Array()), [across, down] = readWmfHeader(content) ? [Math.round(width * 20) || 1440, Math.round(height * 20) || 1440] : [0, 0];
  const head = bytes('i4', content.length, 0, 0, across, down, across * 635, down * 635, content.length);
  return record(0xf01b, 0x216, concat([md5(content), head, Uint8Array.of(0xfe, 0xfe), content]));
}

// Pixels as a screen has them: from the top, in rows of an even number of bytes. In a file they are from the bottom, in
// rows that can be divided by four.
function bitmap(content: Uint8Array, { width = 0, height = 0, bits, stride }: PictureInfo): Uint8Array {
  const row = stride || Math.ceil((width * bits) / 16) * 2, full = Math.ceil((width * bits) / 32) * 4, rows = Math.min(height, Math.floor(content.length / Math.max(1, row)));
  const pixels = new Uint8Array(full * rows);
  for (let y = 0; y < rows; y++) pixels.set(content.subarray(y * row, y * row + Math.min(row, full)), (rows - 1 - y) * full);
  const palette = bits === 1 ? bytes('u4', 0, 0xffffff) : bits <= 8 ? bytes('u4', ...Array.from({ length: 1 << bits }, (_, i) => Math.round((i * 255) / ((1 << bits) - 1)) * 0x010101)) : new Uint8Array();
  return concat([bytes('u4 i4 i4 u2 u2 u4 u4 u4 u4 u4 u4', 40, width, rows, 1, bits, 0, pixels.length, 0, 0, 0, 0), palette, pixels]);
}

// ---- embedded documents ----

export interface ObjectHere {
  readonly wrap: (drawing: Drawing) => Drawing;
}

export function objectGroup(reader: Reader): Destination {
  const object: Mutable<Pick<ObjectFrame, 'program' | 'url' | 'icon'>> = {}, outer = reader.object;
  let media: string | undefined, isUsed = false, link = false;
  reader.object = {
    // Its picture is the first one in what it is shown as.
    wrap(drawing) {
      if (isUsed || drawing.type !== 'picture' || (media === undefined && object.url === undefined)) return drawing;
      isUsed = true;
      const { id, frame, image, name, description, line } = drawing as Picture;
      return {
        type: 'object', id, ...(name && { name }), ...(description && { description }), ...(frame && { frame }), ...object, ...(media !== undefined && { data: media }), image, ...(line && { look: { line } }),
      } as ObjectFrame;
    },
  };
  return {
    word(name) {
      switch (name) {
        case 'objlink': case 'objautlink': link = true; break;
        case 'objclass': reader.enter(capture((text) => { if (text.trim()) object.program = text.trim(); })); break;
        case 'objdata': reader.enter(captureData((data) => {
          const read = readOle(data);
          if (!read) return;
          if (read.program) object.program ??= read.program;
          if (link || read.isLink) { if (read.topic) object.url = read.topic; } else if (read.data?.length) media = reader.pictures.put(mediumOf(read.data, object.program), 'object');
        })); break;
        case 'result': reader.enter({ ...body(reader), close: () => {} }); break;
        default: return name.startsWith('obj') || name.startsWith('rslt') || name === 'linkself';
      }
      return true;
    },
    close() { reader.object = outer; },
  };
}

// An object as Windows' clipboard had it before there were storages (MS-OLEDS 2.2.4, 2.2.5).
interface OldObject { readonly program?: string; readonly topic?: string; readonly isLink: boolean; readonly data?: Uint8Array<ArrayBuffer> }
const EMBEDDED = 2, LINKED = 1;

export function readOle(data: Uint8Array<ArrayBuffer>): OldObject | undefined {
  if (isCfb(data)) return { isLink: false, data };
  const view = new DataView(data.buffer, data.byteOffset, data.length);
  let at = 4;
  const u32 = (): number => { const value = at + 4 <= data.length ? view.getUint32(at, true) : 0; at += 4; return value; };
  const text = (): string => { const length = u32(), found = data.subarray(at, at + length); at += length; return new TextDecoder('windows-1252').decode(found).replace(/\0.*$/s, ''); };
  const kind = u32();
  if (kind !== EMBEDDED && kind !== LINKED) return undefined;
  const program = text(), topic = text();
  text();
  if (kind === LINKED) return { program, topic, isLink: true };
  const length = u32();
  return { program, topic, isLink: false, data: data.slice(at, at + length) };
}

// One that is embedded, with its data, or linked to a file.
export function writeOle(program: string, data: Uint8Array | undefined, url = ''): Uint8Array<ArrayBuffer> {
  const text = (value: string): Uint8Array => { const codes = value ? Uint8Array.from(`${value}\0`, (letter) => letter.charCodeAt(0)) : new Uint8Array(); return concat([bytes('u4', codes.length), codes]); };
  return concat([bytes('u4', 0x501, data ? EMBEDDED : LINKED), text(program), text(url), text(''), data ? concat([bytes('u4', data.length), data]) : bytes('u4', 0, 0, 0)]);
}

const OLE_OBJECT = 'application/vnd.openxmlformats-officedocument.oleObject';
const PACKAGES: Readonly<Record<string, string>> = {
  'Excel.Sheet': 'spreadsheetml.sheet', 'Word.Document': 'wordprocessingml.document', 'PowerPoint.Show': 'presentationml.presentation', 'PowerPoint.Slide': 'presentationml.slide',
};
// A file of Office since 2007 is taken out of the storage it is in.
function mediumOf(data: Uint8Array<ArrayBuffer>, program = ''): { readonly type: string; readonly data: Uint8Array<ArrayBuffer> } {
  if (isCfb(data)) {
    try {
      const file = readCfb(data), inner = hasStream(file, 'Package') ? readStream(file, 'Package') : undefined, kind = Object.keys(PACKAGES).find((name) => program.startsWith(name));
      if (inner) return { type: `application/vnd.openxmlformats-officedocument.${kind ? entryOf(PACKAGES, kind) : 'package'}`, data: inner };
    } catch { /* kept as it is */ }
  }
  return { type: OLE_OBJECT, data };
}
