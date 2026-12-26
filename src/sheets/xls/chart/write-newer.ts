// What the records of a chart cannot say of its looks (colors of the theme, exact widths, effects, how text is without a font of
// its own) stands beside them as DrawingML, for Excel 2007 and later: the opposite of newer.ts. It counts only with a checksum
// over the records that say the same, so it comes when these are written.
import { look, textLook, writeRich } from '../../../core/chart/chartml/looks.ts';
import type { ChartLook, TextLook } from '../../../core/chart/model.ts';
import type { Media } from '../../../core/document/document.ts';
import { MediaWriter, type WriteContext } from '../../../core/drawing/ooxml/context.ts';
import { bytesOf } from '../../../core/ole/biff/bytes.ts';
import { Records, type RecordWriter } from '../../../core/ole/biff/records.ts';
import { richChecksum, shapeChecksum, textChecksum, type FontLook } from '../../../core/ole/chart/checksums.ts';
import { C, ChartTree, type Node } from '../../../core/ole/chart/records.ts';
import { Package } from '../../../core/package/opc.ts';
import { isElement, textContent, writeXml, type XmlNode } from '../../../core/package/xml.ts';
import type { RichText } from '../../../core/text/text.ts';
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

const fontOf = ({ styles, palette }: NewerTarget) => (number: number): FontLook => {
  const record = styles.fontRecord(number);
  return [record, palette.value(new DataView(record.buffer, record.byteOffset).getUint16(4, true))];
};

// `font` is the one that the records name, and `start` that of a Text or an Axis: how others have their text does not count.
export function writeOwnText(target: NewerTarget, start: number | undefined, own: TextLook, font: CellFont): void {
  const { records, styles, media } = target, node = start === undefined ? undefined : nodeAt(records, start);
  writeText(target, C.TextPropsStream, textChecksum(node, fontOf(target)(styles.font(font))),
    bytesFor(textLook().write(own, contextOf(media))[0], 'a:txPr'));
}

// The same for text that was typed in, which has looks of its own. The text itself is not there but for its length, an x for
// each letter; that has to be the one in the records.
export function writeOwnRich(target: NewerTarget, start: number, text: RichText, own: TextLook, length: number): boolean {
  const node = nodeAt(target.records, start), element = writeRich(text, own, 'a:richFrt', contextOf(target.media));
  if (!node || lengthOf(element) - 1 !== length) return false; // behind the last paragraph there is no break
  writeText(target, C.RichTextStream, richChecksum(node, fontOf(target)), bytesFor(masked(element), 'a:richFrt'));
  return true;
}
const lengthOf = (node: XmlNode): number => (!isElement(node) ? 0 : node.name === 'a:t' ? textContent(node).length
  : node.children.reduce((sum, one) => sum + lengthOf(one), node.name === 'a:br' || node.name === 'a:p' ? 1 : 0));
const masked = (node: XmlNode): XmlNode => (!isElement(node) ? node
  : { ...node, children: node.name === 'a:t' ? ['x'.repeat(textContent(node).length)] : node.children.map(masked) });

const writeText = ({ records }: NewerTarget, type: number, sum: number, content: Uint8Array): void =>
  longFuture(records, type, bytesOf((out) => out.u32(sum).u32(content.length).bytes(content)));
