// Damaged XML: whatever is missing, doubled or out of place, a file is read without a crash, and what is written then is
// read the same. FUZZ and SEED ask for more, or for other damage.
import { env } from 'node:process';
import { expect, test } from 'vitest';
import { DocumentError } from '../../core/error.ts';
import { Package } from '../../core/package/opc.ts';
import { isElement, type XmlElement, type XmlNode } from '../../core/package/xml.ts';
import { labelsOf } from '../resolve/index.ts';
import { updateFields } from '../fields/index.ts';
import { MAIN } from './parts.ts';
import { readPackage } from './read.ts';
import { fileOf, written } from './testing.ts';

const r = (text: string, props = ''): string => `<w:r>${props && `<w:rPr>${props}</w:rPr>`}<w:t xml:space="preserve">${text}</w:t></w:r>`;
const p = (content: string, props = ''): string => `<w:p>${props && `<w:pPr>${props}</w:pPr>`}${content}</w:p>`;
const char = (type: string): string => `<w:r><w:fldChar w:fldCharType="${type}"/></w:r>`;
const change = 'w:id="9" w:author="A" w:date="2024-01-01T00:00:00Z"';
const cell = (content: string, props = ''): string => `<w:tc><w:tcPr><w:tcW w:w="2000" w:type="dxa"/>${props}</w:tcPr>${content}</w:tc>`;
const BODY = [
  p(`${r('a ', '<w:b/><w:rFonts w:ascii="Arial" w:hint="eastAsia"/><w:color w:val="FF0000" w:themeColor="accent1"/><w:sz w:val="28"/>')}<w:bookmarkStart w:id="1" w:name="M"/>${r('b')}<w:bookmarkEnd w:id="1"/><w:r><w:tab/><w:br w:type="page"/><w:sym w:font="Symbol" w:char="F0B7"/></w:r>`,
    '<w:pStyle w:val="S"/><w:keepNext/><w:numPr><w:ilvl w:val="1"/><w:numId w:val="1"/></w:numPr><w:pBdr><w:top w:val="single" w:sz="4" w:space="1" w:color="auto"/></w:pBdr><w:tabs><w:tab w:val="right" w:leader="dot" w:pos="9000"/></w:tabs><w:spacing w:before="120" w:line="360" w:lineRule="auto"/><w:ind w:left="720" w:hanging="360"/><w:jc w:val="both"/>'),
  p(`${char('begin')}<w:r><w:instrText> IF </w:instrText></w:r>${char('begin')}<w:r><w:instrText> REF M </w:instrText></w:r>${char('separate')}${r('b')}${char('end')}<w:r><w:instrText> = "b" "yes" </w:instrText></w:r>${char('separate')}${r('yes')}${char('end')}<w:fldSimple w:instr=" SEQ F ">${r('1')}</w:fldSimple>`),
  p(['TOC \\o "1-3" \\h', 'REF M \\r \\p', '= SUM(ABOVE) * 2 \\# "#,##0.00"', 'DATE \\@ "d MMMM yyyy"', 'LISTNUM NumberDefault \\l 2', 'STYLEREF S', 'INDEX \\h A', 'NOTEREF M', 'DOCPROPERTY Title'].map((code) => `<w:fldSimple w:instr=" ${code.replaceAll('"', '&quot;')} ">${r('1')}</w:fldSimple>`).join('')),
  p(`<w:ins ${change}>${r('new')}</w:ins><w:del ${change}><w:r><w:delText>old</w:delText></w:r></w:del><w:hyperlink r:id="link" w:anchor="M">${r('l')}</w:hyperlink><w:commentRangeStart w:id="0"/>${r('c')}<w:commentRangeEnd w:id="0"/><w:r><w:commentReference w:id="0"/></w:r>`, `<w:rPr><w:ins ${change}/></w:rPr><w:pPrChange ${change}><w:pPr><w:jc w:val="left"/></w:pPr></w:pPrChange>`),
  `<w:tbl><w:tblPr><w:tblStyle w:val="T"/><w:tblW w:w="4000" w:type="dxa"/><w:tblLook w:val="04A0"/></w:tblPr><w:tblGrid><w:gridCol w:w="2000"/><w:gridCol w:w="2000"/></w:tblGrid><w:tr><w:trPr><w:tblHeader/></w:trPr>${cell(p(r('1')), '<w:gridSpan w:val="2"/>')}</w:tr><w:sdt><w:sdtPr/><w:sdtContent><w:tr>${cell(p(r('2')), '<w:vMerge w:val="restart"/>')}${cell(p(r('3')))}</w:tr></w:sdtContent></w:sdt><w:tr>${cell(p(''), '<w:vMerge/>')}${cell(p(r('4')))}</w:tr></w:tbl>`,
  `<w:sdt><w:sdtPr><w:alias w:val="C"/><w:id w:val="5"/><w:dataBinding w:xpath="/a:x[1]/b:title[1]" w:prefixMappings="xmlns:b='http://purl.org/dc/elements/1.1/'" w:storeItemID="{6C3C8BC8-F283-45AE-878A-BAB7291924A1}"/><w:date w:fullDate="2024-01-01T00:00:00Z"><w:dateFormat w:val="d.M.yyyy"/></w:date></w:sdtPr><w:sdtContent>${p(r('1.1.2024'))}</w:sdtContent></w:sdt>`,
  p(`<w:r><mc:AlternateContent><mc:Choice Requires="wps"><w:drawing><wp:anchor distT="0" distB="0" distL="0" distR="0" simplePos="0" relativeHeight="1" behindDoc="0" locked="0" layoutInCell="1" allowOverlap="1"><wp:simplePos x="0" y="0"/><wp:positionH relativeFrom="column"><wp:posOffset>100</wp:posOffset></wp:positionH><wp:positionV relativeFrom="paragraph"><wp:align>top</wp:align></wp:positionV><wp:extent cx="914400" cy="914400"/><wp:wrapSquare wrapText="bothSides"/><wp:docPr id="1" name="N"/><a:graphic><a:graphicData uri="http://schemas.microsoft.com/office/word/2010/wordprocessingShape"><wps:wsp><wps:cNvSpPr txBox="1"/><wps:spPr><a:xfrm><a:off x="0" y="0"/><a:ext cx="914400" cy="914400"/></a:xfrm><a:prstGeom prst="rect"><a:avLst/></a:prstGeom></wps:spPr><wps:txbx><w:txbxContent>${p(r('box'))}</w:txbxContent></wps:txbx><wps:bodyPr/></wps:wsp></a:graphicData></a:graphic></wp:anchor></w:drawing></mc:Choice><mc:Fallback><w:pict><v:rect style="position:absolute;width:72pt;height:72pt"><v:textbox><w:txbxContent>${p(r('box'))}</w:txbxContent></v:textbox></v:rect></w:pict></mc:Fallback></mc:AlternateContent></w:r>`),
  p(`<w:r><w:footnoteReference w:id="2"/></w:r><m:oMath><m:r><m:t>x</m:t></m:r></m:oMath><w:r><w:ruby><w:rubyPr><w:hps w:val="10"/></w:rubyPr><w:rt>${r('t')}</w:rt><w:rubyBase>${r('b')}</w:rubyBase></w:ruby></w:r>`, '<w:sectPr><w:headerReference w:type="default" r:id="header"/><w:pgSz w:w="12240" w:h="15840"/><w:cols w:num="2" w:space="720"/></w:sectPr>'),
  '<w:sectPr><w:pgSz w:w="12240" w:h="15840"/><w:pgMar w:top="1440" w:right="1440" w:bottom="1440" w:left="1440" w:header="720" w:footer="720" w:gutter="0"/></w:sectPr>',
].join('');
const PARTS = {
  styles: `<w:styles><w:docDefaults><w:rPrDefault><w:rPr><w:sz w:val="22"/></w:rPr></w:rPrDefault></w:docDefaults><w:style w:type="paragraph" w:styleId="S"><w:name w:val="S"/><w:basedOn w:val="N"/><w:link w:val="L"/><w:pPr><w:outlineLvl w:val="0"/></w:pPr></w:style><w:style w:type="paragraph" w:default="1" w:styleId="N"><w:name w:val="Normal"/></w:style><w:style w:type="character" w:styleId="L"><w:name w:val="L"/><w:rPr><w:i/></w:rPr></w:style><w:style w:type="table" w:styleId="T"><w:name w:val="T"/><w:tblStylePr w:type="firstRow"><w:rPr><w:b/></w:rPr></w:tblStylePr></w:style></w:styles>`,
  numbering: '<w:numbering><w:abstractNum w:abstractNumId="0"><w:multiLevelType w:val="multilevel"/><w:lvl w:ilvl="0"><w:start w:val="1"/><w:numFmt w:val="decimal"/><w:lvlText w:val="%1."/></w:lvl><w:lvl w:ilvl="1"><w:start w:val="1"/><w:numFmt w:val="lowerRoman"/><w:lvlText w:val="%1.%2"/></w:lvl></w:abstractNum><w:num w:numId="1"><w:abstractNumId w:val="0"/><w:lvlOverride w:ilvl="1"><w:startOverride w:val="3"/></w:lvlOverride></w:num></w:numbering>',
  comments: `<w:comments><w:comment w:id="0" w:author="A" w:date="2024-01-01T00:00:00Z" w:initials="A">${p(r('hm'))}</w:comment></w:comments>`,
  footnotes: `<w:footnotes><w:footnote w:type="separator" w:id="0">${p('<w:r><w:separator/></w:r>')}</w:footnote><w:footnote w:id="2">${p(`<w:r><w:footnoteRef/></w:r>${r('note')}`)}</w:footnote></w:footnotes>`,
  header: `<w:hdr>${p(r('head'))}</w:hdr>`,
  settings: '<w:settings><w:zoom w:percent="100"/><w:defaultTabStop w:val="720"/><w:compat><w:compatSetting w:name="compatibilityMode" w:uri="http://schemas.microsoft.com/office/word" w:val="15"/></w:compat></w:settings>',
};

// Numbers that look random and are the same each time.
function randomOf(seed: number): (below: number) => number {
  let state = seed + 1;
  return (below) => {
    state = Math.imul(state ^ (state >>> 15), 0x2c1b3c6d) + 0x9e3779b9 | 0;
    const mixed = Math.imul(state ^ (state >>> 12), 0x297a2d39);
    return ((mixed ^ (mixed >>> 15)) >>> 0) % below;
  };
}
const VALUES = ['', '-1', '0', '7', '999999999999', 'x', 'NaN', '1.5', '50%', 'auto', 'none', '#', '\u{1f600}'];

const count = (node: XmlNode): number => (isElement(node) ? 1 + node.children.reduce((sum, inner) => sum + count(inner), 0) : 0);
// Does something to the element that comes `at` in the order of the document. `spare` is one from elsewhere.
function damage(root: XmlElement, at: number, random: (below: number) => number, spare: XmlElement): XmlElement {
  let left = at;
  const visit = (element: XmlElement): XmlNode[] => {
    if (left-- !== 0) return [{ ...element, children: element.children.flatMap((node) => (isElement(node) ? visit(node) : [node])) }];
    const names = Object.keys(element.attributes), name = names[random(names.length || 1)];
    switch (random(7)) {
      case 0: return [];
      case 1: return [element, element];
      case 2: return [...element.children];
      case 3: return [spare, element];
      case 4: return [{ ...element, children: [...element.children.slice(1), spare] }];
      case 5: return [{ ...element, attributes: {} }];
      default: return [name ? { ...element, attributes: { ...element.attributes, [name]: VALUES[random(VALUES.length)]! } } : spare];
    }
  };
  return { ...root, children: root.children.flatMap((node) => (isElement(node) ? visit(node) : [node])) };
}
const elementAt = (root: XmlElement, at: number): XmlElement => {
  let left = at, found = root;
  const visit = (element: XmlElement): void => { if (left-- === 0) found = element; for (const node of element.children) if (isElement(node) && left >= 0) visit(node); };
  visit(root);
  return found;
};

// Where two texts part.
function difference(a: string, b: string): string {
  let at = 0;
  while (a[at] === b[at]) at++;
  const near = (text: string): string => text.slice(Math.max(0, at - 60), at + 90);
  return `${near(a)}  →  ${near(b)}`.replaceAll('\n', ' ');
}

const rounds = Number(env['FUZZ'] ?? 100), first = Number(env['SEED'] ?? 1);
test('damaged files are read, and stay as they were read', () => {
  const whole = fileOf(BODY, PARTS, { link: 'https://example.com/' }), names = [MAIN, MAIN, MAIN, ...Object.keys(PARTS).map((name) => `/word/${name}.xml`)];
  const problems: string[] = [], textOf = (file: Package, name: string): string => new TextDecoder().decode(file.data(name));
  for (let seed = first; seed < first + rounds && problems.length < 20; seed++) {
    const random = randomOf(seed), file = Package.read(whole.write());
    for (let i = random(4); i >= 0; i--) {
      const name = names[random(names.length)]!, root = file.xml(name), all = root ? count(root) - 1 : 0;
      if (root && all) file.set(name, file.type(name), damage(root, random(all), random, elementAt(root, random(all) + 1)));
    }
    try {
      const document = readPackage(file);
      labelsOf(document, document.body);
      updateFields(document, { paginate: () => ({ pages: 1, pageOf: () => ({ index: 0, value: 1, text: '1', section: 1, sectionPages: 1 }) }) });
      const once = written(document), twice = written(readPackage(once)), name = once.names.find((part) => textOf(once, part) !== textOf(twice, part));
      if (name) problems.push(`Seed ${seed}, ${name}: ${difference(textOf(once, name), textOf(twice, name))}`);
    } catch (error) {
      if (!(error instanceof DocumentError)) problems.push(`Seed ${seed}: ${(error as Error).stack?.split('\n').slice(0, 5).join(' ')}`);
    }
  }
  expect(problems).toEqual([]);
}, 60_000);
