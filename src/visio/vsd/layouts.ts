// Where the records of binary drawings have the cells of a sheet. A record is a row of the ShapeSheet, or one of its groups of cells:
// first the values of all cells, each at its place; then a byte, and a bit for each cell that says whether it is the shape's own or
// only what it came to in its master or style; then blocks, one for each formula. The bits and the blocks count the cells in the
// order in which Visio's documentation does (VisCellIndices), and so do the lists here.
import { entryOf } from '../../core/entries.ts';

export interface Field {
  readonly cell: string;
  readonly kind: Kind;
  readonly at: number;                     // where, from the start of the record
  readonly bit: number;                    // of a flag
}
// d: a unit and a number, n: a number, b: a byte, w: two of them, h: two signed, p: 10000ths in two of them, i: four, s: a text, r: one in version 5, c: a color, t: how far one can
// see through it, f: a flag, y: a byte that is one, x: nowhere that is known, so only a formula can say it
type Kind = 'd' | 'n' | 'b' | 'w' | 'h' | 'p' | 'i' | 's' | 'r' | 'c' | 't' | 'f' | 'y' | 'x';

export interface Layout {
  readonly fields: readonly (Field | undefined)[]; // by index
  readonly mask: number;
  readonly blocks: number;
}

type Table = Readonly<Record<number, readonly [mask: number, blocks: number, cells: string]>>;

// `-3` skips three numbers that are nobody's.
const CELLS: Table = {
  0x84: [13, 17, 'TheData TheText EventDblClick EventXFMod EventDrop -17 EventMultiDrop'],
  0x85: [31, 35, 'LineWeight:d0 LineColor:c9 LinePattern:b14 Rounding:d15 EndArrowSize:b24 BeginArrow:b25 EndArrow:b26 LineCap:b27 BeginArrowSize:b28 LineColorTrans:t13'],
  0x86: [59, 61, 'FillForegnd:c0 FillBkgnd:c5 FillPattern:b10 ShdwForegnd:c11 ShdwBkgnd:c16 ShdwPattern:b21 FillForegndTrans:t4 FillBkgndTrans:t9 ShdwForegndTrans:t15 ShdwBkgndTrans:t20 '
    + 'ShapeShdwType:b22 ShapeShdwOffsetX:d23 ShapeShdwOffsetY:d32 ShapeShdwObliqueAngle:d41 ShapeShdwScaleFactor:n50'],
  0x87: [88, 92, 'LeftMargin:d0 RightMargin:d9 TopMargin:d18 BottomMargin:d27 VerticalAlign:b36 TextBkgnd:c37 DefaultTabStop:d42 -3 TextDirection TextBkgndTrans:t41'],
  0x92: [126, 132, 'PageWidth:d0 PageHeight:d9 ShdwOffsetX:d18 ShdwOffsetY:d27 PageScale:d36 DrawingScale:d45 DrawingSizeType:b54 DrawingScaleType:b55 -18 InhibitSnap -7 UIVisibility ShdwType:b76 '
    + 'ShdwObliqueAngle:d77 ShdwScaleFactor:n86 DrawingResizeType:b94'],
  0x93: [5, 7, 'EnableLineProps:b0 EnableFillProps:b1 EnableTextProps:b2 HideForApply:b3'],
  0x98: [60, 62, 'ImgOffsetX:d0 ImgOffsetY:d9 ImgWidth:d18 ImgHeight:d27'],
  0x9b: [67, 69, 'PinX:d0 PinY:d9 Width:d18 Height:d27 LocPinX:d36 LocPinY:d45 Angle:d54 FlipX:b63 FlipY:b64 ResizeMode:b65'],
  0x9c: [67, 69, 'TxtPinX:d0 TxtPinY:d9 TxtWidth:d18 TxtHeight:d27 TxtLocPinX:d36 TxtLocPinY:d45 TxtAngle:d54'],
  0x9d: [37, 38, 'BeginX:d0 BeginY:d9 EndX:d18 EndY:d27'],
  0xa0: [21, 24, 'LockWidth:y0 LockHeight:y1 LockMoveX:y2 LockMoveY:y3 LockAspect:y4 LockDelete:y5 LockBegin:y6 LockEnd:y7 LockRotate:y8 LockCrop:y9 LockVtxEdit:y10 LockTextEdit:y11 LockFormat:y12 LockGroup:y13 '
    + 'LockCalcWH:y14 LockSelect:y15 LockCustProp:y16 LockFromGroupFormat:y17 LockThemeColors:y18 LockThemeEffects:y19'],
  0xa3: [29, 30, 'HelpTopic:s0 Copyright:s4'],
  0xa4: [41, 45, 'NoObjHandles:f0.0 NonPrinting:f0.1 NoCtlHandles:f0.2 NoAlignBox:f0.3 UpdateAlignBox:f0.4 HideText:f0.5 -2 DynFeedback:b1 GlueType:b2 WalkPreference:b3 BegTrigger:b4 EndTrigger:b5 ObjType:b6 -2 '
    + 'Comment:s12 IsDropSource:f16.0 NoLiveDynamics:f16.1 LocalizeMerge:f16.2 -5 Calendar:b17 LangID:w18 ShapeKeywords:s20 DropOnPageScale:n24'],
  0xa7: [5, 6, 'LayerMember:s0'],
  0xb7: [77, 79, 'XRulerDensity:b0 YRulerDensity:b1 -2 XRulerOrigin:d20 YRulerOrigin:d29 XGridDensity:b38 YGridDensity:b39 XGridSpacing:d40 YGridSpacing:d49 XGridOrigin:d58 YGridOrigin:d67'],
  0xbc: [39, 43, 'OutputFormat:b0 LockPreview:f1.0 -1 AddMarkup:f1.2 ViewMarkup:f1.3 -4 PreviewQuality:b2 PreviewScope:b3 -8 DocLangID:w5'],
  0xbd: [41, 45, 'Gamma:n0 Contrast:p8 Brightness:p10 Sharpen:p12 Blur:p14 Denoise:p16 Transparency'],
  0xbe: [21, 25, 'SelectMode:b0 DisplayMode:b1 IsDropTarget:f2.0 IsSnapTarget:f2.1 IsTextEditTarget:f2.2 DontMoveChildren:f2.3'],
  0xbf: [32, 38, 'ShapePermeableX:f0.0 ShapePermeableY:f0.1 ShapePermeablePlace:f0.2 Relationships -4 ShapeFixedCode:b1 ShapePlowCode:b2 ShapeRouteStyle:b3 ShapePlaceStyle:b4 ConFixedCode:b5 ConLineJumpCode:b6 ConLineJumpStyle:b7 -1 '
    + 'ConLineJumpDirX:b9 ConLineJumpDirY:b10 ShapePlaceFlip:b11 ConLineRouteExt:b12 ShapeSplit:b13 ShapeSplittable:b14 DisplayLevel:h15'],
  0xc0: [138, 144, 'ResizePage:f0.0 EnableGrid:f0.1 DynamicsOff:f0.2 CtrlAsInput:f0.3 AvoidPageBreaks:f0.4 -3 PlaceStyle:b1 RouteStyle:b2 PlaceDepth:b3 PlowCode:b4 LineJumpCode:b5 LineJumpStyle:b6 PageLineJumpDirX:b7 '
    + 'PageLineJumpDirY:b8 LineToNodeX:d9 LineToNodeY:d18 BlockSizeX:d27 BlockSizeY:d36 AvenueSizeX:d45 AvenueSizeY:d54 LineToLineX:d63 LineToLineY:d72 LineJumpFactorX:n81 LineJumpFactorY:n89 LineAdjustFrom:b97 '
    + 'LineAdjustTo:b98 PlaceFlip:b99 LineRouteExt:b100 PageShapeSplit:b101'],
  0xc8: [69, 72, 'PageLeftMargin:d0 PageRightMargin:d9 PageTopMargin:d18 PageBottomMargin:d27 ScaleX:n36 ScaleY:n44 PagesX:w52 PagesY:w54 CenterX:f56.0 CenterY:f56.1 OnPage:f56.2 PrintGrid:f56.3 -4 PrintPageOrientation:b57 '
    + 'PaperKind:w58 PaperSource:w60'],
};

const POINT = 'X:d0 Y:d9', SIX = `${POINT} A:d18 B:d27 C:d36 D:d45`;

// Rows of sections. For a `font` or a language the number stands for a name.
const ROWS: Table = {
  0x89: [2, 3, 'NoFill:f0.0 NoLine:f0.1 NoShow:f0.2 NoSnap:f0.3'],
  0x8a: [19, 20, POINT], 0x8b: [19, 20, POINT], 0x8c: [28, 29, `${POINT} A:d18`], 0x8d: [37, 38, `${POINT} A:d18 B:d27`], 0x8f: [55, 56, SIX], 0x90: [55, 56, SIX],
  0xa5: [45, 46, `${POINT} A:n18 B:n26 C:n34 D:w42`], 0xa6: [27, 28, `${POINT} A:n18`], 0xc1: [28, 29, `${POINT} A`], 0xc3: [60, 61, `${POINT} A:n18 B:n26 C:n34 D:n42 E`],
  0x94: [80, 88, 'Font:w4 Color:c6 Style:b11 Case:b12 Pos:b13 FontScale:p14 -1 Size:d17 DblUnderline:f26.0 Overline:f26.1 Strikethru:f26.2 Highlight -1 DoubleStrikethrough:f26.4 RTLText UseVertical Letterspace:d51 ColorTrans:t10 -33 '
    + 'AsianFont:w37 ComplexScriptFont:w39 LocalizeFont ComplexScriptSize:d42 -2 LangID:w69'],
  0x95: [119, 123, 'IndFirst:d4 IndLeft:d13 IndRight:d22 SpLine:d31 SpBefore:d40 SpAfter:d49 HorzAlign:b58 Bullet:b59 BulletStr:s60 BulletFont LocalizeBulletFont BulletFontSize:d67 TextPosAfterBullet:d76 Flags'],
  0x99: [45, 48, `${POINT} DirX:d18 DirY:d27 Type:b36 AutoGen:b37 -1 Prompt:s38`], 0xb9: [45, 48, `${POINT} DirX:d18 DirY:d27 Type:b36 AutoGen:b37 -1 Prompt:s38`], 0x9e: [55, 56, SIX],
  0xa1: [52, 54, 'Value:d7 EditMode Format:d17 Type:b26 UICat:b28 UICod:b29 UIFmt:b30 Calendar -2 ObjectKind'],
  0xa8: [29, 33, 'Name:s0 -1 Color:b8 Status:b13 Visible:b14 Print:b15 Active:b16 Lock:b17 Snap:b18 Glue:b19 NameUniv:s20 ColorTrans:t12'],
  0xa9: [53, 57, 'Menu:s0 -2 Action:d12 Checked:b21 Disabled:b22 ReadOnly:f23.0 Invisible:f23.1 BeginGroup:f23.2 FlyoutChild:f23.3 -4 TagName:s24 ButtonFace:s28 SortKey:s32'],
  0xaa: [45, 47, `${POINT} XDyn:d18 YDyn:d27 XCon:b36 YCon:b37 CanGlue:b38 -1 Prompt:s40`], 0xb4: [14, 15, 'Value:d0 Prompt:s9'],
  0xb6: [32, 36, 'Value:d0 Prompt:s9 Label:s13 Format:s17 SortKey:s21 Type:b25 Invisible:f27.0 Verify:f27.1 DataLinked:f27.2 -5 LangID:w28 Calendar:b30'],
  0xc4: [43, 46, 'Description:s0 Address:s4 SubAddress:s8 ExtraInfo:s12 Frame:s16 NewWindow -1 Default Invisible -5 Icon SortKey:s34'],
  0xc5: [39, 42, 'Name:s0 Initials:s4 Color:c12 ReviewerID:i16 CurrentIndex:i20'], 0xc6: [58, 61, `${POINT} ReviewerID:i18 MarkerIndex:w22 Date:d24 Comment:s33 LangID:w37`],
};

// Visio 2000 and 2002 had fewer cells, and so shorter records of these types.
const SHORTER: Readonly<Record<number, readonly [mask: number, blocks: number]>> = {
  0x86: [23, 25], 0x87: [67, 71], 0x92: [125, 131], 0x94: [31, 35], 0x95: [69, 73], 0xa1: [34, 36], 0xa4: [19, 23], 0xa9: [26, 28],
};

// Visio 5 wrote these types in another way: numbers of texts have two bytes there, colors are only the number in the list of them.
const OLD: Table = {
  0x84: [13, 14, 'TheData TheText EventDblClick EventXFMod EventDrop'],
  0x85: [25, 26, 'LineWeight:d0 LineColor:b9 LinePattern:b10 Rounding:d11 EndArrowSize:b20 BeginArrow:b21 EndArrow:b22 LineCap:b23 BeginArrowSize'],
  0x86: [7, 8, 'FillForegnd:b0 FillBkgnd:b1 FillPattern:b2 ShdwForegnd:b3 ShdwBkgnd:b4 ShdwPattern:b5'],
  0x87: [39, 40, 'LeftMargin:d0 RightMargin:d9 TopMargin:d18 BottomMargin:d27 VerticalAlign:b36 TextBkgnd:b37 DefaultTabStop -3 TextDirection'],
  0x92: [99, 103, 'PageWidth:d0 PageHeight:d9 ShdwOffsetX:d18 ShdwOffsetY:d27 PageScale:d36 DrawingScale:d45 DrawingSizeType:b54 DrawingScaleType:b55 -18 InhibitSnap'],
  0x93: [4, 5, 'EnableLineProps:b0 EnableFillProps:b1 EnableTextProps:b2 HideForApply'],
  0x94: [21, 23, 'Font:w2 Color:b4 Style:b5 Case:b6 Pos:b7 FontScale:p8 -1 Size:d11 DblUnderline Overline Strikethru -1 DoubleStrikethrough RTLText UseVertical Letterspace'],
  0x95: [58, 59, 'IndFirst:d2 IndLeft:d11 IndRight:d20 SpLine:d29 SpBefore:d38 SpAfter:d47 HorzAlign:b56 Bullet BulletStr'],
  0x99: [19, 20, 'X:d0 Y:d9'], 0xb9: [19, 20, 'X:d0 Y:d9'],
  0xa1: [13, 14, 'Value:d3 EditMode Format Type UICat UICod UIFmt'],
  0xa3: [21, 22, 'HelpTopic:r0 Copyright:r2'],
  0xa4: [15, 17, 'NoObjHandles:f0.0 NonPrinting:f0.1 NoCtlHandles:f0.2 NoAlignBox:f0.3 UpdateAlignBox:f0.4 HideText:f0.5 -2 DynFeedback:b1 GlueType:b2 WalkPreference:b3 BegTrigger:b4 EndTrigger:b5 ObjType:b6 -2 Comment'],
  0xa7: [3, 4, 'LayerMember:r0'],
  0xa8: [17, 19, 'Name:r0 -1 Color:b4 Status:b5 Visible:b6 Print:b7 Active:b8 Lock:b9 Snap:b10 Glue:b11 NameUniv'],
  0xa9: [19, 21, 'Menu:r0 -2 Action:d6 Checked:b15 Disabled:b16'],
  0xaa: [43, 45, 'X:d0 Y:d9 XDyn:d18 YDyn:d27 XCon:b36 YCon:b37 CanGlue:b38 -1 Prompt:r40'],
  0xb4: [12, 13, 'Value:d0 Prompt:r9'],
  0xb6: [24, 26, 'Value:d0 Prompt:r9 Label:r11 Format:r13 SortKey:r15 Type:b17 Invisible:f19.0 Verify:f19.1'],
};

const SIZES: Readonly<Record<Kind, number>> = { d: 9, n: 8, b: 1, w: 2, h: 2, p: 2, i: 4, s: 4, r: 2, c: 4, t: 1, f: 1, y: 1, x: 0 };
const FIELD = /^(\w+)(?::([dnbwhpisrctfy])(\d+)(?:\.(\d))?)?$/;

function layoutsOf(table: Table, version: number): ReadonlyMap<number, Layout> {
  return new Map(Object.entries(table).map(([key, usual]) => {
    const type = Number(key), old = version < 6 ? OLD[type] : undefined, [longMask, longBlocks, list] = old ?? usual, [mask, blocks] = (!old && version < 11 && SHORTER[type]) || [longMask, longBlocks], fields: (Field | undefined)[] = [];
    for (const word of list.split(' ')) {
      const skipped = /^-(\d+)$/.exec(word)?.[1], [, cell = '', kind, at, bit] = FIELD.exec(word) ?? [];
      if (skipped) fields.push(...Array<undefined>(Number(skipped)).fill(undefined));
      else fields.push({ cell, kind: kind !== undefined && Number(at) + (entryOf(SIZES, kind) ?? 0) < mask ? kind as Kind : 'x', at: Number(at ?? 0), bit: Number(bit ?? 0) });
    }
    return [type, { fields, mask, blocks }];
  }));
}

export interface Layouts { readonly cells: ReadonlyMap<number, Layout>; readonly rows: ReadonlyMap<number, Layout> }
export const layoutsFor = (version: number): Layouts => ({ cells: layoutsOf(CELLS, version), rows: layoutsOf(ROWS, version) });

// The groups by the numbers that formulas have for them (VisRowIndices).
export const GROUP_ROWS: Readonly<Record<number, number>> = {
  1: 0x9b, 2: 0x85, 3: 0x86, 4: 0x9d, 5: 0x84, 6: 0xa7, 8: 0x93, 9: 0x98, 10: 0x92, 11: 0x87, 12: 0x9c, 15: 0xa0, 16: 0xa3, 17: 0xa4, 18: 0xb7, 20: 0xbc, 21: 0xbd, 22: 0xbe, 23: 0xbf, 24: 0xc0, 25: 0xc8,
};

export const GEOMETRY_TYPES: Readonly<Record<number, string>> = {
  0x8a: 'MoveTo', 0x8b: 'LineTo', 0x8c: 'ArcTo', 0x8d: 'InfiniteLine', 0x8f: 'Ellipse', 0x90: 'EllipticalArcTo', 0xa5: 'SplineStart', 0xa6: 'SplineKnot', 0xc1: 'PolylineTo', 0xc3: 'NURBSTo',
};
