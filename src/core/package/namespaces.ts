// The XML namespaces of office files, each with the one prefix this library knows it by. The parser renames whatever
// prefix a file uses to these, and takes the "strict" OOXML namespaces for the usual ones, so readers match names
// such as `w:p` and nothing else.
import { entryOf } from '../entries.ts';

const OOXML = 'http://schemas.openxmlformats.org/';
const MS = 'http://schemas.microsoft.com/office/';
const ODF = 'urn:oasis:names:tc:opendocument:xmlns:';

export const namespaces: Readonly<Record<string, string>> = {
  xml: 'http://www.w3.org/XML/1998/namespace',
  xsi: 'http://www.w3.org/2001/XMLSchema-instance',
  xsd: 'http://www.w3.org/2001/XMLSchema',

  // Packages
  ct: OOXML + 'package/2006/content-types',
  rel: OOXML + 'package/2006/relationships',
  cp: OOXML + 'package/2006/metadata/core-properties',
  ep: OOXML + 'officeDocument/2006/extended-properties',
  op: OOXML + 'officeDocument/2006/custom-properties',
  vt: OOXML + 'officeDocument/2006/docPropsVTypes',
  dc: 'http://purl.org/dc/elements/1.1/',
  dcterms: 'http://purl.org/dc/terms/',
  dcmitype: 'http://purl.org/dc/dcmitype/',
  mc: OOXML + 'markup-compatibility/2006',
  pkg: MS + '2006/xmlPackage',
  enc: MS + '2006/encryption',
  encp: MS + '2006/keyEncryptor/password',

  // OOXML
  r: OOXML + 'officeDocument/2006/relationships',
  m: OOXML + 'officeDocument/2006/math',
  a: OOXML + 'drawingml/2006/main',
  pic: OOXML + 'drawingml/2006/picture',
  c: OOXML + 'drawingml/2006/chart',
  cdr: OOXML + 'drawingml/2006/chartDrawing',
  dgm: OOXML + 'drawingml/2006/diagram',
  lc: OOXML + 'drawingml/2006/lockedCanvas',
  wp: OOXML + 'drawingml/2006/wordprocessingDrawing',
  xdr: OOXML + 'drawingml/2006/spreadsheetDrawing',
  w: OOXML + 'wordprocessingml/2006/main',
  x: OOXML + 'spreadsheetml/2006/main',
  p: OOXML + 'presentationml/2006/main',
  ds: OOXML + 'officeDocument/2006/customXml',
  sl: OOXML + 'schemaLibrary/2006/main',
  b: OOXML + 'officeDocument/2006/bibliography',

  // Microsoft's extensions
  v: 'urn:schemas-microsoft-com:vml',
  o: 'urn:schemas-microsoft-com:office:office',
  w10: 'urn:schemas-microsoft-com:office:word',
  xvml: 'urn:schemas-microsoft-com:office:excel',
  pvml: 'urn:schemas-microsoft-com:office:powerpoint',
  ss: 'urn:schemas-microsoft-com:office:spreadsheet',
  w03: MS + 'word/2003/wordml',
  wx: MS + 'word/2003/auxHint',
  aml: 'http://schemas.microsoft.com/aml/2001/core',
  a14: MS + 'drawing/2010/main',
  a15: MS + 'drawing/2012/main',
  a16: MS + 'drawing/2014/main',
  a1611: MS + 'drawing/2016/11/main',
  a18hc: MS + 'drawing/2018/hyperlinkcolor',
  aink: MS + 'drawing/2016/ink',
  am3d: MS + 'drawing/2017/model3d',
  ask: MS + 'drawing/2018/sketchyshapes',
  adec: MS + 'drawing/2017/decorative',
  asvg: MS + 'drawing/2016/SVG/main',
  c14: MS + 'drawing/2007/8/2/chart',
  c15: MS + 'drawing/2012/chart',
  c16: MS + 'drawing/2014/chart',
  c16r2: MS + 'drawing/2015/06/chart',
  c16r3: MS + 'drawing/2017/03/chart',
  cx: MS + 'drawing/2014/chartex',
  cx1: MS + 'drawing/2015/9/8/chartex',
  cx2: MS + 'drawing/2015/10/21/chartex',
  cx3: MS + 'drawing/2016/5/9/chartex',
  cx4: MS + 'drawing/2016/5/10/chartex',
  cx5: MS + 'drawing/2016/5/11/chartex',
  cx6: MS + 'drawing/2016/5/12/chartex',
  cx7: MS + 'drawing/2016/5/13/chartex',
  cx8: MS + 'drawing/2016/5/14/chartex',
  cs: MS + 'drawing/2012/chartStyle',
  dsp: MS + 'drawing/2008/diagram',
  dgm14: MS + 'drawing/2010/diagram',
  sle: MS + 'drawing/2010/slicer',
  sle15: MS + 'drawing/2012/slicer',
  tsle: MS + 'drawing/2012/timeslicer',
  we: MS + 'webextensions/webextension/2010/11',
  w14: MS + 'word/2010/wordml',
  w15: MS + 'word/2012/wordml',
  w16: MS + 'word/2018/wordml',
  w16cex: MS + 'word/2018/wordml/cex',
  w16cid: MS + 'word/2016/wordml/cid',
  w16se: MS + 'word/2015/wordml/symex',
  w16du: MS + 'word/2023/wordml/word16du',
  w16sdtdh: MS + 'word/2020/wordml/sdtdatahash',
  w16sdtfl: MS + 'word/2024/wordml/sdtformatlock',
  wne: MS + 'word/2006/wordml',
  wp14: MS + 'word/2010/wordprocessingDrawing',
  wpc: MS + 'word/2010/wordprocessingCanvas',
  wpg: MS + 'word/2010/wordprocessingGroup',
  wpi: MS + 'word/2010/wordprocessingInk',
  wps: MS + 'word/2010/wordprocessingShape',
  x12ac: MS + 'spreadsheetml/2011/1/ac',
  x14: MS + 'spreadsheetml/2009/9/main',
  x14ac: MS + 'spreadsheetml/2009/9/ac',
  x15: MS + 'spreadsheetml/2010/11/main',
  x15ac: MS + 'spreadsheetml/2010/11/ac',
  x16r2: MS + 'spreadsheetml/2015/02/main',
  x16r3: MS + 'spreadsheetml/2018/08/main',
  xfpb: MS + 'spreadsheetml/2022/featurepropertybag',
  xcalcf: MS + 'spreadsheetml/2018/calcfeatures',
  xda: MS + 'spreadsheetml/2017/dynamicarray',
  xdr14: MS + 'excel/2010/spreadsheetDrawing',
  xlrd: MS + 'spreadsheetml/2017/richdata',
  xlrd2: MS + 'spreadsheetml/2017/richdata2',
  xlrdwi: MS + 'spreadsheetml/2020/richdatawebimage',
  xlrvrel: MS + 'spreadsheetml/2022/richvaluerel',
  xlwcv: MS + 'spreadsheetml/2024/workbookCompatibilityVersion',
  xltc: MS + 'spreadsheetml/2018/threadedcomments',
  xm: MS + 'excel/2006/main',
  xr: MS + 'spreadsheetml/2014/revision',
  xr2: MS + 'spreadsheetml/2015/revision2',
  xr3: MS + 'spreadsheetml/2016/revision3',
  xr6: MS + 'spreadsheetml/2016/revision6',
  xr10: MS + 'spreadsheetml/2016/revision10',
  p14: MS + 'powerpoint/2010/main',
  p15: MS + 'powerpoint/2012/main',
  p16r3: MS + 'powerpoint/2017/3/main',
  p159: MS + 'powerpoint/2015/09/main',
  p188: MS + 'powerpoint/2018/8/main',
  psez: MS + 'powerpoint/2016/sectionzoom',
  pslz: MS + 'powerpoint/2016/slidezoom',
  psuz: MS + 'powerpoint/2016/summaryzoom',
  ac: MS + 'drawing/2013/main/command',
  pc: MS + 'powerpoint/2013/main/command',
  vis: MS + 'visio/2012/main',
  vist: MS + 'visio/2012/theme',
  vdx: 'http://schemas.microsoft.com/visio/2003/core',
  vx: 'http://schemas.microsoft.com/visio/2006/extension',
  v14: MS + 'visio/2010/extension',

  // OpenDocument
  rdf: 'http://www.w3.org/1999/02/22-rdf-syntax-ns#',
  odf: 'http://docs.oasis-open.org/ns/office/1.2/meta/odf#',
  office: ODF + 'office:1.0',
  meta: ODF + 'meta:1.0',
  config: ODF + 'config:1.0',
  text: ODF + 'text:1.0',
  table: ODF + 'table:1.0',
  draw: ODF + 'drawing:1.0',
  dr3d: ODF + 'dr3d:1.0',
  chart: ODF + 'chart:1.0',
  form: ODF + 'form:1.0',
  script: ODF + 'script:1.0',
  style: ODF + 'style:1.0',
  number: ODF + 'datastyle:1.0',
  anim: ODF + 'animation:1.0',
  presentation: ODF + 'presentation:1.0',
  manifest: ODF + 'manifest:1.0',
  db: ODF + 'database:1.0',
  fo: ODF + 'xsl-fo-compatible:1.0',
  svg: ODF + 'svg-compatible:1.0',
  smil: ODF + 'smil-compatible:1.0',
  of: ODF + 'of:1.2',
  loext: 'urn:org:documentfoundation:names:experimental:office:xmlns:loext:1.0',
  calcext: 'urn:org:documentfoundation:names:experimental:calc:xmlns:calcext:1.0',
  drawooo: 'http://openoffice.org/2010/draw',
  tableooo: 'http://openoffice.org/2009/table',
  officeooo: 'http://openoffice.org/2009/office',
  chartooo: 'http://openoffice.org/2010/chart',
  textooo: 'http://openoffice.org/2013/office',
  field: 'urn:openoffice:names:experimental:ooo-ms-interop:xmlns:field:1.0',
  formx: 'urn:openoffice:names:experimental:ooxml-odf-interop:xmlns:form:1.0',
  css3t: 'http://www.w3.org/TR/css3-text/',
  rdfa: 'http://docs.oasis-open.org/opendocument/meta/rdfa#',
  oooc: 'http://openoffice.org/2004/calc',
  ooow: 'http://openoffice.org/2004/writer',
  ooo: 'http://openoffice.org/2004/office',

  xhtml: 'http://www.w3.org/1999/xhtml',
  xlink: 'http://www.w3.org/1999/xlink',
  math: 'http://www.w3.org/1998/Math/MathML',
  xforms: 'http://www.w3.org/2002/xforms',
  dom: 'http://www.w3.org/2001/xml-events',
  grddl: 'http://www.w3.org/2003/g/data-view#',
};

const prefixes = new Map(Object.entries(namespaces).map(([prefix, uri]) => [uri, prefix]));

// ISO "strict" files use other addresses for the same vocabulary.
const strict: Readonly<Record<string, string>> = {
  'officeDocument/relationships': 'r',
  'officeDocument/math': 'm',
  'officeDocument/extendedProperties': 'ep',
  'officeDocument/customProperties': 'op',
  'officeDocument/docPropsVTypes': 'vt',
  'officeDocument/customXml': 'ds',
  'officeDocument/bibliography': 'b',
  'schemaLibrary/main': 'sl',
  'drawingml/main': 'a',
  'drawingml/picture': 'pic',
  'drawingml/chart': 'c',
  'drawingml/chartDrawing': 'cdr',
  'drawingml/diagram': 'dgm',
  'drawingml/lockedCanvas': 'lc',
  'drawingml/wordprocessingDrawing': 'wp',
  'drawingml/spreadsheetDrawing': 'xdr',
  'wordprocessingml/main': 'w',
  'spreadsheetml/main': 'x',
  'presentationml/main': 'p',
};
const STRICT = 'http://purl.oclc.org/ooxml/';

// OpenDocument before it was a standard: OpenOffice.org 1 and 2 beta, and those who followed them.
const DRAFTS = ['urn:oasis:names:tc:openoffice:xmlns:', 'http://openoffice.org/2000/'];
const drafts: Readonly<Record<string, string>> = {
  'http://www.w3.org/1999/XSL/Format': 'fo',
  'http://www.w3.org/2000/svg': 'svg',
  'http://www.w3.org/2001/SMIL20': 'smil',
  'http://www.w3.org/2001/SMIL20/': 'smil',
  'urn:openoffice:names:experimental:ooxml-odf-interop:xmlns:field:1.0': 'field',
  'http://schemas.openxmlformats.org/spreadsheetml/2006/5/main': 'x', // betas of Office 2007
  'http://schemas.microsoft.com/office/excel/2006/2': 'x',
  'http://schemas.microsoft.com/office/word/2003/wordml/sp2': 'w03',
  'urn:schemas-microsoft-com:vmd': 'v', // broken VML declaration in ofz9934-1.docx
  'http://schemas.openxmlformats.org/drawingml/2006/3/main': 'a',
  'http://schemas.microsoft.com/office/word/2010/11/wordml': 'w15', // the preview of Office 2013
  'http://schemas.microsoft.com/office/visio/2011/1/core': 'vis',
};

function draftPrefix(uri: string): string | undefined {
  const start = DRAFTS.find((address) => uri.startsWith(address));
  return start === undefined ? entryOf(drafts, uri) : prefixes.get(`${ODF}${uri.slice(start.length).replace(/:1\.0$/, '')}:1.0`);
}

// This library's prefix for a namespace, or undefined for one it does not know.
export function prefixOf(uri: string): string | undefined {
  return prefixes.get(uri) ?? (uri.startsWith(STRICT) ? entryOf(strict, uri.slice(STRICT.length)) : draftPrefix(uri));
}

export const isStrict = (uri: string): boolean => uri.startsWith(STRICT);

// Whether Office may meet an element of this name in its files. OpenDocument's, which a document read from such a file
// keeps, make it refuse them. Those of namespaces unknown here come with their declaration, and may be anything.
const OFFICE = /^(http:\/\/schemas\.(openxmlformats\.org|microsoft\.com)\/|urn:schemas-microsoft-com:)/;
export const isOffice = (name: string): boolean => OFFICE.test(entryOf(namespaces, name.slice(0, Math.max(0, name.indexOf(':')))) ?? OOXML);
