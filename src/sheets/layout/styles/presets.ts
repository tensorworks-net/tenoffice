// The 60 table styles and 84 pivot table styles that Excel has built in, from the presetTableStyles.xml of ECMA-376. (There
// each part of a pivot style has the format of the one after it; here they are in their places.)
//
// `TableStyleLight 9-14 A=4` are six styles that differ in a color, A: theme color 4 in the first, 5 in the second. Then
// comes what each part sets: `b` is bold, `box` its four sides, `grid` the lines inside. Colors are numbered as in the
// files, 0 light 1, 1 dark 1, 4 to 9 the accents, and `+.4` is 40% lighter, `-.25` 25% darker.
import type { Color, ThemeColorName } from '../../../core/color.ts';
import { entryOf } from '../../../core/entries.ts';
import type { CellBorders, CellFormat, TableStyle } from '../../model.ts';

const PRESETS = `
TableStyleLight 1
  wholeTable: color=1 top=thin:1 bottom=thin:1
  headerRow: b color=1 bottom=thin:1
  totalRow: b color=1 top=thin:1
  firstColumn: b color=1
  lastColumn: b color=1
  firstRowStripe: fill=0-.15
  firstColumnStripe: fill=0-.15
TableStyleLight 2-7 A=4
  wholeTable: color=A-.25 top=thin:A bottom=thin:A
  headerRow: b color=A-.25 bottom=thin:A
  totalRow: b color=A-.25 top=thin:A
  firstColumn: b color=A-.25
  lastColumn: b color=A-.25
  firstRowStripe: fill=A+.8
  firstColumnStripe: fill=A+.8
TableStyleLight 8
  wholeTable: color=1 box=thin:1
  headerRow: b color=0 fill=1
  totalRow: b color=1 top=double:1
  firstColumn: b color=1
  lastColumn: b color=1
  firstRowStripe: top=thin:1
  secondRowStripe: top=thin:1
  firstColumnStripe: left=thin:1
  secondColumnStripe: left=thin:1
TableStyleLight 9-14 A=4
  wholeTable: color=1 box=thin:A
  headerRow: b color=0 fill=A
  totalRow: b color=1 top=double:A
  firstColumn: b color=1
  lastColumn: b color=1
  firstRowStripe: top=thin:A
  secondRowStripe: top=thin:A
  firstColumnStripe: left=thin:A
  secondColumnStripe: left=thin:A
TableStyleLight 15
  wholeTable: color=1 box=thin:1 grid=thin:1
  headerRow: b color=1 bottom=medium:1
  totalRow: b color=1 top=double:1
  firstColumn: b color=1
  lastColumn: b color=1
  firstRowStripe: fill=0-.15
  firstColumnStripe: fill=0-.15
TableStyleLight 16-21 A=4
  wholeTable: color=1 box=thin:A grid=thin:A
  headerRow: b color=1 bottom=medium:A
  totalRow: b color=1 top=double:A
  firstColumn: b color=1
  lastColumn: b color=1
  firstRowStripe: fill=A+.8
  firstColumnStripe: fill=A+.8
TableStyleMedium 1
  wholeTable: color=1 horizontal=thin:1 box=thin:1
  headerRow: b color=0 fill=1
  totalRow: b color=1 top=double:1
  firstColumn: b color=1
  lastColumn: b color=1
  firstRowStripe: fill=0-.15
  firstColumnStripe: fill=0-.15
TableStyleMedium 2-7 A=4
  wholeTable: color=1 horizontal=thin:A+.4 box=thin:A+.4
  headerRow: b color=0 fill=A
  totalRow: b color=1 top=double:A
  firstColumn: b color=1
  lastColumn: b color=1
  firstRowStripe: fill=A+.8
  firstColumnStripe: fill=A+.8
TableStyleMedium 8
  wholeTable: color=1 fill=0-.15 grid=thin:0
  headerRow: b color=0 fill=1 bottom=thick:0
  totalRow: b color=0 fill=1 top=thick:0
  firstColumn: b color=0 fill=1
  lastColumn: b color=0 fill=1
  firstRowStripe: fill=0-.35
  firstColumnStripe: fill=0-.35
TableStyleMedium 9-14 A=4
  wholeTable: color=1 fill=A+.8 grid=thin:0
  headerRow: b color=0 fill=A bottom=thick:0
  totalRow: b color=0 fill=A top=thick:0
  firstColumn: b color=0 fill=A
  lastColumn: b color=0 fill=A
  firstRowStripe: fill=A+.6
  firstColumnStripe: fill=A+.6
TableStyleMedium 15
  wholeTable: color=1 left=thin:1 right=thin:1 top=medium:1 bottom=medium:1 grid=thin:1
  headerRow: b color=0 fill=1 bottom=medium:1
  totalRow: top=double:1
  firstColumn: b color=0 fill=1
  lastColumn: b color=0 fill=1
  firstRowStripe: fill=0-.15
  firstColumnStripe: fill=0-.15
TableStyleMedium 16-21 A=4
  wholeTable: color=1 top=medium:1 bottom=medium:1
  headerRow: b color=0 fill=A bottom=medium:1
  totalRow: top=double:1
  firstColumn: b color=0 fill=A
  lastColumn: b color=0 fill=A
  firstRowStripe: fill=0-.15
  firstColumnStripe: fill=0-.15
TableStyleMedium 22
  wholeTable: color=1 fill=0-.15 box=thin:1 grid=thin:1
  headerRow: b color=1
  totalRow: b color=1 top=medium:1
  firstColumn: b color=1
  lastColumn: b color=1
  firstRowStripe: fill=0-.35
  firstColumnStripe: fill=0-.35
TableStyleMedium 23-28 A=4
  wholeTable: color=1 fill=A+.8 box=thin:A+.4 grid=thin:A+.4
  headerRow: b color=1
  totalRow: b color=1 top=medium:A
  firstColumn: b color=1
  lastColumn: b color=1
  firstRowStripe: fill=A+.6
  firstColumnStripe: fill=A+.6
TableStyleDark 1
  wholeTable: color=0 fill=1+.45
  headerRow: b color=0 fill=1 bottom=medium:0
  totalRow: b color=0 fill=1+.15 top=medium:0
  firstColumn: b color=0 fill=1+.25 right=medium:0
  lastColumn: b color=0 fill=1+.25 left=medium:0
  firstRowStripe: fill=1+.25
  firstColumnStripe: fill=1+.25
TableStyleDark 2-7 A=4
  wholeTable: color=0 fill=A
  headerRow: b color=0 fill=1 bottom=medium:0
  totalRow: b color=0 fill=A-.5 top=medium:0
  firstColumn: b color=0 fill=A-.25 right=medium:0
  lastColumn: b color=0 fill=A-.25 left=medium:0
  firstRowStripe: fill=A-.25
  firstColumnStripe: fill=A-.25
TableStyleDark 8
  wholeTable: fill=0-.15
  headerRow: color=0 fill=1
  totalRow: b color=1 top=double:1
  firstColumn: b color=1
  lastColumn: b color=1
  firstRowStripe: fill=0-.35
  firstColumnStripe: fill=0-.35
TableStyleDark 9
  wholeTable: fill=4+.8
  headerRow: color=0 fill=5
  totalRow: b color=1 top=double:1
  firstColumn: b color=1
  lastColumn: b color=1
  firstRowStripe: fill=4+.6
  firstColumnStripe: fill=4+.6
TableStyleDark 10
  wholeTable: fill=6+.8
  headerRow: color=0 fill=7
  totalRow: b color=1 top=double:1
  firstColumn: b color=1
  lastColumn: b color=1
  firstRowStripe: fill=6+.6
  firstColumnStripe: fill=6+.6
TableStyleDark 11
  wholeTable: fill=8+.8
  headerRow: color=0 fill=9
  totalRow: b color=1 top=double:1
  firstColumn: b color=1
  lastColumn: b color=1
  firstRowStripe: fill=8+.6
  firstColumnStripe: fill=8+.6
PivotStyleLight 1
  wholeTable: color=1 horizontal=thin:0-.15
  headerRow: b color=1 top=thin:1+.5 bottom=thin:1+.5
  totalRow: b color=1 fill=0 top=thin:1+.5 bottom=thin:1+.5
  firstRowStripe: fill=0-.15 top=thin:0-.35 bottom=thin:0-.35
  firstColumnStripe: fill=0-.15 box=thin:0-.35 grid=thin:0-.35
  firstSubtotalRow: b color=1
  secondSubtotalRow: b color=1+.5
  firstRowSubheading: b color=1
  secondRowSubheading: b color=1+.5
  pageFieldLabels: top=thin:1+.5 bottom=thin:1+.5
  pageFieldValues: top=thin:1+.5 bottom=thin:1+.5
PivotStyleLight 2 A=4
  wholeTable: color=1 horizontal=thin:A+.8
  headerRow: b color=1 top=thin:A bottom=thin:A
  totalRow: b color=1 fill=0 top=thin:A bottom=thin:A
  firstRowStripe: fill=A+.8 top=thin:A+.6 bottom=thin:A+.6
  firstColumnStripe: fill=A+.8 box=thin:A+.6 grid=thin:A+.6
  firstSubtotalRow: b color=1
  secondSubtotalRow: color=A
  firstRowSubheading: b color=1
  secondRowSubheading: color=A
  pageFieldLabels: top=thin:A bottom=thin:A
  pageFieldValues: top=thin:A bottom=thin:A
PivotStyleLight 3-7 A=5
  wholeTable: color=1 horizontal=thin:A+.8
  headerRow: b color=1 top=thin:A bottom=thin:A
  totalRow: b color=1 fill=0 top=thin:A bottom=thin:A
  firstRowStripe: fill=A+.8 top=thin:A+.6 bottom=thin:A+.6
  firstColumnStripe: fill=A+.8 box=thin:A+.6 grid=thin:A+.6
  firstSubtotalRow: b color=1
  secondSubtotalRow: b color=A
  firstRowSubheading: b color=1
  secondRowSubheading: b color=A
  pageFieldLabels: top=thin:A bottom=thin:A
  pageFieldValues: top=thin:A bottom=thin:A
PivotStyleLight 8
  wholeTable: color=1 horizontal=thin:0-.15
  headerRow: b color=1 horizontal=thin:0 box=medium:1+.5
  totalRow: b color=1 box=medium:1+.5
  firstColumn: right=thin:1+.5
  firstRowStripe: box=thin:0-.35
  firstColumnStripe: box=thin:0-.45
  firstSubtotalRow: b color=1 fill=0-.15 top=thin:0-.35 bottom=thin:0-.35
  secondSubtotalRow: b color=1
  secondColumnSubheading: top=thin:0-.35
  firstRowSubheading: b color=1 fill=0-.15 bottom=thin:0
  secondRowSubheading: b color=1
PivotStyleLight 9-14 A=4
  wholeTable: color=A-.25 horizontal=thin:A+.8
  headerRow: b color=1 horizontal=thin:0 box=medium:A
  totalRow: b color=1 box=medium:A
  firstColumn: right=thin:A
  firstRowStripe: box=thin:A+.6
  firstColumnStripe: box=thin:A
  firstSubtotalRow: b color=1 fill=A+.8 top=thin:A+.6 bottom=thin:A+.6
  secondSubtotalRow: b color=1
  secondColumnSubheading: top=thin:A+.8
  thirdColumnSubheading: top=thin:A+.8
  firstRowSubheading: b color=1 fill=A+.8 bottom=thin:0
  secondRowSubheading: b color=1
PivotStyleLight 15
  headerRow: b color=1 fill=0-.15 bottom=thin:0-.35
  totalRow: b color=1 fill=0-.15 top=thin:0-.35
  firstRowStripe: fill=0-.15
  firstColumnStripe: fill=0-.15 left=thin:0-.25 right=thin:0-.25
  firstSubtotalColumn: fill=0-.15
  firstSubtotalRow: b color=1 top=thin:1+.5 bottom=thin:1+.5
  secondSubtotalRow: b color=1
  firstRowSubheading: b color=1 bottom=thin:0-.35
  secondRowSubheading: b color=1
  pageFieldLabels: fill=0-.15 bottom=thin:0-.35
  pageFieldValues: fill=0-.15 bottom=thin:0-.35
PivotStyleLight 16-21 A=4
  headerRow: b color=1 fill=A+.8 bottom=thin:A+.4
  totalRow: b color=1 fill=A+.8 top=thin:A+.4
  firstRowStripe: fill=0-.15
  firstColumnStripe: fill=0-.15 left=thin:0-.25 right=thin:0-.25
  firstSubtotalColumn: fill=0-.15
  firstSubtotalRow: b color=1 top=thin:A bottom=thin:A
  secondSubtotalRow: b color=1
  firstRowSubheading: b color=1 bottom=thin:A+.4
  secondRowSubheading: b color=1
  pageFieldLabels: fill=A+.8 bottom=thin:A+.4
  pageFieldValues: fill=A+.8 bottom=thin:A+.4
PivotStyleLight 22
  wholeTable: color=1 vertical=thin:1+.5 box=thin:1+.5
  headerRow: b color=1 bottom=thin:1+.5
  totalRow: b color=1 top=thin:1+.5
  firstColumn: b color=1
  firstRowStripe: fill=0-.15 top=thin:1+.5 bottom=thin:1+.5
  firstColumnStripe: fill=0-.15
  firstSubtotalColumn: b color=1 left=thin:0-.35 right=thin:0-.35
  firstSubtotalRow: b color=1
  secondSubtotalRow: b color=1
  pageFieldLabels: b color=1
PivotStyleLight 23-28 A=4
  wholeTable: color=A-.25 vertical=thin:A box=thin:A
  headerRow: color=A-.25 bottom=thin:A
  totalRow: color=A-.25 top=thin:A
  firstColumn: color=A-.25
  firstRowStripe: fill=A+.8 top=thin:1+.5 bottom=thin:1+.5
  firstColumnStripe: fill=A+.8
  firstSubtotalColumn: color=A-.25
  firstSubtotalRow: color=A-.25
  secondSubtotalRow: color=A-.25
  pageFieldLabels: color=A-.25
PivotStyleMedium 1
  wholeTable: color=1 horizontal=thin:0-.15
  headerRow: color=0 fill=1+.5 horizontal=thin:1+.5
  totalRow: b color=1 top=double:1+.5
  firstRowStripe: top=thin:1+.5 bottom=thin:1+.5 horizontal=thin:1+.5
  firstColumnStripe: left=thin:1+.5 right=thin:1+.5
  firstHeaderCell: b color=0
  firstSubtotalRow: b color=0 fill=0-.35
  secondSubtotalRow: b color=1 fill=0-.15
  firstColumnSubheading: bottom=thin:0-.15
  firstRowSubheading: color=0 fill=0-.35 bottom=thin:0-.15 horizontal=thin:0-.15
  secondRowSubheading: fill=0-.15 bottom=thin:0-.15
  pageFieldLabels: top=thin:0-.15 bottom=thin:0-.15
  pageFieldValues: top=thin:0-.15 bottom=thin:0-.15
PivotStyleMedium 2-7 A=4
  wholeTable: color=1 horizontal=thin:A+.8
  headerRow: color=0 fill=A-.25 horizontal=thin:A-.25
  totalRow: b color=1 top=double:A-.25
  firstRowStripe: top=thin:A-.25 bottom=thin:A-.25 horizontal=thin:A-.25
  firstColumnStripe: left=thin:A-.25 right=thin:A-.25
  firstHeaderCell: b color=0
  firstSubtotalRow: b color=0 fill=A+.4
  secondSubtotalRow: b color=1 fill=0-.15
  firstColumnSubheading: bottom=thin:A+.6
  firstRowSubheading: color=0 fill=A+.4 bottom=thin:A+.8 horizontal=thin:A+.4
  secondRowSubheading: fill=A+.8 bottom=thin:A
  pageFieldLabels: top=thin:A+.8 bottom=thin:A+.8
  pageFieldValues: top=thin:A+.8 bottom=thin:A+.8
PivotStyleMedium 8
  wholeTable: color=1
  headerRow: b color=0 fill=1+.5 top=medium:1+.5
  totalRow: b color=1 top=thin:1 bottom=medium:1+.5
  firstRowStripe: top=thin:0-.25 bottom=thin:0-.25 horizontal=thin:0-.25
  firstColumnStripe: left=medium:0-.15 right=medium:0-.15
  firstSubtotalColumn: b color=1 box=medium:0-.25
  firstSubtotalRow: b color=1 fill=0-.25
  secondSubtotalRow: b color=1
  firstRowSubheading: b color=1 fill=0-.15
  secondRowSubheading: b color=1
  pageFieldLabels: fill=0-.15
  pageFieldValues: fill=0-.15
PivotStyleMedium 9-14 A=4
  wholeTable: color=1
  headerRow: b color=0 fill=A top=medium:A-.25
  totalRow: b color=1 top=thin:A-.25 bottom=medium:A-.25
  firstRowStripe: top=thin:A+.4 bottom=thin:A+.4 horizontal=thin:A+.4
  firstColumnStripe: left=thin:A+.4 right=thin:A+.4
  firstSubtotalColumn: b color=1 box=medium:A+.6
  firstSubtotalRow: b color=1 fill=A+.6
  secondSubtotalRow: b color=1
  firstRowSubheading: b color=1 fill=A+.8
  secondRowSubheading: b color=1
  pageFieldLabels: fill=A+.8
  pageFieldValues: fill=A+.8
PivotStyleMedium 15
  wholeTable: color=1 fill=0-.05 left=thin:0-.15 right=thin:0-.15 vertical=thin:0-.15
  headerRow: color=0 fill=1
  totalRow: color=0 fill=1
  firstRowStripe: fill=0-.15 top=thin:0-.25 bottom=thin:0-.25
  firstColumnStripe: fill=0-.15 left=thin:0-.25 right=thin:0-.25
  firstSubtotalColumn: color=1 fill=0-.25 left=thin:0-.35 right=thin:0-.35 top=thin:0-.35
  firstSubtotalRow: b color=1 bottom=thin:0-.25
  secondSubtotalRow: b color=1+.5
  firstRowSubheading: b color=1
  secondRowSubheading: b color=1+.5
  thirdRowSubheading: b color=1
  pageFieldLabels: top=thin:1 bottom=thin:1
  pageFieldValues: top=thin:1 bottom=thin:1
PivotStyleMedium 16-21 A=4
  wholeTable: color=1 fill=A+.8 left=thin:A+.6 right=thin:A+.6 vertical=thin:A+.6
  headerRow: color=0 fill=1
  totalRow: color=0 fill=1
  firstRowStripe: fill=A+.8 top=thin:A+.6 bottom=thin:A+.6
  firstColumnStripe: fill=A+.8 left=thin:A+.6 right=thin:A+.6
  firstSubtotalColumn: color=1 fill=A+.6 left=thin:A+.4 right=thin:A+.4 top=thin:A+.4
  firstSubtotalRow: b color=1 bottom=thin:A+.6
  secondSubtotalRow: b color=1+.5
  firstRowSubheading: b color=1
  secondRowSubheading: b color=1+.5
  thirdRowSubheading: b color=1
  pageFieldLabels: top=thin:1 bottom=thin:1
  pageFieldValues: top=thin:1 bottom=thin:1
PivotStyleMedium 22
  wholeTable: color=1+.5 fill=0-.15 vertical=thin:0
  headerRow: b color=1+.5 bottom=thin:0
  totalRow: b color=1+.5
  firstColumn: b color=1+.5 fill=0-.25
  secondRowStripe: fill=0-.25
  secondColumnStripe: fill=0-.25
  firstSubtotalRow: b color=1
  secondSubtotalRow: b color=1
  firstRowSubheading: b color=1
  pageFieldLabels: b color=1+.5 fill=0-.25
PivotStyleMedium 23-28 A=4
  wholeTable: color=A-.25 fill=A+.8 vertical=thin:0
  headerRow: b color=A-.25 bottom=thin:0
  totalRow: b color=A-.25
  firstColumn: b color=A-.25 fill=A+.6
  secondRowStripe: fill=A+.6
  secondColumnStripe: fill=A+.6
  firstSubtotalRow: b color=1
  secondSubtotalRow: b color=1
  firstRowSubheading: b color=1
  pageFieldLabels: b color=A-.25 fill=A+.6
PivotStyleDark 1
  wholeTable: color=1 fill=0-.25 horizontal=thin:0-.15
  headerRow: b color=0 fill=1+.5 bottom=thin:0 horizontal=thin:1+.5
  totalRow: b color=0 fill=1+.5
  secondRowStripe: fill=0-.35
  secondColumnStripe: left=thin:0-.15 right=thin:0-.15
  firstSubtotalRow: b color=1 bottom=thin:0-.35
  firstRowSubheading: b color=1 fill=0-.15 top=thin:0-.35 bottom=thin:0-.35
  secondRowSubheading: b color=1
  pageFieldLabels: b color=0 fill=1+.5 horizontal=thin:1+.5
  pageFieldValues: color=0 fill=1+.5 horizontal=thin:1+.5
PivotStyleDark 2-7 A=4
  wholeTable: color=1 fill=A+.6 horizontal=thin:A+.8
  headerRow: b color=0 fill=A-.5 bottom=thin:A horizontal=thin:A-.5
  totalRow: b color=0 fill=A-.5
  secondRowStripe: fill=A+.4
  secondColumnStripe: left=thin:A+.8 right=thin:A+.8
  firstSubtotalRow: b color=1 bottom=thin:A+.8
  firstRowSubheading: b color=1 fill=A+.8 top=thin:A+.4 bottom=thin:A+.4
  secondRowSubheading: b color=1
  pageFieldLabels: b color=0 fill=A-.5 horizontal=thin:A-.5
  pageFieldValues: color=0 fill=A-.5 horizontal=thin:A-.5
PivotStyleDark 8
  wholeTable: color=1 fill=0-.15 box=medium:1+.5
  headerRow: b color=0 fill=1+.25
  totalRow: b color=0 fill=1+.25
  secondRowStripe: top=thin:0-.25 bottom=thin:0-.25
  firstColumnStripe: left=thin:0-.45 right=thin:0-.45
  secondColumnStripe: left=thin:0-.45 right=thin:0-.45
  firstSubtotalRow: b color=1 fill=0-.25
  secondColumnSubheading: top=medium:0-.25
  thirdColumnSubheading: top=medium:0-.25
  firstRowSubheading: b color=1 fill=0-.25 bottom=medium:0-.15
  secondRowSubheading: b color=1
  pageFieldLabels: left=medium:1+.5 top=medium:1+.5 bottom=medium:1+.5
  pageFieldValues: right=medium:1+.5 top=medium:1+.5 bottom=medium:1+.5
PivotStyleDark 9-14 A=4
  wholeTable: color=1 fill=A+.8 box=medium:1+.5
  headerRow: b color=0 fill=1+.25
  totalRow: b color=0 fill=1+.25
  secondRowStripe: top=thin:A+.6 bottom=thin:A+.6
  firstColumnStripe: left=thin:A+.4 right=thin:A+.4
  secondColumnStripe: left=thin:A+.4 right=thin:A+.4
  firstSubtotalRow: b color=1 fill=A+.6
  secondColumnSubheading: top=medium:A+.8
  thirdColumnSubheading: top=medium:A+.8
  firstRowSubheading: b color=1 fill=A+.6 bottom=medium:A+.8
  secondRowSubheading: b color=1
  pageFieldLabels: left=medium:1+.5 top=medium:1+.5 bottom=medium:1+.5
  pageFieldValues: right=medium:1+.5 top=medium:1+.5 bottom=medium:1+.5
PivotStyleDark 15 A=4
  wholeTable: color=0-.15 fill=0-.45
  headerRow: b color=0 fill=1
  totalRow: b color=0 fill=1
  firstRowStripe: top=thin:0-.35 bottom=thin:0-.35
  firstColumnStripe: left=thin:0-.25 right=thin:0-.25
  firstSubtotalColumn: fill=1+.5 box=thin:0-.35
  firstSubtotalRow: b color=0
  firstColumnSubheading: bottom=thin:0-.35
  firstRowSubheading: b color=0 fill=1+.5 bottom=thin:A+.8
  secondRowSubheading: b color=0
  pageFieldLabels: b color=0
PivotStyleDark 16-21 A=4
  wholeTable: color=A+.8 fill=A
  headerRow: b color=0 fill=1
  totalRow: b color=0 fill=1
  firstRowStripe: top=thin:A+.4 bottom=thin:A+.4
  firstColumnStripe: left=thin:A+.4 right=thin:A+.4
  firstSubtotalColumn: fill=A-.25 box=thin:A+.4
  firstSubtotalRow: b color=0
  firstColumnSubheading: bottom=thin:A+.4
  firstRowSubheading: b color=0 fill=A-.25
  secondRowSubheading: b color=0
  pageFieldLabels: b color=0
PivotStyleDark 22
  wholeTable: color=0-.15 fill=0-.5 vertical=thin:0
  headerRow: fill=1+.5 bottom=medium:0
  totalRow: b color=0 top=medium:0
  firstColumn: fill=1+.5
  secondRowStripe: fill=0-.45
  secondColumnStripe: fill=0-.45
  firstHeaderCell: b color=0
  firstSubtotalRow: b color=0-.15
  secondSubtotalRow: b color=1
  firstRowSubheading: b color=0
  secondRowSubheading: b color=0
  pageFieldLabels: fill=1+.5
PivotStyleDark 23-28 A=4
  wholeTable: color=A+.8 fill=A vertical=thin:0
  headerRow: fill=A-.25 bottom=medium:0
  totalRow: b color=0 top=medium:0
  firstColumn: fill=A-.25
  secondRowStripe: fill=A+.4
  secondColumnStripe: fill=A+.4
  firstHeaderCell: b color=0
  firstSubtotalRow: color=A+.8
  secondSubtotalRow: b color=0
  firstRowSubheading: b color=0
  secondRowSubheading: b color=0
  pageFieldLabels: fill=A-.25
`;

const THEME: readonly ThemeColorName[] = ['lt1', 'dk1', 'lt2', 'dk2', 'accent1', 'accent2', 'accent3', 'accent4', 'accent5', 'accent6'];
const SIDES: Readonly<Record<string, readonly (keyof CellBorders)[]>> = {
  left: ['left'], right: ['right'], top: ['top'], bottom: ['bottom'], horizontal: ['insideHorizontal'], vertical: ['insideVertical'],
  box: ['left', 'right', 'top', 'bottom'], grid: ['insideHorizontal', 'insideVertical'],
};

const texts = new Map<string, { readonly text: string; readonly accent: number }>();
const styles = new Map<string, TableStyle>();

// The style of a name, 'TableStyleMedium2', if it is one of these.
export function presetStyle(name: string): TableStyle | undefined {
  if (!texts.size) splitPresets();
  const found = texts.get(name);
  if (!found || styles.has(name)) return styles.get(name);
  const parts = Object.fromEntries(found.text.trim().split('\n').map((line) => {
    const [part, format] = line.trim().split(': ') as [string, string];
    return [part, { format: parseFormat(format, found.accent) }];
  }));
  const style = { [name.startsWith('Pivot') ? 'pivot' : 'table']: true, parts };
  styles.set(name, style);
  return style;
}

export function presetStyleNames(): string[] {
  if (!texts.size) splitPresets();
  return [...texts.keys()];
}

function splitPresets(): void {
  for (const [, family, first, last = first, accent = '0', text] of PRESETS.matchAll(/^(\w+) (\d+)(?:-(\d+))?(?: A=(\d))?\n((?: .*\n)+)/gm)) {
    for (let i = Number(first); i <= Number(last); i++) texts.set(`${family}${i}`, { text: text!, accent: Number(accent) + i - Number(first) });
  }
}

function parseFormat(text: string, accent: number): CellFormat {
  const borders: Record<string, unknown> = {}, font: Record<string, unknown> = {};
  let fill: CellFormat['fill'];
  const color = (code: string): Color => {
    const base = { theme: THEME[code[0] === 'A' ? accent : Number(code[0])]! }, tint = Number(code.slice(1));
    return tint ? { ...base, changes: [['tintShade', tint]] } : base;
  };
  for (const word of text.split(' ')) {
    const [name, value = ''] = word.split('=') as [string, string?];
    if (name === 'b') font['bold'] = true;
    else if (name === 'color') font['color'] = color(value);
    else if (name === 'fill') fill = { type: 'pattern', pattern: 'solid', color: color(value) };
    else for (const side of entryOf(SIDES, name)!) borders[side] = { style: value.split(':')[0], color: color(value.split(':')[1]!) };
  }
  return { ...(Object.keys(font).length && { font }), ...(fill && { fill }), ...(Object.keys(borders).length && { borders }) };
}
