// What the records of a chart cannot say of its looks (colors of the theme, exact widths, effects, how text is without a font of
// its own) stands beside them as DrawingML, for Excel 2007 and later: the opposite of newer.ts. It counts only with a checksum
// over the records that say the same, so it comes when these are written.
import { look, textLook } from '../../../core/chart/chartml/looks.ts';
import type { ChartLook, TextLook } from '../../../core/chart/model.ts';
import type { Media } from '../../../core/document/document.ts';
import { MediaWriter, type WriteContext } from '../../../core/drawing/ooxml/context.ts';
import { bytesOf } from '../../../core/ole/biff/bytes.ts';
import { Records, type RecordWriter } from '../../../core/ole/biff/records.ts';
import { shapeChecksum, textChecksum } from '../../../core/ole/chart/checksums.ts';
import { C, ChartTree, type Node } from '../../../core/ole/chart/records.ts';
import { Package } from '../../../core/package/opc.ts';
import { isElement, writeXml, type XmlNode } from '../../../core/package/xml.ts';
import type { CellFont } from '../../model.ts';
import type { Palette } from '../write/palette.ts';
import { longFuture, type StyleTable } from '../write/styles.ts';

export interface NewerTarget {
  readonly records: RecordWriter;
  readonly styles: StyleTable;
  readonly palette: Palette;
  readonly media: Readonly<Record<string, Media>>;
}

// There is no package around such pieces of XML: a picture they name is only in the records.
function contextOf(media: NewerTarget['media']): WriteContext {
  const nowhere = new Package();
  return { package: nowhere, source: '/', media: new MediaWriter(nowhere, media, '/media') };
}

// Nothing at all stands for what is automatic.
const bytesFor = (element: XmlNode | undefined, name: string): Uint8Array =>
  (element && isElement(element) ? new TextEncoder().encode(writeXml({ ...element, name })) : new Uint8Array());

// The node whose record is at `start`, as far as it is written.
function nodeAt({ out }: RecordWriter, start: number): Node | undefined {
  const tree = new ChartTree();
  for (const all = new Records(out.done, start); all.move();) tree.read(all);
  return tree.root.children[0];
}

// `of` is what has that look, if there are several in a node (AXIS_LOOKS, PLOT_LOOKS, MARKER).
export function writeOwnLook({ records, media }: Pick<NewerTarget, 'records' | 'media'>, start: number, own: ChartLook | undefined, of = 0): void {
  const node = nodeAt(records, start), content = bytesFor(look().write(own ?? {}, contextOf(media))[0], 'a:spPr');
  if (node) longFuture(records, C.ShapePropsStream, bytesOf((out) => out.u16(of).u16(0).u32(shapeChecksum(node, of)).u32(content.length).bytes(content)));
}

// `font` is the one that the records name, and `start` that of a Text or an Axis: how others have their text does not count.
export function writeOwnText({ records, styles, palette, media }: NewerTarget, start: number | undefined, own: TextLook, font: CellFont): void {
  const node = start === undefined ? undefined : nodeAt(records, start), record = styles.fontRecord(font);
  const color = palette.value(new DataView(record.buffer, record.byteOffset).getUint16(4, true));
  const content = bytesFor(textLook().write(own, contextOf(media))[0], 'a:txPr');
  longFuture(records, C.TextPropsStream, bytesOf((out) => out.u32(textChecksum(node, record, color)).u32(content.length).bytes(content)));
}
