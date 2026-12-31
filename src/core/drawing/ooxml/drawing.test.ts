// Whole drawings, in the words of each kind of file: what is read is written the same.
import { describe, expect, test } from 'vitest';
import { Package } from '../../package/opc.ts';
import { namespaces } from '../../package/namespaces.ts';
import { child, parseXml, serialize, type XmlElement } from '../../package/xml.ts';
import type { Drawing, Group } from '../model.ts';
import { MediaReader, MediaWriter, readTarget, type ReadContext, type WriteContext } from './context.ts';
import { readColor } from './color.ts';
import { withTextColors } from './diagram-text.ts';
import { readDrawing, readDrawings, readGraphic, writeDrawing, writeGraphic, type Vocabulary } from './drawing.ts';
import { ShapeIds, ShapeNumbers } from './ids.ts';
import { readTableStyles, writeTableStyles } from './table.ts';
import { readColorMap, readTheme, writeColorMap, writeTheme } from './theme.ts';

const PART = '/ppt/slides/slide1.xml';
const PREFIXES = ['a', 'a14', 'p', 'p14', 'xdr', 'wps', 'wpg', 'wp', 'pic', 'wpc', 'w14', 'mc', 'r', 'm', 'c', 'dgm', 'dsp', 'w'];
const declared = PREFIXES.map((prefix) => `xmlns:${prefix}="${namespaces[prefix]}"`).join(' ');
const element = (xml: string): XmlElement => parseXml(xml.replace(/^<([\w:]+)/, `<$1 ${declared}`));

const idsOf = (drawing: Drawing): string[] => [drawing.id, ...(drawing.type === 'group' ? drawing.children.flatMap(idsOf) : [])];

function open(relate?: (pack: Package) => void) {
  const pack = new Package(), written = new Package();
  relate?.(pack);
  const media = new MediaReader(pack);
  const read = (root: XmlElement): ReadContext => ({ package: pack, source: PART, media, ids: new ShapeIds(root) });
  const write = (drawings: readonly Drawing[]): WriteContext =>
    ({ package: written, source: PART, media: new MediaWriter(written, media.media, '/ppt'), ids: new ShapeNumbers(drawings.flatMap(idsOf)) });
  return { read, write, written };
}

function same(xml: string, words: Vocabulary, relate?: (pack: Package) => void): Drawing {
  const root = element(`<x>${xml}</x>`), { read, write } = open(relate);
  const drawings = readDrawings(root, read(root));
  expect(drawings.map((drawing) => serialize(writeDrawing(drawing, words, write(drawings)))).join('')).toBe(xml);
  return drawings[0]!;
}

const LOOK = '<a:xfrm><a:off x="12700" y="25400"/><a:ext cx="127000" cy="254000"/></a:xfrm><a:prstGeom prst="rect"><a:avLst/></a:prstGeom>';
const image = (pack: Package): void => {
  pack.set('/ppt/media/image1.png', 'image/png', new Uint8Array([1, 2, 3]));
  pack.relate(PART, 'image', '/ppt/media/image1.png');
};

describe('drawings come back as they were', () => {
  test('a placeholder on a slide', () => {
    expect(same('<p:sp><p:nvSpPr><p:cNvPr id="2" name="Title 1"/><p:cNvSpPr><a:spLocks noGrp="1"/></p:cNvSpPr><p:nvPr><p:ph type="title"/></p:nvPr></p:nvSpPr><p:spPr/>'
      + '<p:txBody><a:bodyPr/><a:lstStyle/><a:p><a:r><a:t>Hi</a:t></a:r></a:p></p:txBody></p:sp>', 'p'))
      .toMatchObject({ type: 'shape', id: '2', name: 'Title 1', locks: ['group'], placeholder: { type: 'title' } });
  });

  test('a shape in a sheet, with text from a cell', () => {
    expect(same(`<xdr:sp textlink="Sheet1!$A$1"><xdr:nvSpPr><xdr:cNvPr id="3" name="Box" descr="A box"/><xdr:cNvSpPr txBox="1"/></xdr:nvSpPr><xdr:spPr>${LOOK}</xdr:spPr></xdr:sp>`, 'xdr'))
      .toMatchObject({ formula: 'Sheet1!$A$1', textBox: true, frame: { x: 1, y: 2, width: 10, height: 20 } });
  });

  test('a connector knows its shapes by their new numbers', () => {
    const connector = (id: number, to: number): string => `<p:cxnSp><p:nvCxnSpPr><p:cNvPr id="${id}" name="C"/><p:cNvCxnSpPr><a:stCxn id="${to}" idx="1"/></p:cNvCxnSpPr><p:nvPr/></p:nvCxnSpPr><p:spPr>${LOOK}</p:spPr></p:cxnSp>`;
    const root = element(`<x>${connector(4, 9)}</x>`), { read, write } = open();
    const [drawing] = readDrawings(root, read(root));
    expect(drawing).toMatchObject({ connector: { start: { shape: '9', site: 1 } } });
    const taken = write([]);
    (taken.ids as ShapeNumbers).write('other');
    expect(serialize(writeDrawing(drawing!, 'p', taken))).toContain('<p:cNvPr id="3" name="C"/><p:cNvCxnSpPr><a:stCxn id="2" idx="1"/>');
  });

  test('a group, with its own coordinates', () => {
    const inner = `<p:sp><p:nvSpPr><p:cNvPr id="6" name="In"/><p:cNvSpPr/><p:nvPr/></p:nvSpPr><p:spPr>${LOOK}</p:spPr></p:sp>`;
    expect(same('<p:grpSp><p:nvGrpSpPr><p:cNvPr id="5" name="Group"/><p:cNvGrpSpPr/><p:nvPr/></p:nvGrpSpPr><p:grpSpPr><a:xfrm rot="5400000" flipH="1"><a:off x="0" y="0"/>'
      + `<a:ext cx="25400" cy="25400"/><a:chOff x="12700" y="0"/><a:chExt cx="127000" cy="127000"/></a:xfrm><a:scene3d><a:camera prst="isometricTopUp"/><a:lightRig rig="threePt" dir="t"/></a:scene3d></p:grpSpPr>${inner}</p:grpSp>`, 'p'))
      .toMatchObject({ type: 'group', frame: { rotation: 90, flipH: true, width: 2 }, inner: { x: 1, width: 10 }, children: [{ id: '6' }] });
  });

  test('a picture with a video', () => {
    const picture = same('<p:pic><p:nvPicPr><p:cNvPr id="7" name="Film"/><p:cNvPicPr><a:picLocks noChangeAspect="1"/></p:cNvPicPr><p:nvPr><a:videoFile r:link="rId2"/>'
      + '<p:extLst><p:ext uri="{DAA4B4D4-6D71-4841-9C94-3DE7FCFB9230}"><p14:media r:embed="rId1"><p14:trim st="1500"/>'
      + '<p14:extLst><p:ext uri="{3AFAAA56-56D3-431D-BCD4-E75A35582382}"><p16r3:tracksInfo displayLoc="media"><p16r3:trackLst><p16r3:track id="{7D80}" label="caption" r:embed="rId3"/></p16r3:trackLst></p16r3:tracksInfo></p:ext></p14:extLst></p14:media></p:ext></p:extLst></p:nvPr></p:nvPicPr>'
      + `<p:blipFill><a:blip r:embed="rId4"/><a:stretch><a:fillRect/></a:stretch></p:blipFill><p:spPr>${LOOK}</p:spPr></p:pic>`, 'p', (pack) => {
      pack.set('/ppt/media/film.mp4', 'video/mp4', new Uint8Array([4]));
      pack.relate(PART, 'media', '/ppt/media/film.mp4', { uri: 'http://schemas.microsoft.com/office/2007/relationships/media' });
      pack.relate(PART, 'video', '/ppt/media/film.mp4');
      pack.set('/ppt/media/track1.vtt', 'text/vtt', 'WEBVTT');
      pack.relate(PART, 'track', '/ppt/media/track1.vtt', { uri: 'http://schemas.microsoft.com/office/2017/04/relationships/track' });
      image(pack);
    });
    expect(picture).toMatchObject({ type: 'picture', media: { kind: 'video', start: 1.5 } });
  });

  test('a film that is elsewhere has a beginning too', () => {
    const picture = same('<p:pic><p:nvPicPr><p:cNvPr id="7" name="Film"/><p:cNvPicPr/><p:nvPr><a:videoFile r:link="rId2"/>'
      + '<p:extLst><p:ext uri="{DAA4B4D4-6D71-4841-9C94-3DE7FCFB9230}"><p14:media r:link="rId1"><p14:trim st="1500"/></p14:media></p:ext></p:extLst></p:nvPr></p:nvPicPr>'
      + `<p:blipFill><a:blip r:embed="rId3"/><a:stretch><a:fillRect/></a:stretch></p:blipFill><p:spPr>${LOOK}</p:spPr></p:pic>`, 'p', (pack) => {
      pack.relate(PART, 'media', 'file:///C:/film.mp4', { external: true, uri: 'http://schemas.microsoft.com/office/2007/relationships/media' });
      pack.relate(PART, 'video', 'file:///C:/film.mp4', { external: true });
      image(pack);
    });
    expect(picture).toMatchObject({ type: 'picture', media: { kind: 'video', url: 'file:///C:/film.mp4', start: 1.5 } });
  });

  test('an old film is a video and nothing beside it, for only one is allowed', () => {
    const root = element('<x><p:pic><p:nvPicPr><p:cNvPr id="7" name="Film"/><p:cNvPicPr/><p:nvPr><a:quickTimeFile r:link="rId1"/></p:nvPr></p:nvPicPr><p:blipFill/><p:spPr/></p:pic></x>');
    const { read, write } = open((pack) => { pack.set('/ppt/media/film.mov', 'video/quicktime', new Uint8Array([4])); pack.relate(PART, 'video', '/ppt/media/film.mov'); });
    const drawings = readDrawings(root, read(root));
    expect(drawings[0]).toMatchObject({ media: { kind: 'video' } });
    expect(serialize(writeDrawing(drawings[0]!, 'p', write(drawings))).match(/<a:\w+File/g)).toEqual(['<a:videoFile']);
  });

  test('ink, whose picture is larger by the width of the pen', () => {
    const ink = same('<mc:AlternateContent><mc:Choice Requires="p14"><p:contentPart r:id="rId1"><p14:nvContentPartPr><p14:cNvPr id="2" name="Ink"/><p14:cNvContentPartPr/><p14:nvPr/></p14:nvContentPartPr>'
      + '<p14:xfrm><a:off x="127000" y="127000"/><a:ext cx="1270000" cy="127000"/></p14:xfrm></p:contentPart></mc:Choice><mc:Fallback>'
      + '<p:pic><p:nvPicPr><p:cNvPr id="2" name="Ink"/><p:cNvPicPr/><p:nvPr/></p:nvPicPr><p:blipFill><a:blip r:embed="rId2"/><a:stretch><a:fillRect/></a:stretch></p:blipFill>'
      + '<p:spPr><a:xfrm><a:off x="0" y="63500"/><a:ext cx="1524000" cy="254000"/></a:xfrm><a:prstGeom prst="rect"><a:avLst/></a:prstGeom></p:spPr></p:pic></mc:Fallback></mc:AlternateContent>', 'p', (pack) => {
      pack.set('/ppt/ink/ink1.xml', 'application/inkml+xml', '<ink/>');
      pack.relate(PART, 'customXml', '/ppt/ink/ink1.xml');
      image(pack);
    });
    expect(ink).toMatchObject({ type: 'ink', frame: { x: 10, width: 100 }, image: { stretch: { left: -0.1, top: -0.5, right: expect.closeTo(-0.1), bottom: -0.5 } } });
  });

  test('a shape with depth and an extension, in their order', () => {
    same(`<p:sp><p:nvSpPr><p:cNvPr id="3" name="Deep"/><p:cNvSpPr/><p:nvPr/></p:nvSpPr><p:spPr>${LOOK}<a:scene3d><a:camera prst="orthographicFront"/><a:lightRig rig="threePt" dir="t"/></a:scene3d>`
      + '<a:sp3d prstMaterial="plastic"/><a:extLst><a:ext uri="{909E8E84-426E-40DD-AFC4-6F175D3DCCD1}"><a14:hiddenFill><a:noFill/></a14:hiddenFill></a:ext></a:extLst></p:spPr></p:sp>', 'p');
  });

  test('math in a table, too, has one without it for older versions', () => {
    const frame = (text: string): string => '<p:graphicFrame><p:nvGraphicFramePr><p:cNvPr id="4" name="T"/><p:cNvGraphicFramePr/><p:nvPr/></p:nvGraphicFramePr><p:xfrm><a:off x="0" y="0"/><a:ext cx="12700" cy="12700"/></p:xfrm>'
      + '<a:graphic><a:graphicData uri="http://schemas.openxmlformats.org/drawingml/2006/table"><a:tbl><a:tblPr/><a:tblGrid><a:gridCol w="12700"/></a:tblGrid>'
      + `<a:tr h="12700"><a:tc><a:txBody><a:bodyPr/><a:lstStyle/>${text}</a:txBody><a:tcPr/></a:tc></a:tr></a:tbl></a:graphicData></a:graphic></p:graphicFrame>`;
    const root = element(`<x>${frame('<a:p><a14:m><m:oMath><m:r><m:t>x</m:t></m:r></m:oMath></a14:m></a:p>')}</x>`), { read, write } = open(), [table] = readDrawings(root, read(root));
    const alternate = writeDrawing(table!, 'p', write([table!]));
    expect(alternate.name).toBe('mc:AlternateContent');
    expect(serialize(child(alternate, 'mc:Choice')!)).toContain('<a14:m>');
    expect(serialize(child(alternate, 'mc:Fallback')!)).toMatch(/<a:tbl>(?!.*a14:m)/);
  });

  test('math has a shape without it for older versions', () => {
    const shape = (text: string): string => '<p:sp><p:nvSpPr><p:cNvPr id="8" name="M"/><p:cNvSpPr/><p:nvPr/></p:nvSpPr><p:spPr/>'
      + `<p:txBody><a:bodyPr/><a:lstStyle/>${text}</p:txBody></p:sp>`;
    const math = '<a:p><a14:m><m:oMath><m:r><m:t>x</m:t></m:r></m:oMath></a14:m></a:p>';
    same(`<mc:AlternateContent><mc:Choice Requires="a14">${shape(math)}</mc:Choice><mc:Fallback>${shape('<a:p/>')}</mc:Fallback></mc:AlternateContent>`, 'p');
  });
});

test('of alternates the first that is understood is read, else the fallback', () => {
  const shape = (id: number): string => `<p:sp><p:nvSpPr><p:cNvPr id="${id}" name=""/><p:cNvSpPr/><p:nvPr/></p:nvSpPr><p:spPr/></p:sp>`;
  const read = (requires: string): string[] => {
    const root = element(`<x><mc:AlternateContent><mc:Choice Requires="${requires}">${shape(1)}</mc:Choice><mc:Fallback>${shape(2)}</mc:Fallback></mc:AlternateContent></x>`);
    return readDrawings(root, open().read(root)).map(({ id }) => id);
  };
  expect([read('p14'), read('p14 unknown')]).toEqual([['1'], ['2']]);
});

test('a picture that has its file in two versions is the one that everybody can show', () => {
  const fill = (id: string): string => `<p:blipFill><a:blip r:embed="${id}"/></p:blipFill>`;
  const root = element(`<x><p:pic><p:nvPicPr><p:cNvPr id="7" name="A PDF"/><p:cNvPicPr/><p:nvPr/></p:nvPicPr><mc:AlternateContent><mc:Choice Requires="ma">${fill('rId9')}</mc:Choice><mc:Fallback>${fill('rId1')}</mc:Fallback></mc:AlternateContent><p:spPr>${LOOK}</p:spPr></p:pic></x>`);
  const { read } = open(image), [picture] = readDrawings(root, read(root));
  expect(picture).toMatchObject({ type: 'picture', image: { media: expect.any(String) } });
  expect(picture).not.toHaveProperty('extra');
});

test('an object of an unknown kind is kept', () => {
  const xml = '<p:graphicFrame><p:nvGraphicFramePr><p:cNvPr id="4" name="?"/><p:cNvGraphicFramePr/><p:nvPr/></p:nvGraphicFramePr><p:xfrm><a:off x="0" y="0"/><a:ext cx="12700" cy="12700"/></p:xfrm>'
    + '<a:graphic><a:graphicData uri="urn:x"><p:thing a="1"/></a:graphicData></a:graphic></p:graphicFrame>';
  expect(same(xml, 'p').type).toBe('object');
  // Diagrams of Office 2003 are nothing that would need something else to show in its place.
  const old = `<com:legacyDrawing xmlns:com="${namespaces['a']!.replace('main', 'compatibility')}" spid="_x0000_s4"/>`;
  expect(same(xml.replace('<p:thing a="1"/>', old), 'p').type).toBe('object');
});

test('how text is to stand is written though there is none yet', () => {
  const { read, write } = open(), shape: Drawing = { type: 'shape', id: '2', name: 'A', body: { anchor: 'center' } };
  const root = element(`<x>${serialize(writeDrawing(shape, 'p', write([shape])))}</x>`);
  expect(readDrawings(root, read(root))[0]).toMatchObject({ body: { anchor: 'center' } });
});

test('an object that is not known is kept beside the shape that stands in for it', () => {
  const slicer = same('<mc:AlternateContent><mc:Choice Requires="a14"><xdr:graphicFrame macro=""><xdr:nvGraphicFramePr><xdr:cNvPr id="3" name="Name"/><xdr:cNvGraphicFramePr/></xdr:nvGraphicFramePr>'
    + '<xdr:xfrm><a:off x="0" y="0"/><a:ext cx="0" cy="0"/></xdr:xfrm><a:graphic><a:graphicData uri="http://schemas.microsoft.com/office/drawing/2010/slicer"><sle:slicer name="Name"/></a:graphicData></a:graphic></xdr:graphicFrame></mc:Choice>'
    + `<mc:Fallback><xdr:sp><xdr:nvSpPr><xdr:cNvPr id="3" name="Name"/><xdr:cNvSpPr/></xdr:nvSpPr><xdr:spPr>${LOOK}</xdr:spPr></xdr:sp></mc:Fallback></mc:AlternateContent>`, 'xdr');
  expect(slicer).toMatchObject({ type: 'object', instead: { type: 'shape', frame: { width: 10 } } });
  // A prefix that is not known to this library either: a timeline.
  const root = element('<x xmlns:tsle="http://schemas.microsoft.com/office/drawing/2012/timeslicer"><mc:AlternateContent><mc:Choice Requires="tsle"><xdr:graphicFrame><a:graphic><a:graphicData uri="urn:t"><tsle:timeslicer name="T"/></a:graphicData></a:graphic></xdr:graphicFrame></mc:Choice>'
    + '<mc:Fallback><xdr:sp><xdr:spPr/></xdr:sp></mc:Fallback></mc:AlternateContent></x>'), { read, write } = open(), drawings = readDrawings(root, read(root));
  expect(serialize(writeDrawing(drawings[0]!, 'xdr', write(drawings)))).toMatch(/Requires="tsle".*<tsle:timeslicer name="T"\/>.*<mc:Fallback><xdr:sp>/);
});

test('ids that a file has twice are made different', () => {
  const root = element('<x><p:cNvPr id="3"/><p:cNvPr id="3"/><p:cNvPr id="0"/><p:cNvPr id="7"/></x>'), ids = new ShapeIds(root, '256:');
  expect(root.children.map((node) => ids.of(node as XmlElement))).toEqual(['256:3', '256:8', '256:9', '256:7']);
  const numbers = new ShapeNumbers(['256:3', '257:3', 'new']);
  expect(['256:3', '257:3', 'new'].map((id) => numbers.write(id))).toEqual([3, 1, 2]);
});

test('Word keeps the size and the name around the graphic', () => {
  const picture = '<pic:pic><pic:nvPicPr><pic:cNvPr id="0" name="a.png"/><pic:cNvPicPr/></pic:nvPicPr><pic:blipFill><a:blip r:embed="rId1"/><a:stretch><a:fillRect/></a:stretch></pic:blipFill>'
    + '<pic:spPr><a:xfrm><a:off x="0" y="0"/><a:ext cx="1" cy="1"/></a:xfrm><a:prstGeom prst="rect"><a:avLst/></a:prstGeom></pic:spPr></pic:pic>';
  const inline = element(`<wp:inline><wp:docPr id="5" name="Picture 5" descr="A cat"/><a:graphic><a:graphicData uri="u">${picture}</a:graphicData></a:graphic></wp:inline>`);
  const { read, write } = open(image);
  const drawing = readGraphic(child(inline, 'a:graphic')!, read(inline), { properties: child(inline, 'wp:docPr')!, width: 30, height: 40 })!;
  expect(drawing).toMatchObject({ type: 'picture', id: '5', name: 'Picture 5', description: 'A cat', frame: { x: 0, y: 0, width: 30, height: 40 } });
  const { properties, graphic } = writeGraphic(drawing, write([drawing]));
  expect(serialize(properties)).toBe('<wp:docPr id="5" name="Picture 5" descr="A cat"/>');
  expect(serialize(graphic)).toContain('<a:ext cx="381000" cy="508000"/>');
});

test('groups in groups keep only what is not known of them', () => {
  const name = '<wpg:cNvPr id="8" name="Group 6"/>', look = '<wpg:grpSpPr><a:xfrm><a:off x="0" y="0"/><a:ext cx="12700" cy="12700"/><a:chOff x="0" y="0"/><a:chExt cx="12700" cy="12700"/></a:xfrm></wpg:grpSpPr>';
  const graphic = element(`<a:graphic><a:graphicData uri="u"><wpg:wgp><wpg:cNvGrpSpPr/>${look}<wpg:grpSp>${name}<wpg:cNvGrpSpPr/>${look}</wpg:grpSp></wpg:wgp></a:graphicData></a:graphic>`);
  const { read, write } = open(), group = readGraphic(graphic, read(graphic), { width: 1, height: 1 })!;
  expect(group).toMatchObject({ type: 'group', children: [{ type: 'group', name: 'Group 6' }] });
  expect(group.type === 'group' && group.children[0]!.extra).toBeUndefined();
  expect(serialize(writeGraphic(group, write([group])).graphic).match(/Group 6/g)).toHaveLength(1);
});

test('Word ink parts use the same vocabulary standalone, in groups and in canvases', () => {
  for (const parent of ['wpg:wgp', 'wpc:wpc']) {
    const ink = '<w14:contentPart r:id="rId1"><w14:nvContentPartPr><w14:cNvPr id="4" name="Ink"/><w14:cNvContentPartPr/></w14:nvContentPartPr></w14:contentPart>';
    const props = parent === 'wpc:wpc' ? '<wpc:bg/><wpc:whole/>' : '<wpg:cNvGrpSpPr bwMode="auto"/><wpg:grpSpPr/>';
    const graphic = element(`<a:graphic><a:graphicData uri="u"><${parent}>${props}${ink}</${parent}></a:graphicData></a:graphic>`);
    const { read, write } = open((pack) => {
      pack.set('/ppt/ink/ink1.xml', 'application/inkml+xml', '<ink/>');
      pack.relate(PART, 'customXml', '/ppt/ink/ink1.xml');
    });
    const group = readGraphic(graphic, read(graphic), { width: 10, height: 20 })!;
    const saved = serialize(writeGraphic(group, write([group])).graphic);
    expect(saved).toContain('<w14:contentPart r:id="rId1">');
    expect(saved).not.toContain('bwMode=');
  }
});

test('a Word picture excludes presentation-only nonvisual properties', () => {
  const picture = '<pic:pic><pic:nvPicPr><pic:cNvPr id="1" name="Photo"/><pic:cNvPicPr><a:picLocks noChangeAspect="1"/></pic:cNvPicPr>'
    + '<pic:nvPr isPhoto="0" userDrawn="0"/></pic:nvPicPr><pic:blipFill><a:blip/></pic:blipFill><pic:spPr/></pic:pic>';
  const graphic = element(`<a:graphic><a:graphicData uri="u">${picture}</a:graphicData></a:graphic>`);
  const { read, write } = open(), drawing = readGraphic(graphic, read(graphic), { width: 10, height: 20 })!;
  const saved = serialize(writeGraphic(drawing, write([drawing])).graphic);
  expect(saved).not.toContain('pic:nvPr');
  expect(saved).toContain('noChangeAspect="1"');
});

test('groups on a Word canvas keep their names and are wgp, only those in them are grpSp', () => { // tdf158339
  const group = '<wpg:wgp><wpg:cNvPr id="3" name="Outer"/><wpg:cNvGrpSpPr/><wpg:grpSpPr/>'
    + '<wpg:grpSp><wpg:cNvPr id="4" name="Inner"/><wpg:cNvGrpSpPr/><wpg:grpSpPr/></wpg:grpSp></wpg:wgp>';
  const graphic = element(`<a:graphic><a:graphicData uri="u"><wpc:wpc><wpc:bg/><wpc:whole/>${group}</wpc:wpc></a:graphicData></a:graphic>`);
  const { read, write } = open(), canvas = readGraphic(graphic, read(graphic), { width: 10, height: 20 })!;
  expect(serialize(writeGraphic(canvas, write([canvas])).graphic)).toContain(group);
});

test('the properties of a Word shape are read even when wrapped and written only once', () => { // tdf147485
  const props = '<wps:cNvSpPr txBox="1"/><wps:nvSpPr><wps:cNvPr id="6" name="Label"/><wps:cNvSpPr/></wps:nvSpPr>';
  const graphic = element(`<a:graphic><a:graphicData uri="u"><wps:wsp>${props}<wps:spPr>${LOOK}</wps:spPr><wps:bodyPr/></wps:wsp></a:graphicData></a:graphic>`);
  const { read, write } = open(), shape = readGraphic(graphic, read(graphic), { width: 10, height: 20 })!;
  const written = writeGraphic(shape, write([shape]));
  expect(serialize(written.properties)).toContain('name="Label"');
  expect(serialize(written.graphic)).not.toContain('wps:nvSpPr');
  expect(serialize(written.graphic).match(/<wps:cNvSpPr[^>]*>/g)).toEqual(['<wps:cNvSpPr txBox="1"/>']);
});

test('what is not known about the text of a Word shape is kept once, and its settings also without a text', () => {
  const graphic = element(`<a:graphic><a:graphicData uri="u"><wps:wsp><wps:cNvSpPr/><wps:spPr>${LOOK}</wps:spPr><wps:bodyPr anchor="ctr"><a:own/></wps:bodyPr></wps:wsp></a:graphicData></a:graphic>`);
  const { read, write } = open(), shape = readGraphic(graphic, read(graphic), { width: 10, height: 20 })!;
  expect(shape).toMatchObject({ type: 'shape', body: { anchor: 'center' } });
  expect(serialize(writeGraphic(shape, write([shape])).graphic)).toContain('<wps:bodyPr anchor="ctr"><a:own/></wps:bodyPr>');
});

test('text in the shapes of a locked canvas', () => {
  const [shape] = readDrawings(element('<x><a:sp><a:nvSpPr><a:cNvPr id="2" name="S"/><a:cNvSpPr/></a:nvSpPr><a:spPr/><a:txSp><a:txBody><a:bodyPr/><a:p><a:r><a:t>In it</a:t></a:r></a:p></a:txBody><a:useSpRect/></a:txSp></a:sp></x>'), open().read(element('<x/>')));
  expect(shape).toMatchObject({ type: 'shape', name: 'S', text: { blocks: [{ content: [{ text: 'In it' }] }] } });
  expect(shape!.extra).toBeUndefined();
});

test.each(['drawing1', 'image8'])('a diagram is drawn from the shapes that PowerPoint saved with it, in %s', (name) => {
  const { read } = open((pack) => {
    pack.set('/ppt/diagrams/data1.xml', 'application/xml', element('<dgm:dataModel/>'));
    pack.set(`/ppt/diagrams/${name}.xml`, 'application/xml', element(`<dsp:drawing><dsp:spTree><dsp:sp modelId="{1}"><dsp:nvSpPr><dsp:cNvPr id="0" name=""/><dsp:cNvSpPr/></dsp:nvSpPr><dsp:spPr>${LOOK}</dsp:spPr></dsp:sp></dsp:spTree></dsp:drawing>`));
    pack.relate(PART, 'diagramData', '/ppt/diagrams/data1.xml');
    pack.relate(PART, 'diagramDrawing', `/ppt/diagrams/${name}.xml`, { uri: 'http://schemas.microsoft.com/office/2007/relationships/diagramDrawing' });
  });
  const frame = element('<p:graphicFrame><p:nvGraphicFramePr><p:cNvPr id="4" name="D"/><p:cNvGraphicFramePr/><p:nvPr/></p:nvGraphicFramePr><p:xfrm><a:off x="0" y="0"/><a:ext cx="0" cy="0"/></p:xfrm>'
    + '<a:graphic><a:graphicData uri="u"><dgm:relIds r:dm="rId1"/></a:graphicData></a:graphic></p:graphicFrame>');
  expect(readDrawing(frame, read(frame))).toMatchObject({ type: 'diagram', shapes: [{ type: 'shape', frame: { width: 10 } }] });
});

test('a Strict diagram uses the namespace of the saved package without changing its text or ID', () => {
  const path = '/ppt/diagrams/data1.xml', strict = 'http://purl.oclc.org/ooxml/drawingml/';
  const { read, write, written } = open((pack) => {
    pack.set(path, 'application/vnd.openxmlformats-officedocument.drawingml.diagramData+xml',
      `<dgm:dataModel xmlns:dgm="${strict}diagram" xmlns:a="${strict}main"><dgm:ptLst><dgm:pt modelId="42">` +
      `<dgm:t><a:p><a:r><a:t>${strict}main</a:t></a:r></a:p></dgm:t></dgm:pt></dgm:ptLst></dgm:dataModel>`);
    pack.relate(PART, 'diagramData', path);
  });
  const frame = element('<p:graphicFrame><p:nvGraphicFramePr><p:cNvPr id="4" name="D"/><p:cNvGraphicFramePr/><p:nvPr/></p:nvGraphicFramePr>' +
    '<a:graphic><a:graphicData uri="u"><dgm:relIds r:dm="rId1"/></a:graphicData></a:graphic></p:graphicFrame>');
  const diagram = readDrawing(frame, read(frame))!;
  writeDrawing(diagram, 'p', write([diagram]));
  const data = new TextDecoder().decode(written.data(path));
  expect(data).toContain(`xmlns:dgm="${namespaces['dgm']}"`);
  expect(data).toContain(`xmlns:a="${namespaces['a']}"`);
  expect(data).toContain('modelId="42"');
  expect(data).toContain(`<a:t>${strict}main</a:t>`);
});

test('the texts of a diagram have the colors that its color part has for their boxes', () => {
  const point = (id: string, name: string, label: string): string =>
    `<dgm:pt modelId="${id}" type="pres"><dgm:prSet presAssocID="${name.slice(0, 5)}" presName="${name}" presStyleLbl="${label}" presStyleIdx="1"/></dgm:pt>`;
  const label = (name: string, colors: string): string => `<dgm:styleLbl name="${name}"><dgm:txFillClrLst meth="repeat">${colors}</dgm:txFillClrLst></dgm:styleLbl>`;
  const style = '<dsp:style><a:lnRef idx="0"/><a:fillRef idx="0"/><a:effectRef idx="0"/><a:fontRef idx="minor"><a:schemeClr val="lt1"/></a:fontRef></dsp:style>';
  const drawing = element(`<dsp:spTree>${['{1}', '{2}', '{3}', '{5}'].map((id) => `<dsp:sp modelId="${id}">${style}</dsp:sp>`).join('')}</dsp:spTree>`);
  const read = withTextColors(drawing, {
    data: element(`<dgm:dataModel><dgm:ptLst>${point('{1}', 'gear', 'node1')}${point('{2}', 'level', 'node1')}${point('{4}', 'levelText', 'plain')}${point('{3}', 'gear', 'other')}${point('{5}', 'gear', 'node1').replace('/></dgm:pt>', '><dgm:style/></dgm:prSet></dgm:pt>')}</dgm:ptLst></dgm:dataModel>`),
    layout: element('<dgm:layoutDef><dgm:layoutNode name="gear"><dgm:choose><dgm:if><dgm:alg type="tx"/></dgm:if></dgm:choose></dgm:layoutNode><dgm:layoutNode name="level"><dgm:alg type="sp"/>'
      + '<dgm:layoutNode name="levelText"><dgm:alg type="tx"/></dgm:layoutNode></dgm:layoutNode></dgm:layoutDef>'),
    colors: element(`<dgm:colorsDef>${label('node1', '<a:schemeClr val="dk1"/><a:schemeClr val="dk2"/>')}${label('plain', '<a:schemeClr val="tx1"/>')}${label('other', '')}</dgm:colorsDef>`),
  });
  // '{5}' somebody gave a style of its own.
  expect(read.children.map((shape) => /fontRef idx="minor"><a:schemeClr val="(\w+)"/.exec(serialize(shape as XmlElement))?.[1])).toEqual(['dk2', 'tx1', 'lt1', 'lt1']);
});

test('a color with a number of the old palette has its changes made already', () => {
  const changes = '<a:gamma/><a:shade val="46275"/><a:invGamma/><a:alpha val="50000"/>', color = (attribute: string) => readColor(element(`<x><a:srgbClr val="767647"${attribute}>${changes}</a:srgbClr></x>`));
  expect(color('')?.changes).toHaveLength(4);
  expect(color(' a14:legacySpreadsheetColorIndex="43"')).toEqual({ rgb: '767647', changes: [['alpha', 0.5]] });
});

test('table styles', () => {
  const xml = '<a:tblStyleLst def="{5C22544A-7EE6-4342-B048-85BDC9FD1C3A}"><a:tblStyle styleId="{5940675A-B579-460E-94D1-54222C63F5DA}" styleName="Mine"><a:wholeTbl><a:tcTxStyle b="on"><a:schemeClr val="dk1"/></a:tcTxStyle>'
    + '<a:tcStyle><a:tcBdr><a:bottom><a:ln w="12700"><a:solidFill><a:schemeClr val="accent1"/></a:solidFill></a:ln></a:bottom></a:tcBdr><a:fill><a:noFill/></a:fill></a:tcStyle></a:wholeTbl>'
    + '<a:band1H><a:tcStyle><a:tcBdr/></a:tcStyle></a:band1H></a:tblStyle></a:tblStyleLst>';
  const root = element(xml), { read, write } = open();
  const { styles, default: standard } = readTableStyles(root, read(root));
  expect(styles['{5940675A-B579-460E-94D1-54222C63F5DA}']).toMatchObject({ name: 'Mine', parts: { whole: { fill: { type: 'none' } } } });
  expect(serialize(writeTableStyles(styles, standard, write([])))).toBe(xml);
});

test('a theme and a color map', () => {
  const color = (name: string, value: string): string => `<a:${name}><a:srgbClr val="${value}"/></a:${name}>`;
  const colors = ['dk1', 'lt1', 'dk2', 'lt2', 'accent1', 'accent2', 'accent3', 'accent4', 'accent5', 'accent6', 'hlink', 'folHlink'].map((name, i) => color(name, `0000${10 + i}`)).join('');
  const font = '<a:latin typeface="Lora"/><a:ea typeface=""/><a:cs typeface=""/><a:font script="Jpan" typeface="Mincho"/>', solid = '<a:solidFill><a:schemeClr val="phClr"/></a:solidFill>';
  const xml = `<a:theme name="T"><a:themeElements><a:clrScheme name="C">${colors}</a:clrScheme><a:fontScheme name="F"><a:majorFont>${font}</a:majorFont><a:minorFont>${font}</a:minorFont></a:fontScheme>`
    + `<a:fmtScheme name="L"><a:fillStyleLst>${solid.repeat(3)}</a:fillStyleLst><a:lnStyleLst>${`<a:ln w="6350">${solid}</a:ln>`.repeat(3)}</a:lnStyleLst>`
    + `<a:effectStyleLst>${'<a:effectStyle><a:effectLst/></a:effectStyle>'.repeat(3)}</a:effectStyleLst><a:bgFillStyleLst>${solid.repeat(3)}</a:bgFillStyleLst></a:fmtScheme></a:themeElements>`
    + '<a:custClrLst><a:custClr name="Own"><a:srgbClr val="123456"/></a:custClr></a:custClrLst></a:theme>';
  const root = element(xml), { read, write } = open();
  expect(serialize(writeTheme(readTheme(root, read(root)), write([])))).toBe(xml);
  const map = '<p:clrMap bg1="dk1" tx1="lt1" bg2="dk2" tx2="lt2" accent1="accent1" accent2="accent2" accent3="accent3" accent4="accent4" accent5="accent5" accent6="accent6" hlink="hlink" folHlink="folHlink"/>';
  expect(serialize(writeColorMap(readColorMap(element(map)), 'p:clrMap'))).toBe(map);
});

test("a canvas has a look of its own, which is a rectangle where there are no canvases", () => {
  const FILL = '<a:solidFill><a:srgbClr val="EEECE1"/></a:solidFill>', LINE = '<a:ln w="12700"><a:noFill/></a:ln>';
  const graphic = element(`<a:graphic><a:graphicData uri="u"><wpc:wpc><wpc:bg>${FILL}</wpc:bg><wpc:whole>${LINE}</wpc:whole></wpc:wpc></a:graphicData></a:graphic>`);
  const { read, write } = open(), canvas = readGraphic(graphic, read(graphic), { width: 10, height: 20 })!;
  expect(canvas).toMatchObject({ type: 'group', background: { fill: { type: 'solid' }, line: { width: 1 } } });
  expect(serialize(writeGraphic(canvas, write([canvas])).graphic)).toContain(`<wpc:wpc><wpc:bg>${FILL}</wpc:bg><wpc:whole>${LINE}</wpc:whole></wpc:wpc>`);
  expect(serialize(writeDrawing(canvas, 'p', write([canvas])))).toMatch(/<p:grpSp>.*<p:sp>.*EEECE1/);
});

test('what is on a canvas that was resized is written where it is now', () => {
  const graphic = element(`<a:graphic><a:graphicData uri="u"><wpc:wpc><wps:wsp><wps:cNvPr id="2" name="a"/><wps:cNvSpPr/><wps:spPr>${LOOK}</wps:spPr><wps:bodyPr/></wps:wsp></wpc:wpc></a:graphicData></a:graphic>`);
  const { read, write } = open(), canvas = readGraphic(graphic, read(graphic), { width: 10, height: 20 }) as Group, half = { ...canvas, frame: { x: 0, y: 0, width: 5, height: 10 } };
  expect(serialize(writeGraphic(half, write([half])).graphic)).toContain('<a:off x="6350" y="12700"/><a:ext cx="63500" cy="127000"/>');
});

test('a missing chart keeps its frame and uses its fallback without writing a dangling reference', () => { // Pandoc charts.pptx
  const chart = '<p:graphicFrame><p:nvGraphicFramePr><p:cNvPr id="4" name="Chart"/></p:nvGraphicFramePr>'
    + '<p:xfrm><a:off x="0" y="12700"/><a:ext cx="25400" cy="38100"/></p:xfrm>'
    + '<a:graphic><a:graphicData uri="u"><c:chart r:id="rId1"/></a:graphicData></a:graphic></p:graphicFrame>';
  const { read, write } = open((pack) => pack.relate(PART, 'chart', '/ppt/charts/chart4.xml'));
  const root = element(chart), lost = readDrawing(root, read(root))!;
  expect(lost).toMatchObject({ id: '4', name: 'Chart', frame: { x: 0, y: 1, width: 2, height: 3 } });
  const saved = serialize(writeDrawing(lost, 'p', write([lost])));
  expect(saved).not.toContain('c:chart');
  expect(saved).not.toContain('r:id=""');
  const alternate = element(`<x><mc:AlternateContent><mc:Choice Requires="p14">${chart}</mc:Choice>`
    + '<mc:Fallback><p:sp><p:nvSpPr><p:cNvPr id="8" name="Preview"/></p:nvSpPr><p:spPr/></p:sp></mc:Fallback></mc:AlternateContent></x>');
  expect(readDrawings(alternate, read(alternate))).toMatchObject([{ type: 'shape', id: '4', name: 'Preview', frame: { y: 1, width: 2 } }]);
});

test('a picture that is damaged is missing, and no reason to refuse the file', () => {
  const pack = new Package();
  pack.set(PART, 'application/xml', '<x/>');
  pack.set('/ppt/media/image1.bmp', 'image/bmp', new Uint8Array(1000));
  pack.relate(PART, 'image', '/ppt/media/image1.bmp');
  const data = pack.write(), local = new TextDecoder('latin1').decode(data).indexOf('image1.bmp') + 'image1.bmp'.length;
  const damaged = Package.read(data.with(local, 0xff).with(local + 1, 0xff)), warnings: string[] = [];
  const context: ReadContext = { package: damaged, source: PART, media: new MediaReader(damaged), warn: ({ message }) => warnings.push(message) };
  expect(readTarget(damaged.relationships(PART)[0]!.id, context)).toEqual({});
  expect(warnings).toEqual(['/ppt/media/image1.bmp is damaged']);
});
