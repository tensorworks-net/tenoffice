// What a new drawing starts from: one page, and the styles that every drawing of Visio has, by the numbers that they have there.
import type { Cell, Cells, Section, Sheet, StyleSheet, VisioDocument, VisioPage } from './model.ts';

export const NORMAL_STYLE = '3', CONNECTOR_STYLE = '7', TEXT_STYLE = '1', NO_STYLE = '0';
export const LETTER = { width: 792, height: 612 } as const; // points, lying

type Values = Readonly<Record<string, number | string | readonly [value: number, unit: string]>>;
export const cells = (values: Values): Cells => Object.fromEntries(Object.entries(values).map(([name, value]): [string, Cell] => [name, typeof value === 'object' ? { value: value[0], unit: value[1] } : { value }]));
const zeros = (names: string): Values => Object.fromEntries(names.split(' ').map((name) => [name, 0]));
const section = (values: Values): Section => ({ rows: { 0: { cells: cells(values) } } });

// The first style says everything, so that there is an answer for each cell that somebody may ask for.
const EVERYTHING: Sheet = {
  cells: cells({
    EnableLineProps: 1, EnableFillProps: 1, EnableTextProps: 1, HideForApply: 0,
    LineWeight: [0.01, 'IN'], LineColor: 0, LinePattern: 1, EndArrowSize: 2, BeginArrowSize: 2, FillForegnd: 1, FillBkgnd: 0, FillPattern: 1, ShapeShdwScaleFactor: 1, VerticalAlign: 1, DefaultTabStop: [0.5, 'IN'],
    ...zeros('Rounding BeginArrow EndArrow LineCap LineColorTrans CompoundType ShdwForegnd ShdwPattern FillForegndTrans FillBkgndTrans ShdwForegndTrans ShapeShdwType ShapeShdwOffsetX ShapeShdwOffsetY ShapeShdwObliqueAngle ShapeShdwBlur ShapeShdwShow'),
    ...zeros('LeftMargin RightMargin TopMargin BottomMargin TextBkgnd TextDirection TextBkgndTrans'),
    ...zeros('LockWidth LockHeight LockMoveX LockMoveY LockAspect LockDelete LockBegin LockEnd LockRotate LockCrop LockVtxEdit LockTextEdit LockFormat LockGroup LockCalcWH LockSelect LockCustProp LockFromGroupFormat LockThemeColors LockThemeEffects LockThemeConnectors LockThemeFonts LockThemeIndex LockReplace LockVariation'),
    ...zeros('NoObjHandles NonPrinting NoCtlHandles NoAlignBox UpdateAlignBox HideText DynFeedback GlueType WalkPreference BegTrigger EndTrigger ObjType Comment IsDropSource NoLiveDynamics LocalizeMerge NoProofing Calendar LangID ShapeKeywords DropOnPageScale'),
    DisplayMode: 2, SelectMode: 1, IsDropTarget: 0, IsSnapTarget: 1, IsTextEditTarget: 1, DontMoveChildren: 0, ResizeMode: 0,
    ...zeros('ShapePermeableX ShapePermeableY ShapePermeablePlace Relationships ShapeFixedCode ShapePlowCode ShapeRouteStyle ShapePlaceStyle ConFixedCode ConLineJumpCode ConLineJumpStyle ConLineJumpDirX ConLineJumpDirY ShapePlaceFlip ConLineRouteExt ShapeSplit ShapeSplittable DisplayLevel'),
    ...zeros('FillGradientDir FillGradientAngle FillGradientEnabled LineGradientDir LineGradientAngle LineGradientEnabled RotateGradientWithShape UseGroupGradient GlowColor GlowColorTrans GlowSize SoftEdgesSize ReflectionTrans ReflectionSize ReflectionDist ReflectionBlur'),
    // The first variant of a theme, should the drawing ever get one
    ...Object.fromEntries('LineColor FillColor ShadowColor FontColor LineMatrix FillMatrix EffectsMatrix FontMatrix'.split(' ').map((name) => [`QuickStyle${name}`, 100])), ...zeros('QuickStyleType QuickStyleVariation'),
    ...zeros('ColorSchemeIndex EffectSchemeIndex ConnectorSchemeIndex FontSchemeIndex ThemeIndex VariationColorIndex VariationStyleIndex EmbellishmentIndex'),
  }),
  sections: {
    Character: section({
      Font: 'Calibri', Size: [12 / 72, 'PT'], FontScale: 1, AsianFont: 0, ComplexScriptFont: 0, ComplexScriptSize: -1, LangID: 'en-US',
      ...zeros('Color Style Case Pos DblUnderline Overline Strikethru DoubleStrikethrough Letterspace ColorTrans'),
    }),
    Paragraph: section({ SpLine: -1.2, HorzAlign: 1, BulletStr: '', BulletFont: 0, BulletFontSize: -1, ...zeros('IndFirst IndLeft IndRight SpBefore SpAfter Bullet LocalizeBulletFont TextPosAfterBullet Flags') }),
    Tabs: { rows: { 0: { cells: {} } } },
  },
};

const based = (id: string, name: string, on: string, values: Values, sections: Sheet['sections'] = {}): StyleSheet => ({ id, name, lineStyle: on, fillStyle: on, textStyle: on, cells: cells(values), sections });
// What is said beside a line covers it, with the color that a page has in the theme. The cell has one more than the number of a color
export const ON_PAGE: Cell = { value: '#ffffff', formula: 'THEMEGUARD(THEMEVAL("BackgroundColor")+1)' };
const connector = (style: StyleSheet): StyleSheet => ({ ...style, cells: { ...style.cells, TextBkgnd: ON_PAGE } });
const NONE = { LinePattern: 0, FillPattern: 0 }, POINTS = (points: number): readonly [number, string] => [points / 72, 'PT'];

export const STYLES: readonly StyleSheet[] = [
  { ...EVERYTHING, id: NO_STYLE, name: 'No Style' },
  based(TEXT_STYLE, 'Text Only', NORMAL_STYLE, { ...NONE, VerticalAlign: 0 }, { Paragraph: section({ HorzAlign: 0 }) }),
  based('2', 'None', NORMAL_STYLE, NONE),
  based(NORMAL_STYLE, 'Normal', NO_STYLE, { LeftMargin: POINTS(4), RightMargin: POINTS(4), TopMargin: POINTS(4), BottomMargin: POINTS(4) }),
  based('4', 'Guide', NORMAL_STYLE, { LineColor: 4, LinePattern: 23, LineWeight: 0, FillPattern: 0, NonPrinting: 1 }),
  connector(based(CONNECTOR_STYLE, 'Connector', NORMAL_STYLE, { FillPattern: 0, LineCap: 0 }, { Character: section({ Size: POINTS(10) }) })),
];

export const pageSheet = (width: number = LETTER.width, height: number = LETTER.height): Sheet => ({
  lineStyle: NO_STYLE, fillStyle: NO_STYLE, textStyle: NO_STYLE, sections: {},
  cells: cells({
    PageWidth: width / 72, PageHeight: height / 72, ShdwOffsetX: 0.125, ShdwOffsetY: -0.125, PageScale: [1, 'IN'], DrawingScale: [1, 'IN'], DrawingSizeType: 3, DrawingScaleType: 0, InhibitSnap: 0,
    UIVisibility: 0, ShdwType: 0, ShdwObliqueAngle: 0, ShdwScaleFactor: 1, DrawingResizeType: 1, PageShapeSplit: 1,
  }),
});

export const newPage = (id: string, name: string, width?: number, height?: number): VisioPage => ({ id, name, sheet: pageSheet(width, height), shapes: [] });

export const blankDrawing = ({ width, height }: { readonly width?: number; readonly height?: number } = {}): VisioDocument => ({
  kind: 'visio', pages: [newPage('0', 'Page-1', width, height)], masters: [], styles: STYLES, media: {}, properties: {}, sheet: { lineStyle: NO_STYLE, fillStyle: NO_STYLE, textStyle: NO_STYLE, cells: {}, sections: {} },
  settings: { lineStyle: NORMAL_STYLE, fillStyle: NORMAL_STYLE, textStyle: NORMAL_STYLE, guideStyle: '4', topPage: '0' },
});
