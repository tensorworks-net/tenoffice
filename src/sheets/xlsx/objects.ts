// An Excel OLE object is listed on the worksheet. Its picture lives in
// the same VML as comments and form controls, as in Excel 2007.
import type { ObjectFrame } from '../../core/drawing/model.ts';
import { forOffice } from '../../core/drawing/object-charts.ts';
import { relateMedia, type WriteContext } from '../../core/drawing/ooxml/context.ts';
import { objectRelationship } from '../../core/drawing/ooxml/frame.ts';
import { attribute, child, elements, xml, type XmlElement } from '../../core/package/xml.ts';
import type { CellFont, Sheet, SheetDrawing } from '../model.ts';
import { sheetAxes } from '../xls/read/axes.ts';
import { writeAnchor } from './comments.ts';
import { pictureType } from './header-pictures.ts';

export type AddLink = (target: string, program: string) => number;

// The item's name is one apostrophe. In the sheet formula the name is
// quoted, and the apostrophe in it doubled. Never open the linked file.
export const externalObject = (program: string, id: string): XmlElement =>
  xml('x:externalLink', null, xml('x:oleLink', { 'r:id': id, progId: program },
    xml('x:oleItems', null, xml('x:oleItem', { name: "'", preferPic: true }))));

export function writeObjects(
  drawings: readonly SheetDrawing[], vml: XmlElement | undefined, sheet: Sheet, number: number, normal: CellFont | undefined,
  context: WriteContext, picture: (id: string) => string | undefined, link: AddLink,
) {
  const listed: XmlElement[] = [], images: XmlElement[] = [], drawn: SheetDrawing[] = [];
  const old = [...elements(vml)], used = new Set(old.flatMap((shape) => [attribute(shape, 'id'), attribute(shape, 'o:spid')]));
  const block = Number(attribute(child(vml, 'o:shapelayout', 'o:idmap'), 'data')?.split(',')[0]) || number;
  let next = block * 1024;
  const axes = sheetAxes(sheet.grid, sheet.defaults, normal);
  const add = (item: SheetDrawing, object: ObjectFrame): boolean => {
    const data = object.data && context.media.add(object.data);
    if (!data && !object.url) return false;
    const program = object.program || 'Package';
    const source = data ? { 'r:id': context.package.relate(context.source, objectRelationship(context.package.type(data)), data) }
      : { link: `[${link(object.url!, program)}]!''''`, oleUpdate: 'OLEUPDATE_ONCALL' };
    do next++; while (used.has(`_x0000_s${next}`));
    const id = `_x0000_s${next}`, image = object.image?.media ?? item.image?.media;
    listed.push(xml('x:oleObject', { progId: program, dvAspect: object.icon ? 'DVASPECT_ICON' : undefined, shapeId: next, ...source }));
    const { anchor, move = 'to' in anchor ? 'twoCell' : 'from' in anchor ? 'oneCell' : 'absolute' } = item;
    const { x, y } = 'from' in anchor ? axes.place(anchor.from) : anchor;
    const from = 'from' in anchor ? anchor.from : axes.find(x, y);
    const to = 'to' in anchor ? anchor.to : axes.find(x + anchor.width, y + anchor.height), end = axes.place(to);
    const style = `position:absolute;margin-left:${x}pt;margin-top:${y}pt;width:${Math.max(0, end.x - x)}pt;height:${Math.max(0, end.y - y)}pt;z-index:${listed.length}`;
    images.push(xml('v:shape', {
      id: object.name || id, 'o:spid': object.name ? id : undefined, type: '#_x0000_t75', style, alt: object.description,
    },
      xml('v:imagedata', { 'o:relid': image ? picture(image) : undefined, 'o:title': '' }),
      xml('xvml:ClientData', { ObjectType: 'Pict' },
        move === 'absolute' && xml('xvml:MoveWithCells'), move !== 'twoCell' && xml('xvml:SizeWithCells'),
        xml('xvml:Anchor', null, writeAnchor({ from, to }, 0, 0)), item.printed === false && xml('xvml:PrintObject', null, 'False'),
        xml('xvml:CF', null, 'Pict'), xml('xvml:AutoPict'))));
    return true;
  };
  for (const item of drawings) {
    const drawing = item.drawing.type === 'object' ? forOffice(item.drawing) : item.drawing;
    if (drawing.type !== 'object' || !add(item, drawing)) drawn.push(item);
  }
  return {
    drawn, listed,
    vml: images.length ? xml('xml', vml?.attributes, old, !used.has('_x0000_t75') && pictureType(), images) : vml,
  };
}

// Existing objects can have separate representations for different Excel versions.
export function appendObjects(sheet: XmlElement, added: readonly XmlElement[]): XmlElement {
  if (!added.length) return sheet;
  const before = child(sheet, 'x:oleObjects');
  const combined = xml('x:oleObjects', before?.attributes, before?.children, added);
  return { ...sheet, children: [...sheet.children.filter((node) => node !== before), combined] };
}
