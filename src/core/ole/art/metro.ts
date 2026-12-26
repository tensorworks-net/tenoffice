// The "metro blob": since 2007 Office puts beside each shape in the old formats what it really is, a small package with
// its DrawingML. Whoever changes the shape without knowing of it has to remove it, so it can be believed.
import type { Drawing } from '../../drawing/model.ts';
import * as charts from '../../chart/chartml/part.ts';
import { MediaReader, type ReadContext } from '../../drawing/ooxml/context.ts';
import { readAlternates, readDrawing, readGraphic } from '../../drawing/ooxml/drawing.ts';
import { readFrameDrawing } from '../../drawing/ooxml/frame.ts';
import { localName } from '../../drawing/ooxml/values.ts';
import type { Media } from '../../document/document.ts';
import { entryOf } from '../../entries.ts';
import { Package } from '../../package/opc.ts';
import { child, elements, parseXml, type XmlElement } from '../../package/xml.ts';
import type { RichText } from '../../text/text.ts';
import type { ArtPictures } from './blips.ts';

const RELATIONSHIP = /^(shapeXml|connectorXml|pictureXml|groupShapeXml|graphicFrameDoc|e2oDoc|inkXml|drawing)$/i;

// The package's own element with what is needed to read it. That of a slide's background is no drawing (p:background).
// Layouts and slides often have the same shape many times, whose package is opened once.
export function openMetro(blob: Uint8Array, pictures: ArtPictures): OpenedPart | undefined {
  const known = OPENED.get(pictures) ?? new Map<string, OpenedPart | undefined>(), key = directoryOf(blob);
  OPENED.set(pictures, known);
  if (key !== undefined && known.has(key)) return known.get(key);
  const opened = openPart(blob, pictures, (file) => file.relationships('').find(({ type }) => RELATIONSHIP.test(type))?.target);
  if (key !== undefined) known.set(key, opened);
  return opened;
}
const OPENED = new WeakMap<ArtPictures, Map<string, OpenedPart | undefined>>();

// The end of a ZIP file, which has the names, the sizes and the checksums of all that is in it.
const END = 22, END_SIGN = 0x06054b50, DIRECTORY_AT = 16;
function directoryOf(blob: Uint8Array): string | undefined {
  if (blob.length < END) return undefined;
  const view = new DataView(blob.buffer, blob.byteOffset + blob.length - END, END), from = view.getUint32(DIRECTORY_AT, true);
  return view.getUint32(0, true) === END_SIGN && from < blob.length - END ? `${blob.length} ${decodeLatin(blob.subarray(from))}` : undefined;
}
const decodeLatin = (data: Uint8Array): string => new TextDecoder('latin1').decode(data);

export interface OpenedPart { readonly root: XmlElement; readonly context: ReadContext }

// The one part that matters of any small package in a binary file: PowerPoint keeps themes and layouts like this too.
export function openPart(blob: Uint8Array, pictures: ArtPictures, find: (file: Package) => string | undefined): OpenedPart | undefined {
  try {
    const file = Package.read(blob), main = find(file), data = main === undefined ? undefined : file.data(main);
    if (main === undefined || !data) return undefined;
    return { root: parseXml(data), context: { package: file, source: main, media: new MetroMedia(file, pictures), charts } };
  } catch {
    return undefined; // the old properties are there as well
  }
}

export function readMetro(blob: Uint8Array, pictures: ArtPictures, textBox?: (content: XmlElement) => RichText, knows?: (root: XmlElement) => boolean): Drawing | undefined {
  const opened = openMetro(blob, pictures);
  try {
    return opened && knows?.(opened.root) !== false ? read(opened.root, { ...opened.context, ...(textBox && { textBox }) }) : undefined;
  } catch {
    return undefined;
  }
}

function read(root: XmlElement, context: ReadContext, depth = 0): Drawing | undefined {
  if (root.name === 'mc:AlternateContent') return readAlternates(root, context)[0];
  if (localName(root) === 'E2oFrame') return readFrameDrawing({ ...root, name: 'p:graphicFrame' }, context); // the same under another name
  // So is a connector, but for what it begins with.
  const found = readDrawing(root.name === 'p:sp' && child(root, 'p:nvCxnSpPr') ? { ...root, name: 'p:cxnSp' } : root, context);
  if (found) return found;
  if (/^(anchor|object|\w+Anchor)$/.test(localName(root)) && depth < 3) { // Excel has the shape in its anchor
    for (const element of elements(root)) {
      const inside = read(element, context, depth + 1);
      if (inside) return inside;
    }
    return undefined;
  }
  // Word has a graphic around it, whose size is not said.
  const graphic = root.name === 'a:graphic' ? root : child(root, 'a:graphic');
  const drawing = graphic && readGraphic(graphic, context, { width: 0, height: 0 });
  if (!drawing) return undefined;
  const { frame: _, ...rest } = drawing;
  return rest as Drawing;
}

// Puts the package's media among the document's.
class MetroMedia extends MediaReader {
  readonly #pictures: ArtPictures;
  readonly #moved = new Map<string, string>();

  constructor(source: Package, pictures: ArtPictures) {
    super(source);
    this.#pictures = pictures;
  }

  override add(part: string): string | undefined {
    const own = super.add(part);
    if (own === undefined) return undefined;
    let id = this.#moved.get(own);
    if (id === undefined) {
      const { name: _, ...medium } = entryOf(this.media, own) as Media;
      id = this.#pictures.put(medium);
      this.#moved.set(own, id);
    }
    return id;
  }
}
