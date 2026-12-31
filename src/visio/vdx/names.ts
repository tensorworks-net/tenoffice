// What the elements of Visio's old XML are called, and what they are in the model. There every cell is an element of its
// own, and stands in one for its group: <Line><LineWeight Unit='PT' F='…'>0.01</LineWeight></Line>. In the model, as in the
// files since 2013, a sheet has its cells without groups.
//
// Visio 2007 and 2010 put what they had more into elements of the same names in namespaces of their own, `vx` and `v14`,
// beside those that the version before could read. They come later in the file, and count.
const words = (list: string): readonly string[] => list.split(' ');

export type Prefix = 'vdx' | 'vx' | 'v14';
export interface Group { readonly name: string; readonly prefix: Prefix; readonly cells: readonly string[] }

const group = (name: string, cells: string, prefix: Prefix = 'vdx'): Group => ({ name, prefix, cells: words(cells) });

// In the order that the schema wants.
export const GROUPS: readonly Group[] = [
  group('StyleProp', 'EnableLineProps EnableFillProps EnableTextProps HideForApply'),
  group('PageProps', 'PageWidth PageHeight ShdwOffsetX ShdwOffsetY PageScale DrawingScale DrawingSizeType DrawingScaleType InhibitSnap UIVisibility ShdwType ShdwObliqueAngle ShdwScaleFactor'),
  group('PageProps', 'DrawingResizeType', 'v14'),
  group('XForm', 'PinX PinY Width Height LocPinX LocPinY Angle FlipX FlipY ResizeMode'),
  group('XForm1D', 'BeginX BeginY EndX EndY'),
  group('TextXForm', 'TxtPinX TxtPinY TxtWidth TxtHeight TxtLocPinX TxtLocPinY TxtAngle'),
  group('Line', 'LineWeight LineColor LinePattern Rounding EndArrowSize BeginArrow EndArrow LineCap BeginArrowSize LineColorTrans'),
  group('Fill', 'FillForegnd FillBkgnd FillPattern ShdwForegnd ShdwBkgnd ShdwPattern FillForegndTrans FillBkgndTrans ShdwForegndTrans ShdwBkgndTrans '
    + 'ShapeShdwType ShapeShdwOffsetX ShapeShdwOffsetY ShapeShdwObliqueAngle ShapeShdwScaleFactor'),
  group('TextBlock', 'LeftMargin RightMargin TopMargin BottomMargin VerticalAlign TextBkgnd DefaultTabStop TextDirection TextBkgndTrans'),
  group('Align', 'AlignLeft AlignCenter AlignRight AlignTop AlignMiddle AlignBottom'),
  group('Protection', 'LockWidth LockHeight LockMoveX LockMoveY LockAspect LockDelete LockBegin LockEnd LockRotate LockCrop LockVtxEdit LockTextEdit LockFormat LockGroup LockCalcWH LockSelect LockCustProp'),
  group('Protection', 'LockFromGroupFormat LockThemeColors LockThemeEffects', 'vx'),
  group('Misc', 'NoObjHandles NonPrinting NoCtlHandles NoAlignBox UpdateAlignBox HideText DynFeedback GlueType WalkPreference BegTrigger EndTrigger ObjType Comment IsDropSource NoLiveDynamics LocalizeMerge '
    + 'Calendar LangID ShapeKeywords DropOnPageScale'),
  group('Event', 'TheData TheText EventDblClick EventXFMod EventDrop'),
  group('Event', 'EventMultiDrop', 'vx'),
  group('Help', 'HelpTopic Copyright'),
  group('LayerMem', 'LayerMember'),
  group('RulerGrid', 'XRulerDensity YRulerDensity XRulerOrigin YRulerOrigin XGridDensity YGridDensity XGridSpacing YGridSpacing XGridOrigin YGridOrigin'),
  group('Image', 'Gamma Contrast Brightness Sharpen Blur Denoise Transparency'),
  group('Group', 'SelectMode DisplayMode IsDropTarget IsSnapTarget IsTextEditTarget DontMoveChildren'),
  group('Layout', 'ShapePermeableX ShapePermeableY ShapePermeablePlace ShapeFixedCode ShapePlowCode ShapeRouteStyle ConFixedCode ConLineJumpCode ConLineJumpStyle ConLineJumpDirX ConLineJumpDirY '
    + 'ShapePlaceFlip ConLineRouteExt ShapeSplit ShapeSplittable'),
  group('Layout', 'ShapePlaceStyle', 'vx'),
  group('Layout', 'DisplayLevel Relationships', 'v14'),
  group('PageLayout', 'ResizePage EnableGrid DynamicsOff CtrlAsInput PlaceStyle RouteStyle PlaceDepth PlowCode LineJumpCode LineJumpStyle PageLineJumpDirX PageLineJumpDirY LineToNodeX LineToNodeY '
    + 'BlockSizeX BlockSizeY AvenueSizeX AvenueSizeY LineToLineX LineToLineY LineJumpFactorX LineJumpFactorY LineAdjustFrom LineAdjustTo PlaceFlip LineRouteExt PageShapeSplit'),
  group('PageLayout', 'AvoidPageBreaks', 'v14'),
  group('PrintProps', 'PageLeftMargin PageRightMargin PageTopMargin PageBottomMargin ScaleX ScaleY PagesX PagesY CenterX CenterY OnPage PrintGrid PrintPageOrientation PaperKind PaperSource'),
  group('DocProps', 'OutputFormat LockPreview AddMarkup ViewMarkup PreviewQuality PreviewScope DocLangID'),
  group('Foreign', 'ImgOffsetX ImgOffsetY ImgWidth ImgHeight'),
];
export const GROUP_NAMES: ReadonlySet<string> = new Set(GROUPS.map(({ name }) => name));

// The rows of sections. `named` ones are known by a name, all others by their number, `IX`.
export interface RowKind { readonly name: string; readonly section: string; readonly named?: true; readonly cells: readonly string[] }
const row = (name: string, section: string, cells: string, named?: true): RowKind => ({ name, section, cells: words(cells), ...(named && { named }) });

export const ROWS: readonly RowKind[] = [
  row('Char', 'Character', 'Font Color Style Case Pos FontScale Locale Size DblUnderline Overline Strikethru Highlight Perpendicular DoubleStrikethrough RTLText UseVertical Letterspace ColorTrans AsianFont ComplexScriptFont '
    + 'LocalizeFont ComplexScriptSize LangID'),
  row('Para', 'Paragraph', 'IndFirst IndLeft IndRight SpLine SpBefore SpAfter HorzAlign Bullet BulletStr BulletFont LocalizeBulletFont BulletFontSize TextPosAfterBullet Flags'),
  row('Connection', 'Connection', 'X Y DirX DirY Type AutoGen Prompt'),
  row('Field', 'Field', 'Value EditMode Format Type UICat UICod UIFmt Calendar ObjectKind'),
  row('Control', 'Control', 'X Y XDyn YDyn XCon YCon CanGlue Prompt', true),
  row('Scratch', 'Scratch', 'X Y A B C D'),
  row('User', 'User', 'Value Prompt', true),
  row('Prop', 'Property', 'Value Prompt Label Format SortKey Type Invisible Verify LangID Calendar', true),
  row('Hyperlink', 'Hyperlink', 'Description Address SubAddress ExtraInfo Frame NewWindow Default Invisible SortKey', true),
  row('Act', 'Actions', 'Menu Action Checked Disabled ReadOnly Invisible BeginGroup TagName ButtonFace SortKey', true),
  row('Layer', 'Layer', 'Name Color Status Visible Print Active Lock Snap Glue NameUniv ColorTrans'),
  row('SmartTagDef', 'ActionTag', 'X Y TagName XJustify YJustify DisplayMode ButtonFace Description Disabled', true),
  row('Reviewer', 'Reviewer', 'Name Initials Color ReviewerID CurrentIndex'),
  row('Annotation', 'Annotation', 'X Y ReviewerID MarkerIndex Date Comment LangID'),
];
// Points of an older kind, that say four things without a name.
export const PLAIN_POINT = row('ConnectionABCD', 'Connection', 'X Y A B C D');
export const ROWS_BY_NAME: ReadonlyMap<string, RowKind> = new Map([...ROWS, PLAIN_POINT].map((one) => [one.name, one]));

// Cells of rows that only later versions had, and which prefix they get for it.
export const LATER_ROW_CELLS: Readonly<Record<string, Prefix>> = { FlyoutChild: 'v14' };

// Of a geometry: what it says as a whole, and its rows.
export const GEOMETRY_CELLS: readonly (readonly [name: string, prefix: Prefix])[] = [['NoFill', 'vdx'], ['NoLine', 'vdx'], ['NoShow', 'vdx'], ['NoSnap', 'vdx'], ['NoQuickDrag', 'v14']];
export const GEOMETRY_ROWS: Readonly<Record<string, readonly string[]>> = {
  MoveTo: ['X', 'Y'], LineTo: ['X', 'Y'], ArcTo: ['X', 'Y', 'A'], InfiniteLine: ['X', 'Y', 'A', 'B'], Ellipse: words('X Y A B C D'), EllipticalArcTo: words('X Y A B C D'),
  SplineStart: words('X Y A B C D'), SplineKnot: ['X', 'Y', 'A'], PolylineTo: ['X', 'Y', 'A'], NURBSTo: words('X Y A B C D E'),
};

// Which cells hold the number of a font in the list of the document, and which that of a language. The model has names for both.
export const FONT_CELLS: ReadonlySet<string> = new Set(['Font', 'AsianFont', 'ComplexScriptFont', 'BulletFont']);
export const LANGUAGE_CELLS: ReadonlySet<string> = new Set(['LangID', 'DocLangID']);

// Elements that are the same in the files since 2013. In the model they are called as there, so that either can be written of the other.
const SHARED = new Set(words('GlueSettings SnapSettings SnapExtensions SnapAngles SnapAngle DynamicGridEnabled ProtectStyles ProtectShapes ProtectMasters ProtectBkgnds CustomMenusFile CustomToolbarsFile AttachedToolbars '
  + 'HeaderFooter HeaderMargin FooterMargin HeaderLeft HeaderCenter HeaderRight FooterLeft FooterCenter FooterRight HeaderFooterFont EventList EventItem Data1 Data2 Data3 Icon'));
export const isShared = (name: string): boolean => SHARED.has(name);

// The properties of the document.
export type TextProperty = 'title' | 'subject' | 'author' | 'manager' | 'company' | 'category' | 'keywords' | 'description' | 'template' | 'created' | 'modified' | 'printed';
export const PROPERTIES: Readonly<Record<string, TextProperty>> = {
  Title: 'title', Subject: 'subject', Creator: 'author', Manager: 'manager', Company: 'company', Category: 'category', Keywords: 'keywords', Desc: 'description', Template: 'template',
  TimeCreated: 'created', TimeSaved: 'modified', TimePrinted: 'printed',
};
