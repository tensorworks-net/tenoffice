import { describe, expect, test } from 'vitest';
import { Package } from '../../package/opc.ts';
import { parseXml, serialize, xml, type XmlElement } from '../../package/xml.ts';
import { namespaces } from '../../package/namespaces.ts';
import type { Geometry } from '../model.ts';
import { MediaReader, MediaWriter, type ReadContext, type WriteContext } from './context.ts';
import { readFill, writeFill } from './fill.ts';
import { readLine, writeLine } from './line.ts';
import { readLook, writeLook } from './look.ts';
import { readFrame, writeGeometry } from './geometry.ts';
import { readTable, writeTable } from './table.ts';
import { readEffects, writeEffects } from './effects.ts';
import { readCharacterProps, readListStyle, readParagraph, readText, writeCharacterProps, writeListStyle, writeParagraphProps, writeText } from './text.ts';

const PART = '/ppt/slides/slide1.xml';
const declared = ['a', 'a14', 'asvg', 'p', 'r', 'm'].map((prefix) => `xmlns:${prefix}="${namespaces[prefix]}"`).join(' ');
const element = (xml: string): XmlElement => parseXml(xml.replace(/^<([\w:]+)/, `<$1 ${declared}`));

function contexts(relate?: (pack: Package) => void): { read: ReadContext; write: WriteContext; written: Package } {
  const pack = new Package(), written = new Package();
  relate?.(pack);
  const media = new MediaReader(pack);
  return {
    read: { package: pack, source: PART, media },
    write: { package: written, source: PART, get media() { return new MediaWriter(written, media.media, '/ppt'); } },
    written,
  };
}
const same = <T>(xml: string, read: (element: XmlElement, context: ReadContext) => T, write: (value: T, context: WriteContext) => XmlElement): T => {
  const context = contexts();
  const value = read(element(xml), context.read);
  expect(serialize(write(value, context.write))).toBe(xml);
  return value;
};

describe('fills', () => {
  const fill = (xml: string) => same(`<x>${xml}</x>`, readFill, (value, context) => ({ name: 'x', attributes: {}, children: [writeFill(value!, context)] }));

  test('solid, with changes to the color', () => {
    expect(fill('<a:solidFill><a:schemeClr val="accent1"><a:lumMod val="75000"/><a:alpha val="50000"/></a:schemeClr></a:solidFill>'))
      .toEqual({ type: 'solid', color: { theme: 'accent1', changes: [['lumMod', 0.75], ['alpha', 0.5]] } });
  });

  test('opacity stays in range without limiting relative alpha changes', () => {
    const solid = (alpha: number) => serialize(writeFill({ type: 'solid', color: { rgb: '808080', changes: [['alpha', alpha], ['alphaMod', 1.25]] } }, contexts().write));
    expect(solid(-49)).toContain('<a:alpha val="0"/><a:alphaMod val="125000"/>');
    expect(solid(2)).toContain('<a:alpha val="100000"/>');
  });

  test('gradients', () => {
    expect(fill('<a:gradFill flip="none" rotWithShape="1"><a:gsLst><a:gs pos="0"><a:srgbClr val="FF0000"/></a:gs><a:gs pos="100000"><a:srgbClr val="0000FF"/></a:gs></a:gsLst><a:lin ang="5400000" scaled="0"/></a:gradFill>'))
      .toMatchObject({ angle: 90, scaled: false, rotateWithShape: true, stops: [{ at: 0 }, { at: 1 }] });
    expect(fill('<a:gradFill><a:gsLst><a:gs pos="0"><a:srgbClr val="FF0000"/></a:gs></a:gsLst><a:path path="circle"><a:fillToRect l="50000" t="50000" r="50000" b="50000"/></a:path></a:gradFill>'))
      .toMatchObject({ path: 'circle', focus: { left: 0.5, top: 0.5, right: 0.5, bottom: 0.5 } });
    const stops = '<a:gsLst><a:gs pos="0"><a:srgbClr val="FF0000"/></a:gs></a:gsLst>', bare = readFill(element(`<x><a:gradFill>${stops}</a:gradFill></x>`), contexts().read);
    expect(bare).toMatchObject({ angle: 90 }); // where nothing is said, it goes down
    const focus = (inside: string) => { const read = readFill(element(`<x><a:gradFill>${stops}<a:path path="rect">${inside}</a:path></a:gradFill></x>`), contexts().read); return read?.type === 'gradient' && read.focus; };
    expect([focus('<a:fillToRect/>'), focus('')]).toEqual([{ left: 0, top: 0, right: 0, bottom: 0 }, undefined]); // PowerPoint fills all with the first color, or begins in the middle
  });

  test('pictures keep what is not understood, with what it refers to', () => {
    const { read, write, written } = contexts((pack) => {
      pack.set('/ppt/media/image1.png', 'image/png', new Uint8Array([1]));
      pack.set('/ppt/media/hd.wdp', 'image/vnd.ms-photo', new Uint8Array([2]));
      pack.relate(PART, 'image', '/ppt/media/image1.png', { id: 'rId7' });
      pack.relate(PART, 'hdphoto', '/ppt/media/hd.wdp', { id: 'rId8', uri: 'http://schemas.microsoft.com/office/2007/relationships/hdphoto' });
    });
    const xml = element('<x><a:blipFill><a:blip r:embed="rId7" cstate="print"><a:alphaModFix amt="40000"/><a:extLst><a:ext uri="{BEBA8EAE-BF5A-486C-A8C5-ECC9F3942E4B}"><a14:imgProps><a14:imgLayer r:embed="rId8"/></a14:imgProps></a:ext></a:extLst></a:blip><a:stretch><a:fillRect/></a:stretch></a:blipFill></x>');
    const fill = readFill(xml, read)!;
    expect(fill).toMatchObject({ type: 'image', media: 'image1.png', opacity: 0.4 });
    const back = serialize(writeFill(fill, write));
    expect(back).toContain('<a:blip cstate="print" r:embed="rId1"><a:alphaModFix amt="40000"/><a:extLst>');
    expect(written.relationship(PART, /imgLayer r:embed="(\w+)"/.exec(back)![1])).toMatchObject({ target: '/ppt/media/hd.wdp', type: 'hdphoto' });
    expect(written.data('/ppt/media/image1.png')).toEqual(new Uint8Array([1]));
  });

  test('what was computed into a picture, with the picture before it', () => {
    const effects = '<a14:imgEffect><a14:backgroundRemoval t="10000" b="90000" l="5000" r="100000"><a14:foregroundMark x1="1000" y1="2000" x2="3000" y2="4000"/><a14:backgroundMark x1="50000" y1="0" x2="50000" y2="100000"/></a14:backgroundRemoval></a14:imgEffect>'
      + '<a14:imgEffect><a14:artisticBlur radius="20"/></a14:imgEffect><a14:imgEffect><a14:artisticLineDrawing trans="50000" pencilSize="4"/></a14:imgEffect><a14:imgEffect visible="0"><a14:sharpenSoften amount="-25000"/></a14:imgEffect>'
      + '<a14:imgEffect><a14:colorTemperature colorTemp="4700"/></a14:imgEffect><a14:imgEffect><a14:saturation sat="300000"/></a14:imgEffect><a14:imgEffect><a14:brightnessContrast bright="-20000"/></a14:imgEffect><a14:imgEffect><a14:unheardOf by="3"/></a14:imgEffect>';
    const fill = same(`<x><a:blipFill><a:blip><a:extLst><a:ext uri="{BEBA8EAE-BF5A-486C-A8C5-ECC9F3942E4B}"><a14:imgProps><a14:imgLayer>${effects}</a14:imgLayer></a14:imgProps></a:ext></a:extLst></a:blip><a:stretch><a:fillRect/></a:stretch></a:blipFill></x>`,
      (element, context) => readFill(element, context)!, (value, context) => xml('x', null, writeFill(value, context)));
    expect(fill).toMatchObject({ layer: { effects: [
      { type: 'background', box: { left: 0.05, top: 0.1, right: 0, bottom: 0.1 }, keep: [[0.01, 0.02, 0.03, 0.04]], drop: [[0.5, 0, 0.5, 1]] }, { type: 'artistic', name: 'artisticBlur', amount: 20 },
      { type: 'artistic', name: 'artisticLineDrawing', amount: 4, transparency: 0.5 }, { type: 'sharpness', amount: -0.25, hidden: true }, { type: 'temperature', kelvin: 4700 }, { type: 'saturation', amount: 3 },
      { type: 'light', brightness: -0.2, contrast: 0 }, { type: 'other' },
    ] } });
  });
});

test('lines', () => {
  const line = same('<a:ln w="28575" cap="rnd" cmpd="dbl" algn="ctr"><a:solidFill><a:srgbClr val="00FF00"/></a:solidFill><a:prstDash val="sysDash"/><a:round/><a:headEnd type="triangle" w="lg" len="med"/><a:tailEnd type="none"/></a:ln>',
    readLine, (value, context) => writeLine(value, 'a:ln', context));
  expect(line).toMatchObject({ width: 2.25, cap: 'round', compound: 'double', dash: 'sysDash', join: 'round', head: { type: 'triangle', width: 'large', length: 'medium' } });
  same('<a:lnL w="12700"><a:noFill/></a:lnL>', readLine, (value, context) => writeLine(value, 'a:lnL', context));
});

test('a look has geometry, effects and depth', () => {
  same('<p:spPr bwMode="auto"><a:custGeom><a:avLst><a:gd name="adj" fmla="val 5"/></a:avLst><a:gdLst><a:gd name="x" fmla="*/ w adj 10"/></a:gdLst><a:ahLst><a:ahXY gdRefX="adj" minX="0" maxX="x"><a:pos x="x" y="t"/></a:ahXY></a:ahLst><a:cxnLst><a:cxn ang="0"><a:pos x="r" y="vc"/></a:cxn></a:cxnLst>'
    + '<a:rect l="l" t="t" r="x" b="b"/><a:pathLst><a:path w="10" h="20" fill="none"><a:moveTo><a:pt x="0" y="0"/></a:moveTo><a:arcTo wR="5" hR="5" stAng="0" swAng="cd4"/><a:cubicBezTo><a:pt x="1" y="2"/><a:pt x="3" y="4"/><a:pt x="x" y="6"/></a:cubicBezTo><a:close/></a:path></a:pathLst></a:custGeom><a:noFill/>'
    + '<a:effectLst><a:outerShdw blurRad="50800" dist="38100" dir="2700000" algn="tl" rotWithShape="0"><a:prstClr val="black"><a:alpha val="40000"/></a:prstClr></a:outerShdw></a:effectLst><a:scene3d><a:camera prst="orthographicFront"/><a:lightRig rig="threePt" dir="t"/></a:scene3d><a:sp3d><a:bevelT/></a:sp3d></p:spPr>',
    readLook, (value, context) => writeLook(value, 'p:spPr', context));
});

describe('text', () => {
  test('an out-of-range left margin retains the first line position and a valid hanging indent stays put', () => {
    const props = (indentStart: number, indentFirst: number) => writeParagraphProps({ indentStart, indentFirst }, 'a:pPr', contexts().write).attributes;
    expect(props(-4088, 4160)).toEqual({ marL: '0', indent: '914400' });
    expect(props(72, -36)).toEqual({ marL: '914400', indent: '-457200' });
    expect(props(4100, -4300)).toEqual({ marL: '51206400', indent: '-51206400' });
  });

  test('bare Roman numerals and letters get punctuation but bare digits can stay bare', () => {
    const numbers = (scheme: string) => serialize(writeParagraphProps({ bullet: { type: 'number', scheme, start: 4 } }, 'a:pPr', contexts().write));
    for (const prefix of ['romanLc', 'romanUc', 'alphaLc', 'alphaUc'])
      expect(numbers(prefix + 'Plain')).toContain(`<a:buAutoNum type="${prefix}Period" startAt="4"/>`);
    expect(numbers('arabicPlain')).toContain('type="arabicPlain"');
  });
  test('body, list style, paragraphs, fields and math come back as they were', () => {
    const value = same('<p:txBody><a:bodyPr compatLnSpc="1" vert="vert270" wrap="none" lIns="0" anchor="ctr"><a:normAutofit fontScale="92500" lnSpcReduction="20000"/></a:bodyPr><a:lstStyle><a:lvl1pPr algn="ctr"><a:buNone/><a:defRPr sz="1800" b="1"/></a:lvl1pPr></a:lstStyle>'
      + '<a:p><a:pPr marL="342900" indent="-342900"><a:lnSpc><a:spcPct val="90000"/></a:lnSpc><a:spcBef><a:spcPts val="600"/></a:spcBef><a:buClr><a:srgbClr val="FF0000"/></a:buClr><a:buFont typeface="Arial"/><a:buChar char="•"/></a:pPr>'
      + '<a:r><a:rPr kumimoji="1" lang="en-US" sz="2400"><a:latin typeface="+mj-lt"/></a:rPr><a:t>One</a:t></a:r><a:br/><a:r><a:t>two</a:t></a:r><a:fld id="{A}" type="slidenum"><a:t>3</a:t></a:fld><a14:m><m:oMath><m:r><m:t>x</m:t></m:r></m:oMath></a14:m><a:endParaRPr lang="en-US"/></a:p><a:p/></p:txBody>',
      readText, (text, context) => writeText(text, 'p:txBody', context));
    expect(value.body).toMatchObject({ direction: 'rotated270', wrap: false, insetLeft: 0, fit: { type: 'text', scale: 0.925, spacing: 0.8 } });
    expect(value.text.blocks).toHaveLength(2);
    expect(value.text.blocks[0]).toMatchObject({
      props: { indentStart: 27, indentFirst: -27, lineSpacing: { multiple: 0.9 }, spaceBefore: 6, bullet: { type: 'character', text: '•', font: 'Arial', color: { rgb: 'FF0000' } } },
      content: [{ text: 'One', props: { size: 24, font: { latin: '+mj-lt' } } }, { text: '\vtwo', props: {} }, { embed: { type: 'field', field: 'slidenum', text: '3' } }, { embed: { type: 'math' } }],
    });
  });

  test('the first level is the same said or not', () => {
    const { read } = contexts(), levelOf = (props: string) => readText(element(`<p:txBody><a:bodyPr/><a:p>${props}<a:r><a:t>a</a:t></a:r></a:p></p:txBody>`), read).text.blocks[0];
    expect(levelOf('<a:pPr lvl="0"/>')).toEqual(levelOf(''));
    expect(levelOf('<a:pPr lvl="2"/>')).toMatchObject({ props: { level: 2 } });
  });

  test('runs that look the same are one', () => {
    const { read } = contexts();
    const { text } = readText(element('<p:txBody><a:bodyPr/><a:p><a:r><a:rPr lang="en-US" dirty="0"/><a:t>a</a:t></a:r><a:r><a:rPr lang="en-US" err="1"/><a:t>b</a:t></a:r></a:p></p:txBody>'), read);
    expect(text.blocks[0]).toMatchObject({ content: [{ text: 'ab', props: { language: 'en-US' } }] });
  });

  test('links to slides, addresses, places and actions', () => {
    const { read, write, written } = contexts((pack) => {
      pack.relate(PART, 'slide', '/ppt/slides/slide2.xml');
      pack.relate(PART, 'hyperlink', 'https://example.com/#a', { external: true });
      pack.relate(PART, 'hyperlink', '#Sheet2!A1');
    });
    const reading = { ...read, anchor: (part: string) => (part.endsWith('slide2.xml') ? '257' : undefined) };
    const link = (attributes: string) => readCharacterProps(element(`<a:rPr><a:hlinkClick ${attributes}/></a:rPr>`), reading).link;
    expect(link('r:id="rId1" action="ppaction://hlinksldjump"')).toEqual({ anchor: '257' });
    expect(link('r:id="rId2" tooltip="Go"')).toEqual({ url: 'https://example.com/#a', tooltip: 'Go' });
    expect(link('r:id="rId3"')).toEqual({ anchor: 'Sheet2!A1' });
    expect(link('r:id="" action="ppaction://hlinkshowjump?jump=nextslide"')).toEqual({ action: 'nextslide' });
    const jump = 'r:id="" action="ppaction://hlinksldjump"'; // ONLYOFFICE hyperlink_without_id.pptx
    expect(serialize(writeCharacterProps({ link: link(jump) }, 'a:rPr', write))).toBe(`<a:rPr><a:hlinkClick ${jump}/></a:rPr>`);
    expect(serialize(writeCharacterProps({ link: { tooltip: 'Hello' } }, 'a:rPr', write))).toBe('<a:rPr><a:hlinkClick tooltip="Hello"/></a:rPr>');
    const colored = '<a:rPr><a:hlinkClick r:id="rId1"><a:extLst><a:ext uri="{A12FA001-AC4F-418D-AE19-62706E023703}"><a18hc:hlinkClr val="tx"/></a:ext></a:extLst></a:hlinkClick></a:rPr>';
    const own = readCharacterProps(element(colored.replace('rId1', 'rId3')), reading);
    expect(own).toEqual({ link: { anchor: 'Sheet2!A1', color: 'text' } });
    expect(serialize(writeCharacterProps(own, 'a:rPr', contexts().write))).toBe(colored);
    const back = serialize(writeCharacterProps({ link: { anchor: '257' } }, 'a:rPr', { ...write, part: () => '/ppt/slides/slide9.xml' }));
    expect(back).toBe('<a:rPr><a:hlinkClick r:id="rId1" action="ppaction://hlinksldjump"/></a:rPr>');
    expect(written.relationship(PART, 'rId1')?.target).toBe('/ppt/slides/slide9.xml');
  });
});

test('the end of a line within the text is a line break', () => { // as PowerPoint shows n828390_2
  expect(readParagraph(element('<a:p><a:r><a:t>Linux \r\n</a:t></a:r><a:r><a:t>Platform</a:t></a:r></a:p>'), contexts().read).content).toMatchObject([{ text: 'Linux \vPlatform' }]);
});

test('a formula in the middle of a text may have a version without it beside it', () => { // powerpoint_run_hyperlink.pptx
  const text = (needs: string): string => `<p:txBody><a:p><a:r><a:t>It is </a:t></a:r><mc:AlternateContent><mc:Choice Requires="${needs}"><a14:m><m:oMath/></a14:m></mc:Choice>`
    + '<mc:Fallback><a:r><a:t>E</a:t></a:r></mc:Fallback></mc:AlternateContent></a:p></p:txBody>';
  const read = (needs: string) => readText(element(text(needs)), contexts().read).text.blocks[0];
  expect(read('a14')).toMatchObject({ content: [{ text: 'It is ' }, { embed: { type: 'math', omml: '<m:oMath/>' } }] });
  expect(read('later')).toMatchObject({ content: [{ text: 'It is E' }] });
});

test('defaults for all levels mean nothing in a file, so ours are written into each', () => {
  const xml = '<a:lstStyle><a:defPPr indent="12700"/><a:lvl1pPr algn="ctr"/></a:lstStyle>', { read, write } = contexts(), style = readListStyle(element(xml), read);
  expect(style).toEqual({ levels: [{ paragraph: { align: 'center' } }], extra: '<a:defPPr indent="12700"/>' });
  expect(serialize(writeListStyle(style, 'a:lstStyle', write))).toBe(xml);
  const ours = serialize(writeListStyle({ base: { character: { size: 30 } }, levels: [{}, { character: { bold: true } }] }, 'a:lstStyle', write));
  expect(ours).toContain('<a:lvl1pPr><a:defRPr sz="3000"/></a:lvl1pPr><a:lvl2pPr><a:defRPr sz="3000" b="1"/></a:lvl2pPr><a:lvl3pPr><a:defRPr sz="3000"/></a:lvl3pPr>');
  expect(ours).toMatch(/<a:lvl9pPr>.*<\/a:lstStyle>$/);
});

test('a level that says nothing is there with nothing in it, for no list can have a hole when it is sent', () => {
  const xml = '<a:lstStyle><a:lvl2pPr algn="ctr"/></a:lstStyle>', { read, write } = contexts(), style = readListStyle(element(xml), read);
  expect(style).toEqual({ levels: [{}, { paragraph: { align: 'center' } }] });
  expect(serialize(writeListStyle(style, 'a:lstStyle', write))).toBe(xml);
});

test('what is kept may be nothing or several elements, for others may have written it', () => {
  const { write } = contexts();
  for (const [extra, written] of [[' ', ''], ['<a:defPPr/><a:b/>', '<a:defPPr/><a:b/>'], ['<a>', '']]) expect(serialize(writeListStyle({ levels: [], extra: extra! }, 'x', write))).toBe(written ? `<x>${written}</x>` : '<x/>');
  expect(serialize(writeEffects({ extra: '<a:effectDag/><a:b/>' }, write))).toBe('<a:effectDag/>');
});

test('text that stays flat', () => {
  const xml = '<p:txBody><a:bodyPr><a:flatTx z="5"/></a:bodyPr><a:lstStyle/><a:p/></p:txBody>', { read, write } = contexts(), text = readText(element(xml), read);
  expect(text.body?.flat).toBe(true);
  expect(serialize(writeText(text, 'p:txBody', write))).toBe(xml);
});

test('a fill over the fill', () => {
  const xml = '<x><a:effectLst><a:fillOverlay blend="mult"><a:solidFill><a:srgbClr val="FF0000"/></a:solidFill></a:fillOverlay></a:effectLst></x>', { read, write } = contexts();
  const effects = readEffects(element(xml), read)!;
  expect(effects).toEqual({ overlay: { fill: { type: 'solid', color: { rgb: 'FF0000' } }, blend: 'multiply' } });
  expect(`<x>${serialize(writeEffects(effects, write))}</x>`).toBe(xml);
});

test('skews use the same tangent in the open interval between the two verticals', () => {
  const skew = (skewX: number, skewY: number) => serialize(writeEffects({
    outerShadow: { color: { rgb: '000000' }, blur: 0, distance: 0, direction: 0, skewX, skewY },
  }, contexts().write));
  expect(skew(120, -125.26)).toContain('kx="-3600000" ky="3284400"');
  expect(skew(90, -90)).toContain('kx="5399999" ky="-5399999"');
  expect(skew(-30, 40)).toContain('kx="-1800000" ky="2400000"');
});

test('all twenty old shadows keep their preset and accept a new offset', () => {
  const { read, write } = contexts();
  for (let preset = 1; preset <= 20; preset++) {
    const list = `<a:effectLst><a:prstShdw prst="shdw${preset}" dist="12700" dir="2700000"><a:srgbClr val="997A3D"/></a:prstShdw></a:effectLst>`;
    const effects = readEffects(element(`<x>${list}</x>`), read)!;
    expect(effects).toEqual({ outerShadow: { preset, color: { rgb: '997A3D' }, blur: 0, distance: 1, direction: 45 } });
    expect(serialize(writeEffects({ outerShadow: { ...effects.outerShadow!, distance: 2 } }, write))).toBe(list.replace('12700', '25400'));
  }
});

test('a new blur needs the explicit projection of an old shadow, a malformed preset just the plain shadow', () => {
  const { read, write } = contexts();
  const shadow = (preset: string) => readEffects(element(`<x><a:effectLst><a:prstShdw prst="${preset}"><a:srgbClr val="997A3D"/></a:prstShdw></a:effectLst></x>`), read)!.outerShadow!;
  expect(serialize(writeEffects({ outerShadow: { ...shadow('shdw9'), blur: 1 } }, write))).toContain('<a:outerShdw blurRad="12700" sx="75000" sy="75000" algn="tl" rotWithShape="0">');
  for (const name of ['shdw0', 'shdw21', 'shdw2.5', 'fake1']) expect(shadow(name).preset).toBeUndefined();
});

test('a merged cell is said again by those that it covers beside and below it', () => {
  const cells = (...merged: ('across' | 'down' | 'both' | undefined)[]) => merged.map((merged) => ({ text: { blocks: [] }, ...(merged && { merged }) }));
  const [first, ...others] = [cells(undefined, 'across', undefined), cells('down', 'both', undefined), cells('down', 'both', undefined)];
  const rows = [[{ ...first![0]!, rowSpan: 3, columnSpan: 2 }, ...first!.slice(1)], ...others].map((cells, i) => ({ id: `${i}`, height: 9, cells }));
  const { write } = contexts(), columns = ['a', 'b', 'c'].map((id) => ({ id, width: 9 }));
  expect(serialize(writeTable({ columns, rows }, write)).match(/<a:tc[ >][^>]*/g)).toEqual([
    '<a:tc rowSpan="3" gridSpan="2"', '<a:tc rowSpan="3" hMerge="1"', '<a:tc><a:txBody', ...[1, 2].flatMap(() => ['<a:tc gridSpan="2" vMerge="1"', '<a:tc hMerge="1" vMerge="1"', '<a:tc><a:txBody']),
  ]);
});

test('a table that names no style has a grid, and one without lines says so', () => { // PowerPoint's thumbnail of tdf151767
  const { read, write } = contexts();
  const table = readTable(element('<a:tbl><a:tblPr/><a:tblGrid/></a:tbl>'), read);
  expect(table.style).toBe('{5940675A-B579-460E-94D1-54222C63F5DA}');
  expect(serialize(writeTable({ columns: [], rows: [] }, write))).toContain('<a:tableStyleId>{2D5ABB26-0587-4C30-8999-92F81FD0307C}</a:tableStyleId>');
});

test('a table with a style of its own, in a frame without a size', () => {
  const table = same('<a:tbl><a:tblPr firstRow="1"><a:tableStyle styleId="{5940675A-B579-460E-94D1-54222C63F5DA}" styleName="Own"><a:wholeTbl><a:tcStyle><a:tcBdr/><a:fill><a:solidFill><a:srgbClr val="FF0000"/></a:solidFill></a:fill></a:tcStyle></a:wholeTbl></a:tableStyle></a:tblPr><a:tblGrid/></a:tbl>',
    readTable, writeTable);
  expect(table.ownStyle).toMatchObject({ id: '{5940675A-B579-460E-94D1-54222C63F5DA}', name: 'Own', parts: { whole: { fill: { type: 'solid' } } } });
  expect(readFrame(element('<p:xfrm><a:off x="12700" y="25400"/></p:xfrm>'))).toEqual({ x: 1, y: 2, width: 0, height: 0 });
  expect(readFrame(element('<p:xfrm/>'))).toBeUndefined();
});

test('a command of a path that nobody knows is left out', () => { // what a stranger may put into a shared document
  const written = (commands: unknown[]): string => serialize(writeGeometry({ custom: { paths: [{ width: 9, height: 9, commands }] } } as unknown as Geometry)), known = [['moveTo', 0, 0], ['lineTo', 9, 9]];
  expect(written([...known, ['jumpTo', 1, 1], ['__proto__']])).toBe(written(known));
});

test('an underline with a line of its own, and what is followed when it is pointed at', () => {
  const props = same('<a:rPr u="sng"><a:uLn w="38100"><a:solidFill><a:srgbClr val="FF0000"/></a:solidFill></a:uLn><a:hlinkMouseOver r:id="" action="ppaction://hlinkshowjump?jump=nextslide"/></a:rPr>',
    readCharacterProps, (value, context) => writeCharacterProps(value, 'a:rPr', context));
  expect(props).toEqual({ underline: 'single', underlineLine: { width: 3, fill: { type: 'solid', color: { rgb: 'FF0000' } } }, hoverLink: { action: 'nextslide' } });
});

test('what a cell says in the words of a shape is kept beside what it says in its own', () => {
  const xml = '<a:tbl><a:tblPr><a:tableStyleId>{5940675A-B579-460E-94D1-54222C63F5DA}</a:tableStyleId></a:tblPr><a:tblGrid/><a:tr h="0"><a:tc><a:txBody>'
    + '<a:bodyPr numCol="2"><a:normAutofit/></a:bodyPr><a:lstStyle/><a:p/></a:txBody><a:tcPr anchor="ctr"/></a:tc></a:tr></a:tbl>', { read, write } = contexts(), table = readTable(element(xml), read);
  expect(table.rows[0]!.cells[0]!.body).toEqual({ anchor: 'center' });
  expect(serialize(writeTable(table, write)).replace(/<a:extLst>.*?<\/a:extLst>/, '')).toBe(xml);
});

test('a graph of effects is read as a list of them, and written as it was until one is changed', () => {
  const graph = '<a:effectDag type="tree"><a:cont type="sib"><a:effect ref="fillLine"/><a:glow rad="25400"><a:srgbClr val="FF0000"/></a:glow></a:cont><a:cont><a:softEdge rad="12700"/></a:cont></a:effectDag>';
  const effects = same(`<x>${graph}</x>`, readEffects, (value, context) => ({ name: 'x', attributes: {}, children: [writeEffects(value!, context)] }));
  expect(effects).toEqual({ glow: { radius: 2, color: { rgb: 'FF0000' } }, softEdge: { radius: 1 }, extra: graph });
  expect(serialize(writeEffects({ ...effects, softEdge: { radius: 2 } }, contexts().write))).toMatch(/^<a:effectLst><a:glow .*<a:softEdge rad="25400"\/><\/a:effectLst>$/);
});
