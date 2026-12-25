import { expect, test } from 'vitest';
import { MediaReader } from '../../core/drawing/ooxml/context.ts';
import { ShapeIds } from '../../core/drawing/ooxml/ids.ts';
import { namespaces } from '../../core/package/namespaces.ts';
import { Package } from '../../core/package/opc.ts';
import { parseXml } from '../../core/package/xml.ts';
import { readSheetDrawings } from './drawings.ts';

function read(transform: string) {
  const pack = new Package();
  const root = parseXml(`<xdr:wsDr xmlns:xdr="${namespaces['xdr']}" xmlns:a="${namespaces['a']}"><xdr:twoCellAnchor>
    <xdr:from><xdr:col>1</xdr:col><xdr:colOff>0</xdr:colOff><xdr:row>1</xdr:row><xdr:rowOff>0</xdr:rowOff></xdr:from>
    <xdr:to><xdr:col>3</xdr:col><xdr:colOff>0</xdr:colOff><xdr:row>4</xdr:row><xdr:rowOff>0</xdr:rowOff></xdr:to>
    <xdr:sp><xdr:nvSpPr><xdr:cNvPr id="2" name="Shape"/><xdr:cNvSpPr/></xdr:nvSpPr><xdr:spPr>${transform}<a:prstGeom prst="chevron"/></xdr:spPr></xdr:sp>
    <xdr:clientData/></xdr:twoCellAnchor></xdr:wsDr>`);
  const [one] = readSheetDrawings(
    root,
    { package: pack, source: '/xl/drawings/drawing1.xml', media: new MediaReader(pack), ids: new ShapeIds(root) },
    new Map(),
  );
  return one?.drawing.frame;
}

test('the anchor says how large a shape is, so one without a size can still be turned', () => {
  const nothing = '<a:off x="0" y="0"/><a:ext cx="0" cy="0"/>';
  expect(read(`<a:xfrm rot="1800000">${nothing}</a:xfrm>`)).toMatchObject({ rotation: 30 });
  expect(read(`<a:xfrm flipH="1">${nothing}</a:xfrm>`)).toMatchObject({ flipH: true });
  expect(read(`<a:xfrm>${nothing}</a:xfrm>`)).toBeUndefined();
});
