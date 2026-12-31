// XML that the model has no place for. `leftover` takes out of an element all that the readers here understand; what
// remains, with the elements around it, is the `extra` of the object that was read. `withExtra` lays it over the element
// that is written for the object, so everything ends up in its place again:
//
//   <a:rPr b="1" kumimoji="1"><a:solidFill/><a:extLst>…</a:extLst></a:rPr>  leaves  <a:rPr kumimoji="1"><a:extLst>…</a:extLst></a:rPr>
import { entryOf, setEntry } from '../../entries.ts';
import { attribute, elements, isElement, parseXml, xml, type XmlElement, type XmlNode } from '../../package/xml.ts';
import { keepXml, restoreXml, type ReadContext, type WriteContext } from './context.ts';
import { localName } from './values.ts';

const FILLS = 'noFill solidFill gradFill blipFill pattFill grpFill';
const EFFECTS = 'effectLst effectDag';
const LINK = '@r:id @action @tooltip @invalidUrl @history @tgtFrame >extLst';
const LOCKS = '@noGrp @noSelect @noRot @noChangeAspect @noMove @noResize @noEditPoints @noAdjustHandles @noChangeArrowheads @noChangeShapeType '
  + '@noTextEdit @noCrop @noUngrp @noDrilldown';
const PARAGRAPH = '@marL @marR @lvl @indent @algn @defTabSz @rtl @eaLnBrk @fontAlgn @latinLnBrk @hangingPunct lnSpc spcBef spcAft '
  + 'buClrTx buClr buSzTx buSzPct buSzPts buFontTx buFont buNone buAutoNum buChar buBlip tabLst';
const CHARACTERS = `@lang @altLang @sz @b @i @u @strike @kern @cap @spc @baseline @noProof @dirty @err @smtClean @smtId @bmk ln ${FILLS} ${EFFECTS} highlight `
  + 'uLnTx uLn uFillTx uFill latin ea cs sym >hlinkClick >hlinkMouseOver';

// What the model has of each element: '@name' an attribute, 'name' a child with all that is in it, '>name' a child that
// is looked into. An element that is not here is not understood at all.
const UNDERSTOOD: Readonly<Record<string, string>> = {
  // drawings
  sp: '@useBgFill @textlink >nvSpPr >spPr style txBody txXfrm txSp',
  wsp: '>cNvPr >cNvSpPr >cNvCnPr >spPr style txbx linkedTxbx bodyPr',
  cxnSp: '>nvCxnSpPr >spPr style',
  pic: '>nvPicPr blipFill >spPr style',
  grpSp: '>nvGrpSpPr >cNvPr >cNvGrpSpPr >grpSpPr sp wsp pic grpSp cxnSp graphicFrame contentPart AlternateContent',
  wgp: '>cNvPr >cNvGrpSpPr >grpSpPr sp wsp pic grpSp cxnSp graphicFrame contentPart AlternateContent',
  wpc: 'bg whole sp wsp pic wgp grpSp cxnSp graphicFrame contentPart AlternateContent',
  lockedCanvas: '>nvGrpSpPr >grpSpPr sp txSp pic grpSp cxnSp graphicFrame AlternateContent',
  graphicFrame: '>nvGraphicFramePr >cNvPr >cNvFrPr xfrm graphic',
  contentPart: '@r:id @bwMode >nvContentPartPr xfrm',
  control: '@spid >pic',
  nvContentPartPr: '>cNvPr >cNvContentPartPr nvPr',
  cNvContentPartPr: 'cpLocks',
  nvSpPr: '>cNvPr >cNvSpPr >nvPr',
  nvCxnSpPr: '>cNvPr >cNvCxnSpPr >nvPr',
  nvPicPr: '>cNvPr >cNvPicPr >nvPr',
  nvGrpSpPr: '>cNvPr >cNvGrpSpPr >nvPr',
  nvGraphicFramePr: '>cNvPr >cNvGraphicFramePr >nvPr',
  cNvPr: '@id @name @descr @title @hidden >hlinkClick >hlinkHover >extLst',
  docPr: '@id @name @descr @title @hidden >hlinkClick >hlinkHover >extLst',
  cNvSpPr: '@txBox >spLocks',
  cNvCnPr: 'stCxn endCxn >cxnSpLocks',
  cNvCxnSpPr: 'stCxn endCxn >cxnSpLocks',
  cNvPicPr: '>picLocks',
  cNvGrpSpPr: '@bwMode >grpSpLocks', // bwMode belongs on grpSpPr, never on the nonvisual properties
  cNvGraphicFramePr: '>graphicFrameLocks',
  spLocks: LOCKS, cxnSpLocks: LOCKS, picLocks: LOCKS, grpSpLocks: LOCKS, graphicFrameLocks: LOCKS,
  nvPr: 'ph audioFile videoFile wavAudioFile quickTimeFile >extLst',
  hlinkClick: LINK, hlinkHover: LINK, hlinkMouseOver: LINK,
  spPr: `@bwMode xfrm custGeom prstGeom ${FILLS} ln ${EFFECTS} scene3d sp3d`,
  grpSpPr: `@bwMode xfrm ${FILLS} ${EFFECTS} scene3d`,
  extLst: '',
  theme: '@name themeElements',

  // looks
  blip: '@r:embed @r:link alphaModFix lum grayscl biLevel duotone clrChange >extLst',
  ln: `@w @cap @cmpd @algn ${FILLS} prstDash custDash round bevel miter headEnd tailEnd`,
  effectLst: 'blur fillOverlay glow innerShdw outerShdw prstShdw reflection softEdge',

  // text
  bodyPr: '@rot @spcFirstLastPara @vertOverflow @horzOverflow @vert @wrap @lIns @tIns @rIns @bIns @numCol @spcCol @rtlCol @anchor @anchorCtr @upright @fromWordArt '
    + 'prstTxWarp noAutofit normAutofit spAutoFit scene3d sp3d >flatTx',
  flatTx: '',
  pPr: PARAGRAPH, defPPr: `${PARAGRAPH} defRPr`,
  rPr: CHARACTERS, defRPr: CHARACTERS, endParaRPr: CHARACTERS,

  // tables
  tblPr: `@rtl @firstRow @firstCol @lastRow @lastCol @bandRow @bandCol ${FILLS} ${EFFECTS} tableStyle tableStyleId`,
  tcPr: `@marL @marR @marT @marB @vert @anchor @anchorCtr @horzOverflow lnL lnR lnT lnB lnTlToBr lnBlToTr ${FILLS}`,
};

// Extensions that are in the model, by their uri.
const EXTENSIONS: ReadonlySet<string> = new Set([
  '{C183D7F6-B498-43B3-948B-1728B52AA6E4}', // adec:decorative
  '{96DAC541-7B7A-43D3-8B79-37D633B846F1}', // asvg:svgBlip
  '{BEBA8EAE-BF5A-486C-A8C5-ECC9F3942E4B}', // a14:imgProps
  '{DAA4B4D4-6D71-4841-9C94-3DE7FCFB9230}', // p14:media
  '{492506CB-EA55-40ED-8210-93AD78D3861E}', // our own: what a picture in a .ppt plays
  '{A12FA001-AC4F-418D-AE19-62706E023703}', // a18hc:hlinkClr
]);

// The one with this uri among an element's extensions, and the list with one that holds this.
export const extension = (parent: XmlElement | undefined, uri: string): XmlElement | undefined =>
  [...elements(parent)].filter((node) => localName(node) === 'extLst').flatMap((list) => [...elements(list)]).find((element) => attribute(element, 'uri') === uri);
export const writeExtension = (uri: string, content: XmlElement): XmlElement => xml('a:extLst', null, xml('a:ext', { uri }, content));

const EMPTY: ReadonlySet<string> = new Set(['extLst', 'custDataLst', 'objectDefaults', 'extraClrSchemeLst']); // say nothing when they are

interface Known {
  readonly attributes: ReadonlySet<string>;
  readonly whole: ReadonlySet<string>;
  readonly inside: ReadonlySet<string>;
}
const known = new Map<string, Known>();

function understood(name: string): Known | undefined {
  const before = known.get(name), text = before ? undefined : entryOf(UNDERSTOOD, name);
  if (text === undefined) return before;
  const starting = (mark: string): Set<string> => new Set(text.split(' ').filter((word) => word.startsWith(mark)).map((word) => word.slice(1)));
  const result = { attributes: starting('@'), inside: starting('>'), whole: new Set(text.split(' ')) };
  known.set(name, result);
  return result;
}

// `also` are children to keep though they are understood in general.
export function leftover(element: XmlElement | undefined, context: ReadContext, also: readonly XmlElement[] = []): string | undefined {
  const rest = element && strip(element);
  if (!rest && !also.length) return undefined;
  return keepXml({ name: element!.name, attributes: rest?.attributes ?? {}, children: [...(rest?.children ?? []), ...also.map(tidy)] }, context);
}

// Every element of a drawing comes by here, and of most nothing is left: only what is left costs anything.
function strip(element: XmlElement): XmlElement | undefined {
  const model = understood(localName(element));
  if (!model) return tidy(element);
  let attributes: Record<string, string> | undefined, children: XmlNode[] | undefined;
  for (const name in element.attributes) {
    if (model.attributes.has(name)) continue;
    const value = entryOf(element.attributes, name);
    if (value) setEntry(attributes ??= {}, name, value);
  }
  for (const node of element.children) {
    if (!isElement(node)) continue;
    // PowerPoint's application properties have no place in a DrawingML picture (image_empty_link.docx).
    if (node.name === 'pic:nvPr' && element.name === 'pic:nvPicPr') continue;
    const name = localName(node);
    if (model.whole.has(name) || (name === 'ext' && EXTENSIONS.has(node.attributes['uri'] ?? ''))) continue;
    if (EMPTY.has(name) && !node.children.length) continue;
    const rest = model.inside.has(name) ? strip(node) : tidy(node);
    if (rest) (children ??= []).push(rest);
  }
  return attributes || children ? { name: element.name, attributes: attributes ?? {}, children: children ?? [] } : undefined;
}

// Without the white space that some programs put between elements.
function tidy(element: XmlElement): XmlElement {
  if (!element.children.some(isElement)) return element;
  return { ...element, children: element.children.filter((node) => typeof node !== 'string' || node.trim()).map((node) => (isElement(node) ? tidy(node) : node)) };
}

const IN_PARAGRAPH = 'lnSpc spcBef spcAft buClrTx buClr buSzTx buSzPct buSzPts buFontTx buFont buNone buAutoNum buChar buBlip tabLst defRPr';
const IN_CHARACTERS = `ln ${FILLS} ${EFFECTS} highlight uLnTx uLn uFillTx uFill latin ea cs sym hlinkClick hlinkMouseOver rtl`;

// The order the schema wants the children in, where something may be left over between those that are written.
const ORDER: Readonly<Record<string, string>> = {
  spPr: `xfrm custGeom prstGeom ${FILLS} ln ${EFFECTS} scene3d sp3d`,
  grpSpPr: `xfrm ${FILLS} ${EFFECTS} scene3d`,
  nvPr: 'ph audioCd wavAudioFile audioFile videoFile quickTimeFile custDataLst',
  ln: `${FILLS} prstDash custDash round bevel miter headEnd tailEnd`,
  effectLst: 'blur fillOverlay glow innerShdw outerShdw prstShdw reflection softEdge',
  bodyPr: 'prstTxWarp noAutofit normAutofit spAutoFit scene3d sp3d flatTx',
  pPr: IN_PARAGRAPH, defPPr: IN_PARAGRAPH,
  rPr: IN_CHARACTERS, defRPr: IN_CHARACTERS, endParaRPr: IN_CHARACTERS,
  tblPr: `${FILLS} ${EFFECTS} tableStyle tableStyleId`,
  tcPr: `lnL lnR lnT lnB lnTlToBr lnBlToTr cell3D ${FILLS} headers`,
  theme: 'themeElements objectDefaults extraClrSchemeLst custClrLst',
  cNvPr: 'hlinkClick hlinkHover',
  docPr: 'hlinkClick hlinkHover',
  graphicFrame: 'nvGraphicFramePr cNvPr cNvFrPr xfrm graphic',
};

// The element with what was left over in its place. Kept XML of another kind of element (a shape of Word's in a slide) is dropped.
export function withExtra(written: XmlElement, extra: string | undefined, context: WriteContext): XmlElement {
  if (!extra) return written;
  const kept = parseXml(`<kept>${restoreXml(extra, context)}</kept>`).children.find((node) => isElement(node) && node.name === written.name);
  return isElement(kept) ? merge(written, kept) : written;
}

function merge(written: XmlElement, kept: XmlElement): XmlElement {
  // XML that is written as it was kept is taken apart, for what comes to stand between its elements.
  const inside = understood(localName(written))?.inside;
  const children = written.children.flatMap((node) => (typeof node === 'object' && 'raw' in node ? parseXml(`<kept>${node.raw}</kept>`).children : [node]));
  for (const node of kept.children) {
    if (!isElement(node)) continue;
    // Only what `leftover` looked into was taken apart; anything else is whole.
    const same = inside?.has(localName(node)) ? children.findIndex((other) => isElement(other) && other.name === node.name) : -1;
    if (same < 0) children.push(node);
    else children[same] = merge(children[same] as XmlElement, node);
  }
  const order = (entryOf(ORDER, localName(written)) ?? '').split(' ');
  const place = (node: XmlNode): number => {
    if (!isElement(node)) return 0;
    const at = order.indexOf(localName(node));
    return localName(node) === 'extLst' ? Infinity : at < 0 ? order.length : at;
  };
  return { name: written.name, attributes: { ...kept.attributes, ...written.attributes }, children: children.sort((a, b) => place(a) - place(b) || 0) };
}
