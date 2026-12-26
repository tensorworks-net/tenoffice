// The properties of shapes in the binary drawings (MS-ODRAW 2.3), under the names of the specification. A shape has up
// to three tables of them, which only differ in how new the properties in them are; here they are one object, with what
// the file says and nothing else. Values are numbers as they are, or what `KINDS` makes of them.
import { entryOf, setEntry } from '../../entries.ts';
import { bytes, concat, readUtf16, utf16, writeRecord, type OleRecord } from '../records.ts';

type Kind = 'int' | 'uint' | 'fixed' | 'text' | 'bytes' | 'array' | 'blip';

export interface ArtArray {
  readonly size: number;                   // of an element, in bytes
  readonly count: number;
  readonly data: Uint8Array;
}
interface Values { readonly int: number; readonly uint: number; readonly fixed: number; readonly text: string; readonly bytes: Uint8Array; readonly array: ArtArray; readonly blip: number | Uint8Array }

// int: signed. uint: a color or some other set of bits. fixed: 16.16. The others may have data of their own behind the
// table: text (UTF-16), bytes, an array, a picture (or else its number in the list of pictures).
const PROPERTIES = {
  // transform
  rotation: [0x0004, 'fixed'],
  // text
  lTxid: [0x0080, 'uint'], dxTextLeft: [0x0081, 'int'], dyTextTop: [0x0082, 'int'], dxTextRight: [0x0083, 'int'], dyTextBottom: [0x0084, 'int'],
  WrapText: [0x0085, 'int'], anchorText: [0x0087, 'int'], txflTextFlow: [0x0088, 'int'], cdirFont: [0x0089, 'int'], hspNext: [0x008a, 'uint'], txdir: [0x008b, 'int'],
  // WordArt
  gtextUNICODE: [0x00c0, 'text'], gtextAlign: [0x00c2, 'int'], gtextSize: [0x00c3, 'fixed'], gtextSpacing: [0x00c4, 'fixed'], gtextFont: [0x00c5, 'text'],
  gtextCSSFont: [0x00c6, 'text'],
  // pictures
  cropFromTop: [0x0100, 'fixed'], cropFromBottom: [0x0101, 'fixed'], cropFromLeft: [0x0102, 'fixed'], cropFromRight: [0x0103, 'fixed'], pib: [0x0104, 'blip'],
  pibName: [0x0105, 'text'], pibFlags: [0x0106, 'uint'], pictureTransparent: [0x0107, 'uint'], pictureContrast: [0x0108, 'fixed'], pictureBrightness: [0x0109, 'fixed'],
  pictureId: [0x010b, 'uint'], pictureDblCrMod: [0x010c, 'uint'], pictureFillCrMod: [0x010d, 'uint'], pictureLineCrMod: [0x010e, 'uint'], pibPrint: [0x010f, 'blip'],
  pibPrintName: [0x0110, 'text'], pibPrintFlags: [0x0111, 'uint'], movie: [0x0112, 'bytes'], pictureTransparentExt: [0x0115, 'uint'],
  pictureTransparentExtMod: [0x0117, 'uint'], pictureRecolor: [0x011a, 'uint'], pictureRecolorExt: [0x011b, 'uint'], pictureRecolorExtMod: [0x011d, 'uint'],
  // geometry
  geoLeft: [0x0140, 'int'], geoTop: [0x0141, 'int'], geoRight: [0x0142, 'int'], geoBottom: [0x0143, 'int'], shapePath: [0x0144, 'int'],
  pVertices: [0x0145, 'array'], pSegmentInfo: [0x0146, 'array'], adjustValue: [0x0147, 'int'], adjust2Value: [0x0148, 'int'], adjust3Value: [0x0149, 'int'],
  adjust4Value: [0x014a, 'int'], adjust5Value: [0x014b, 'int'], adjust6Value: [0x014c, 'int'], adjust7Value: [0x014d, 'int'], adjust8Value: [0x014e, 'int'],
  pConnectionSites: [0x0151, 'array'], pConnectionSitesDir: [0x0152, 'array'], xLimo: [0x0153, 'int'], yLimo: [0x0154, 'int'], pAdjustHandles: [0x0155, 'array'],
  pGuides: [0x0156, 'array'], pInscribe: [0x0157, 'array'], cxk: [0x0158, 'int'],
  // fill
  fillType: [0x0180, 'int'], fillColor: [0x0181, 'uint'], fillOpacity: [0x0182, 'fixed'], fillBackColor: [0x0183, 'uint'], fillBackOpacity: [0x0184, 'fixed'],
  fillCrMod: [0x0185, 'uint'], fillBlip: [0x0186, 'blip'], fillBlipName: [0x0187, 'text'], fillBlipFlags: [0x0188, 'uint'], fillWidth: [0x0189, 'int'],
  fillHeight: [0x018a, 'int'], fillAngle: [0x018b, 'fixed'], fillFocus: [0x018c, 'int'], fillToLeft: [0x018d, 'fixed'], fillToTop: [0x018e, 'fixed'],
  fillToRight: [0x018f, 'fixed'], fillToBottom: [0x0190, 'fixed'], fillRectLeft: [0x0191, 'int'], fillRectTop: [0x0192, 'int'], fillRectRight: [0x0193, 'int'],
  fillRectBottom: [0x0194, 'int'], fillDztype: [0x0195, 'int'], fillShadePreset: [0x0196, 'int'], fillShadeColors: [0x0197, 'array'], fillOriginX: [0x0198, 'fixed'],
  fillOriginY: [0x0199, 'fixed'], fillShapeOriginX: [0x019a, 'fixed'], fillShapeOriginY: [0x019b, 'fixed'], fillShadeType: [0x019c, 'uint'],
  fillColorExt: [0x019e, 'uint'], fillColorExtMod: [0x01a0, 'uint'], fillBackColorExt: [0x01a2, 'uint'], fillBackColorExtMod: [0x01a4, 'uint'],
  // line
  lineColor: [0x01c0, 'uint'], lineOpacity: [0x01c1, 'fixed'], lineBackColor: [0x01c2, 'uint'], lineCrMod: [0x01c3, 'uint'], lineType: [0x01c4, 'int'],
  lineFillBlip: [0x01c5, 'blip'], lineFillBlipName: [0x01c6, 'text'], lineFillBlipFlags: [0x01c7, 'uint'], lineFillWidth: [0x01c8, 'int'],
  lineFillHeight: [0x01c9, 'int'], lineFillDztype: [0x01ca, 'int'], lineWidth: [0x01cb, 'int'], lineMiterLimit: [0x01cc, 'fixed'], lineStyle: [0x01cd, 'int'],
  lineDashing: [0x01ce, 'int'], lineDashStyle: [0x01cf, 'array'], lineStartArrowhead: [0x01d0, 'int'], lineEndArrowhead: [0x01d1, 'int'],
  lineStartArrowWidth: [0x01d2, 'int'], lineStartArrowLength: [0x01d3, 'int'], lineEndArrowWidth: [0x01d4, 'int'], lineEndArrowLength: [0x01d5, 'int'],
  lineJoinStyle: [0x01d6, 'int'], lineEndCapStyle: [0x01d7, 'int'], lineColorExt: [0x01d9, 'uint'], lineColorExtMod: [0x01db, 'uint'],
  lineBackColorExt: [0x01dd, 'uint'], lineBackColorExtMod: [0x01df, 'uint'],
  // shadow
  shadowType: [0x0200, 'int'], shadowColor: [0x0201, 'uint'], shadowHighlight: [0x0202, 'uint'], shadowCrMod: [0x0203, 'uint'], shadowOpacity: [0x0204, 'fixed'],
  shadowOffsetX: [0x0205, 'int'], shadowOffsetY: [0x0206, 'int'], shadowSecondOffsetX: [0x0207, 'int'], shadowSecondOffsetY: [0x0208, 'int'],
  shadowScaleXToX: [0x0209, 'fixed'], shadowScaleYToX: [0x020a, 'fixed'], shadowScaleXToY: [0x020b, 'fixed'], shadowScaleYToY: [0x020c, 'fixed'],
  shadowPerspectiveX: [0x020d, 'fixed'], shadowPerspectiveY: [0x020e, 'fixed'], shadowWeight: [0x020f, 'int'],
  shadowOriginX: [0x0210, 'fixed'], shadowOriginY: [0x0211, 'fixed'], shadowColorExt: [0x0212, 'uint'], shadowColorExtMod: [0x0214, 'uint'],
  shadowHighlightExt: [0x0216, 'uint'], shadowHighlightExtMod: [0x0218, 'uint'], shadowSoftness: [0x021c, 'int'],
  // perspective
  perspectiveType: [0x0240, 'int'], perspectiveOffsetX: [0x0241, 'int'], perspectiveOffsetY: [0x0242, 'int'], perspectiveScaleXToX: [0x0243, 'fixed'],
  perspectiveScaleYToX: [0x0244, 'fixed'], perspectiveScaleXToY: [0x0245, 'fixed'], perspectiveScaleYToY: [0x0246, 'fixed'], perspectivePerspectiveX: [0x0247, 'fixed'],
  perspectivePerspectiveY: [0x0248, 'fixed'], perspectiveWeight: [0x0249, 'int'], perspectiveOriginX: [0x024a, 'fixed'], perspectiveOriginY: [0x024b, 'fixed'],
  // depth
  c3DSpecularAmt: [0x0280, 'fixed'], c3DDiffuseAmt: [0x0281, 'fixed'], c3DShininess: [0x0282, 'int'], c3DEdgeThickness: [0x0283, 'int'],
  c3DExtrudeForward: [0x0284, 'int'], c3DExtrudeBackward: [0x0285, 'int'], c3DExtrusionColor: [0x0287, 'uint'], c3DCrMod: [0x0288, 'uint'],
  c3DExtrusionColorExt: [0x0289, 'uint'], c3DExtrusionColorExtMod: [0x028b, 'uint'],
  c3DYRotationAngle: [0x02c0, 'fixed'], c3DXRotationAngle: [0x02c1, 'fixed'], c3DRotationAxisX: [0x02c2, 'int'], c3DRotationAxisY: [0x02c3, 'int'],
  c3DRotationAxisZ: [0x02c4, 'int'], c3DRotationAngle: [0x02c5, 'fixed'], c3DRotationCenterX: [0x02c6, 'fixed'], c3DRotationCenterY: [0x02c7, 'fixed'],
  c3DRotationCenterZ: [0x02c8, 'int'], c3DRenderMode: [0x02c9, 'int'], c3DTolerance: [0x02ca, 'int'], c3DXViewpoint: [0x02cb, 'int'], c3DYViewpoint: [0x02cc, 'int'],
  c3DZViewpoint: [0x02cd, 'int'], c3DOriginX: [0x02ce, 'fixed'], c3DOriginY: [0x02cf, 'fixed'], c3DSkewAngle: [0x02d0, 'fixed'], c3DSkewAmount: [0x02d1, 'int'],
  c3DAmbientIntensity: [0x02d2, 'fixed'], c3DKeyX: [0x02d3, 'int'], c3DKeyY: [0x02d4, 'int'], c3DKeyZ: [0x02d5, 'int'], c3DKeyIntensity: [0x02d6, 'fixed'],
  c3DFillX: [0x02d7, 'int'], c3DFillY: [0x02d8, 'int'], c3DFillZ: [0x02d9, 'int'], c3DFillIntensity: [0x02da, 'fixed'],
  // shape
  hspMaster: [0x0301, 'uint'], cxstyle: [0x0303, 'int'], bWMode: [0x0304, 'int'], bWModePureBW: [0x0305, 'int'], bWModeBW: [0x0306, 'int'],
  idDiscussAnchor: [0x0307, 'uint'], dgmLayout: [0x0309, 'int'], dgmNodeKind: [0x030a, 'int'], dgmLayoutMRU: [0x030b, 'int'], equationXML: [0x030c, 'text'],
  // callouts
  dxyCalloutGap: [0x0341, 'int'], spcoa: [0x0342, 'int'], spcod: [0x0343, 'int'], dxyCalloutDropSpecified: [0x0344, 'int'], dxyCalloutLengthSpecified: [0x0345, 'int'],
  // the shape among others
  wzName: [0x0380, 'text'], wzDescription: [0x0381, 'text'], pihlShape: [0x0382, 'bytes'], pWrapPolygonVertices: [0x0383, 'array'], dxWrapDistLeft: [0x0384, 'int'],
  dyWrapDistTop: [0x0385, 'int'], dxWrapDistRight: [0x0386, 'int'], dyWrapDistBottom: [0x0387, 'int'], lidRegroup: [0x0388, 'uint'], wzTooltip: [0x038d, 'text'],
  wzScript: [0x038e, 'text'], posh: [0x038f, 'int'], posrelh: [0x0390, 'int'], posv: [0x0391, 'int'], posrelv: [0x0392, 'int'], pctHR: [0x0393, 'int'],
  alignHR: [0x0394, 'int'], dxHeightHR: [0x0395, 'int'], dxWidthHR: [0x0396, 'int'], wzScriptExtAttr: [0x0397, 'text'], scriptLang: [0x0398, 'int'],
  wzScriptLangAttr: [0x039a, 'text'], borderTopColor: [0x039b, 'uint'], borderLeftColor: [0x039c, 'uint'], borderBottomColor: [0x039d, 'uint'],
  borderRightColor: [0x039e, 'uint'], tableProperties: [0x039f, 'uint'], tableRowProperties: [0x03a0, 'array'], wzWebBot: [0x03a5, 'text'], metroBlob: [0x03a9, 'bytes'],
  dhgt: [0x03aa, 'uint'], pctHoriz: [0x07c0, 'int'], pctVert: [0x07c1, 'int'], pctHorizPos: [0x07c2, 'int'], pctVertPos: [0x07c3, 'int'], sizerelh: [0x07c4, 'int'],
  sizerelv: [0x07c5, 'int'],
  // in the group (2.3.19)
  relRotation: [0x03c4, 'fixed'],
  // names of what the shape was made from in HTML
  wzLineId: [0x0402, 'text'], wzFillId: [0x0403, 'text'], wzPictureId: [0x0404, 'text'], wzPathId: [0x0405, 'text'], wzShadowId: [0x0406, 'text'],
  wzPerspectiveId: [0x0407, 'text'], wzGtextId: [0x0408, 'text'], wzFormulaeId: [0x0409, 'text'], wzHandlesId: [0x040a, 'text'], wzCalloutId: [0x040b, 'text'],
  wzLockId: [0x040c, 'text'], wzTextId: [0x040d, 'text'], wzThreeDId: [0x040e, 'text'],
  // diagrams of Office 2002 and 2003
  dgmt: [0x0500, 'int'], dgmStyle: [0x0501, 'int'], pRelationTbl: [0x0504, 'array'], dgmScaleX: [0x0505, 'fixed'], dgmScaleY: [0x0506, 'fixed'],
  dgmDefaultFontSize: [0x0507, 'int'], dgmConstrainBounds: [0x0508, 'array'], dgmBaseTextScale: [0x0509, 'fixed'],
  // web components, ink, signature lines
  webComponentWzHtml: [0x0680, 'text'], webComponentWzName: [0x0681, 'text'], webComponentWzUrl: [0x0682, 'text'], pInkData: [0x0700, 'bytes'],
  wzSigSetupId: [0x0781, 'text'], wzSigSetupProvId: [0x0782, 'text'], wzSigSetupSuggSigner: [0x0783, 'text'], wzSigSetupSuggSigner2: [0x0784, 'text'],
  wzSigSetupSuggSignerEmail: [0x0785, 'text'], wzSigSetupSignInst: [0x0786, 'text'], wzSigSetupAddlXml: [0x0787, 'text'], wzSigSetupProvUrl: [0x0788, 'text'],
} as const satisfies Readonly<Record<string, readonly [id: number, kind: Kind]>>;

// Those that are true or false share a number, a bit for each, from the lowest. The upper half of it says which are set.
const FLAGS = {
  0x007f: ['fLockAgainstGrouping', 'fLockAdjustHandles', 'fLockText', 'fLockVertices', 'fLockCropping', 'fLockAgainstSelect', 'fLockPosition', 'fLockAspectRatio', 'fLockRotation', 'fLockAgainstUngrouping'],
  0x00bf: [, 'fFitShapeToText', , 'fAutoTextMargin', 'fSelectText'],
  0x00ff: ['gtextFStrikethrough', 'gtextFSmallcaps', 'gtextFShadow', 'gtextFUnderline', 'gtextFItalic', 'gtextFBold', 'gtextFDxMeasure', 'gtextFNormalize', 'gtextFBestFit',
    'gtextFShrinkFit', 'gtextFStretch', 'gtextFTight', 'gtextFKern', 'gtextFVertical', 'fGtext', 'gtextFReverseRows'],
  0x013f: ['fPictureActive', 'fPictureBiLevel', 'fPictureGray', 'fNoHitTestPicture', 'fLooping', 'fRewind', 'fPicturePreserveGrays'],
  0x017f: ['fFillOK', 'fFillShadeShapeOK', 'fGtextOK', 'fLineOK', 'f3DOK', 'fShadowOK', , 'fSoftEdgeOK', 'fGlowOK', 'fReflectionOK'],
  0x01bf: ['fNoFillHitTest', 'fillUseRect', 'fillShape', 'fHitTestFill', 'fFilled', 'fUseShapeAnchor', 'fRecolorFillAsPicture'],
  0x01ff: ['fNoLineDrawDash', 'fLineFillShape', 'fHitTestLine', 'fLine', 'fArrowheadsOK', 'fInsetPenOK', 'fInsetPen', , , 'fLineOpaqueBackColor'],
  0x023f: ['fshadowObscured', 'fShadow', 'fInnerShadow'],
  0x027f: ['fPerspective'],
  0x02bf: ['fc3DLightFace', 'fc3DUseExtrusionColor', 'fc3DMetallic', 'f3D'],
  0x02ff: ['fc3DFillHarsh', 'fc3DKeyHarsh', 'fc3DParallel', 'fc3DRotationCenterAuto', 'fc3DConstrainRotation'],
  0x033f: ['fBackground', , 'fInitiator', 'fLockShapeType', 'fPreferRelativeResize', 'fOleIcon', 'fFlipVOverride', 'fFlipHOverride', 'fPolicyBarcode', 'fPolicyLabel'],
  0x037f: ['fCalloutLengthSpecified', 'fCalloutDropAuto', 'fCalloutMinusY', 'fCalloutMinusX', 'fCalloutTextBorder', 'fCalloutAccentBar', 'fCallout'],
  0x03bf: ['fPrint', 'fHidden', 'fOneD', 'fIsButton', 'fOnDblClickNotify', 'fBehindDocument', 'fEditedWrap', 'fScriptAnchor', 'fReallyHidden', 'fAllowOverlap',
    'fUserDrawn', 'fHorizRule', 'fNoshadeHR', 'fStandardHR', 'fIsBullet', 'fLayoutInCell'],
  0x053f: ['fPseudoInline', 'fDoLayout', 'fReverse', 'fDoFormat'],
  0x06bf: ['fIsWebComponent'],
  0x073f: ['fRenderInk', 'fRenderShape', 'fHitTestInk', 'fInkAnnotation'],
  0x07bf: ['fIsSignatureLine', 'fSigSetupSignInstSet', 'fSigSetupAllowComments', 'fSigSetupShowSignDate'],
} as const;

type Properties = typeof PROPERTIES;
type FlagName = Exclude<(typeof FLAGS)[keyof typeof FLAGS][number], undefined>;
export type ArtProps = { readonly [Name in keyof Properties]?: Values[Properties[Name][1]] } & { readonly [Name in FlagName]?: boolean };

const BY_ID: ReadonlyMap<number, readonly [name: string, kind: Kind]> = new Map(Object.entries(PROPERTIES).map(([name, [id, kind]]) => [id, [name, kind]]));
const FLAG_IDS: readonly (readonly [id: number, names: readonly (string | undefined)[]])[] = Object.entries(FLAGS).map(([id, names]) => [Number(id), names]);
const FLAGS_BY_ID = new Map(FLAG_IDS);

// What the value of a property is, for formats that have these as text.
const NAMES: ReadonlyMap<string, Kind | 'flag'> = new Map([
  ...Object.entries(PROPERTIES).map(([name, [, kind]]): [string, Kind] => [name, kind]), ...Object.values(FLAGS).flat().flatMap((name): [string, 'flag'][] => (name ? [[name, 'flag']] : [])),
]);
export const kindOf = (name: string): Kind | 'flag' | undefined => NAMES.get(name);

export const ADJUSTMENTS = ['adjustValue', 'adjust2Value', 'adjust3Value', 'adjust4Value', 'adjust5Value', 'adjust6Value', 'adjust7Value', 'adjust8Value'] as const;

// ---- reading ----

export const PRIMARY = 0xf00b, SECONDARY = 0xf121, TERTIARY = 0xf122;
const ENTRY = 6, COMPLEX = 0x8000, IS_BLIP = 0x4000;
const TRUNCATED = 0xfff0;                  // elements of which only the lower half was written

// The properties of one table. The record's instance is their number; what they have beyond a number follows them all.
export function readProperties(record: OleRecord): ArtProps {
  const { data } = record, view = new DataView(data.buffer, data.byteOffset, data.length);
  const count = Math.min(record.instance, Math.floor(data.length / ENTRY));
  const props: Record<string, unknown> = {};
  let next = count * ENTRY;
  for (let i = 0; i < count; i++) {
    const word = view.getUint16(i * ENTRY, true), id = word & 0x3fff, value = view.getUint32(i * ENTRY + 2, true);
    let own: Uint8Array | undefined;
    if (word & COMPLEX) {
      const length = lengthOf(data, next, value, BY_ID.get(id)?.[1]);
      own = data.subarray(next, next + length);
      next += length;
    }
    const flags = FLAGS_BY_ID.get(id);
    flags?.forEach((name, bit) => { if (name && value & (0x10000 << bit)) setEntry(props, name, (value & (1 << bit)) !== 0); });
    const known = BY_ID.get(id);
    if (known) setEntry(props, known[0], VALUES[known[1]](value, own) ?? entryOf(props, known[0]));
  }
  return props;
}

// Arrays are announced with or without their own six bytes of header, as it happens (Office itself is of two minds).
function lengthOf(data: Uint8Array, at: number, announced: number, kind: Kind | undefined): number {
  if (kind !== 'array' || announced === 0 || at + 6 > data.length) return announced;
  const count = data[at]! | (data[at + 1]! << 8), size = data[at + 4]! | (data[at + 5]! << 8);
  const content = count * (size === TRUNCATED ? 4 : size);
  return announced === content ? content + 6 : announced;
}

const VALUES: { readonly [K in Kind]: (value: number, own: Uint8Array | undefined) => Values[K] | undefined } = {
  int: (value) => value | 0,
  uint: (value) => value,
  fixed: (value) => (value | 0) / 65536,
  text: (_, own) => own && readUtf16(own),
  bytes: (_, own) => own,
  array: (_, own) => {
    if (!own || own.length < 6) return undefined;
    const count = own[0]! | (own[1]! << 8), given = own[4]! | (own[5]! << 8), size = given === TRUNCATED ? 4 : given;
    return size ? { size, count: Math.min(count, Math.floor((own.length - 6) / size)), data: own.subarray(6) } : undefined;
  },
  blip: (value, own) => own ?? value,
};

// ---- writing ----

export const artArray = (size: number, items: readonly Uint8Array[]): ArtArray => ({ size, count: items.length, data: concat(items) });

// The table's record. Properties are in the order of their numbers, their data after them in the same order.
export function writeProperties(props: ArtProps, type = PRIMARY): Uint8Array<ArrayBuffer> {
  const entries: { readonly id: number; readonly value: number; readonly own?: Uint8Array; readonly blip?: boolean }[] = [];
  for (const [name, value] of Object.entries(props)) {
    const known = entryOf(PROPERTIES as Readonly<Record<string, readonly [number, Kind]>>, name);
    if (!known || value === undefined) continue;
    const [id, kind] = known;
    if (typeof value === 'number') entries.push({ id, value: Math.round(kind === 'fixed' ? value * 65536 : value), blip: kind === 'blip' });
    else {
      const own = typeof value === 'string' ? utf16(value, true) : value instanceof Uint8Array ? value
        : concat([bytes('u2', (value as ArtArray).count, (value as ArtArray).count, (value as ArtArray).size), (value as ArtArray).data]);
      entries.push({ id, value: own.length, own, blip: kind === 'blip' });
    }
  }
  for (const [id, names] of FLAG_IDS) {
    let value = 0;
    names.forEach((name, bit) => {
      const set = name === undefined ? undefined : entryOf(props as Readonly<Record<string, unknown>>, name);
      if (set !== undefined) value += 0x10000 * 2 ** bit + (set ? 2 ** bit : 0);
    });
    if (value) entries.push({ id, value });
  }
  entries.sort((a, b) => a.id - b.id);
  return writeRecord(type, [
    ...entries.map(({ id, value, own, blip }) => bytes('u2 u4', id | (own ? COMPLEX : 0) | (own || blip ? IS_BLIP : 0), value)), // Office sets both for whatever follows
    ...entries.flatMap(({ own }) => own ?? []),
  ], { instance: entries.length, version: 3 });
}
