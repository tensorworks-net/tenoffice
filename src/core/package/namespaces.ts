// The XML namespaces of office files, each with the one prefix this library knows it by. The parser renames whatever
// prefix a file uses to these, and takes the "strict" OOXML namespaces for the usual ones, so readers match names
// such as `w:p` and nothing else.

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
  a14: MS + 'drawing/2010/main',
  a15: MS + 'drawing/2012/main',
  a16: MS + 'drawing/2014/main',
  a1611: MS + 'drawing/2016/11/main',
  adec: MS + 'drawing/2017/decorative',
  asvg: MS + 'drawing/2016/SVG/main',
  c14: MS + 'drawing/2007/8/2/chart',
  c15: MS + 'drawing/2012/chart',
  c16: MS + 'drawing/2014/chart',
  c16r2: MS + 'drawing/2015/06/chart',
  c16r3: MS + 'drawing/2017/03/chart',
  cx: MS + 'drawing/2014/chartex',
  cx1: MS + 'drawing/2015/9/8/chartex',
  cs: MS + 'drawing/2012/chartStyle',
  dsp: MS + 'drawing/2008/diagram',
  w14: MS + 'word/2010/wordml',
  w15: MS + 'word/2012/wordml',
  w16: MS + 'word/2018/wordml',
  w16cex: MS + 'word/2018/wordml/cex',
  w16cid: MS + 'word/2016/wordml/cid',
  w16se: MS + 'word/2015/wordml/symex',
  w16du: MS + 'word/2023/wordml/word16du',
  w16sdtdh: MS + 'word/2020/wordml/sdtdatahash',
  wne: MS + 'word/2006/wordml',
  wp14: MS + 'word/2010/wordprocessingDrawing',
  wpc: MS + 'word/2010/wordprocessingCanvas',
  wpg: MS + 'word/2010/wordprocessingGroup',
  wpi: MS + 'word/2010/wordprocessingInk',
  wps: MS + 'word/2010/wordprocessingShape',
  x14: MS + 'spreadsheetml/2009/9/main',
  x14ac: MS + 'spreadsheetml/2009/9/ac',
  x15: MS + 'spreadsheetml/2010/11/main',
  x15ac: MS + 'spreadsheetml/2010/11/ac',
  x16r2: MS + 'spreadsheetml/2015/02/main',
  xcalcf: MS + 'spreadsheetml/2018/calcfeatures',
  xda: MS + 'spreadsheetml/2017/dynamicarray',
  xlrd: MS + 'spreadsheetml/2017/richdata',
  xlrd2: MS + 'spreadsheetml/2017/richdata2',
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
  ac: MS + 'drawing/2013/main/command',
  pc: MS + 'powerpoint/2013/main/command',

  // OpenDocument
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

// This library's prefix for a namespace, or undefined for one it does not know.
export function prefixOf(uri: string): string | undefined {
  const prefix = prefixes.get(uri);
  if (prefix !== undefined || !uri.startsWith(STRICT)) return prefix;
  return strict[uri.slice(STRICT.length)];
}

export const isStrict = (uri: string): boolean => uri.startsWith(STRICT);
