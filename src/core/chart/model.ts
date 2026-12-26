// Charts: one model for ChartML (`c:chartSpace`), the kinds Office 2016 added (`cx:chartSpace`: waterfall, treemap…), the
// charts of the binary formats and OpenDocument's.
//
// A chart has plots, which say how data is drawn ("stacked columns, on these axes"), and series, the data itself. A
// series names its plot, so making a line of one column is setting one property, and two people can change a series'
// color and its type at once. Plots and axes are found by id for the same reason. What is absent is automatic: its look
// comes from the chart's `style` and the theme, its place from the layout.
import type { Color, ColorChange } from '../color.ts';
import type { Drawing, ShapeLook, TextBody } from '../drawing/model.ts';
import type { ColorMap, Theme } from '../drawing/theme.ts';
import type { CharacterProps, ParagraphProps } from '../text/properties.ts';
import type { RichText } from '../text/text.ts';

export interface Chart extends TextLook {           // the text's look here is the default for all of the chart
  readonly plots: readonly Plot[];
  readonly series: readonly Series[];               // in the order they are listed and stacked
  readonly axes: readonly Axis[];
  readonly area?: ChartLook;                        // the background of it all
  readonly plotArea?: PlotArea;
  readonly title?: ChartTitle;
  readonly noAutoTitle?: boolean;                   // else a chart with one series is titled with that series' name
  readonly legend?: Legend;
  readonly dataTable?: DataTable;
  readonly view?: View3D;                           // for plots that are `threeD`
  readonly floor?: Wall;
  readonly sideWall?: Wall;
  readonly backWall?: Wall;
  readonly blanks?: 'gap' | 'zero' | 'span';        // what stands for a missing value. Absent: zero
  readonly blankErrors?: boolean;                   // #N/A is a missing value too
  readonly visibleOnly?: boolean;                   // leave out hidden rows and columns. Absent: true
  readonly hiddenCategories?: readonly number[];    // filtered out, by their place in the values; ascending. The newer kinds have no such filter
  readonly labelsOverMax?: boolean;                 // label points above the axis' maximum. Absent: true
  readonly style?: number;                          // 1–48; 101–148 are the same as Excel 2010 and later draw them
  readonly roundedCorners?: boolean;
  readonly date1904?: boolean;
  readonly language?: string;
  readonly colorMap?: ColorMap;                     // instead of the document's
  readonly workbook?: ChartWorkbook;                // where the data is, outside sheets
  readonly shapes?: readonly ChartShape[];          // drawn on top
  readonly theme?: Partial<Theme>;                  // what it has instead of the document's theme
  readonly parts?: { readonly style?: string; readonly colors?: string }; // ids of the media that hold them (cs:chartStyle, cs:colorStyle)
  readonly styleSheet?: StyleSheet;                 // what these say. Only read, and only for the newer kinds: the others repeat it in their own looks
  readonly pivot?: { readonly name: string; readonly format: number; readonly extra?: string };
  readonly rules?: 'libreOffice';                   // who says where its parts go. Absent: Excel, but for charts of OpenDocument, where it is LibreOffice
  readonly extra?: Extra;
}

export interface ChartWorkbook {
  readonly media?: string;
  readonly url?: string;
  readonly autoUpdate?: boolean;
  readonly edited?: boolean;                        // the values here are newer: writing brings the workbook in step, or makes one
  readonly dropped?: readonly string[];             // then: the cells of series that are gone
}

// XML that is not modeled, for writing back: by the name of its element, or for an extension by its uri.
export type Extra = Readonly<Record<string, string>>;

// ---- data ----

// Cells, and what they held when the chart was last saved. A workbook puts in what they hold now, elsewhere the values
// are all there is.
export interface ChartData {
  readonly formula?: string;                        // 'Sheet1!$B$2:$B$9'; absent: the values were typed in
  readonly values: readonly DataValue[];
  readonly levels?: readonly (readonly DataValue[])[]; // for categories in groups: the next level out, and so on. A group's name is at its first member
  readonly format?: string;                         // the cells' number format
  readonly formats?: Readonly<Record<number, string>>; // of values that have another
  readonly byRow?: boolean;                         // the cells are a row (only the newer kinds say so)
  readonly extra?: Extra;
}
export type DataValue = number | string | null;     // null: an empty cell. Among numbers, a string is an error ('#N/A')

// ---- looks ----

export interface ChartLook extends Omit<ShapeLook, 'style'> {
  readonly extra?: Extra;
}

export interface TextLook {
  readonly font?: CharacterProps;
  readonly paragraph?: ParagraphProps;
  readonly body?: TextBody;                         // `rotation` turns labels. -1000 stands for automatic
}

// The looks of the parts of a chart by their names in the file ('chartArea', 'title', 'dataPoint'…). The color 'phClr' in
// them is that of the series or point.
export interface StyleSheet {
  readonly looks: Readonly<Record<string, ChartLook & TextLook & Pick<ShapeLook, 'style'>>>;
  readonly colors: readonly Color[];
  readonly variations: readonly (readonly ColorChange[])[]; // for when the colors come again
  readonly method?: 'withinLinear' | 'acrossLinear' | 'withinLinearReversed' | 'acrossLinearReversed'; // shades of the colors, not one after the other
}

// A place, as fractions of the chart's width and height.
export interface ManualLayout {
  readonly x?: number;                              // moved from where it would be; with `xEdge`, from the chart's left edge
  readonly y?: number;
  readonly width?: number;                          // with `rightEdge`, where its right edge is
  readonly height?: number;
  readonly xEdge?: boolean;
  readonly yEdge?: boolean;
  readonly rightEdge?: boolean;
  readonly bottomEdge?: boolean;
  readonly inner?: boolean;                         // the plot area's: the axes' labels are outside of it
}

export interface PlotArea extends ChartLook {
  readonly layout?: ManualLayout;
}

export interface Wall extends ChartLook {
  readonly thickness?: number;                      // percent of the plot area's longest side
  readonly picture?: PictureOptions;
}

// How a picture fills a bar.
export interface PictureOptions {
  readonly format?: 'stretch' | 'stack' | 'stackScale';
  readonly unit?: number;                           // value of one picture of 'stackScale'
  readonly front?: boolean;
  readonly sides?: boolean;
  readonly end?: boolean;
}

export interface View3D {
  readonly rotationX?: number;                      // degrees: up and down
  readonly rotationY?: number;                      // around
  readonly rightAngles?: boolean;                   // axes stay at right angles: an oblique drawing
  readonly perspective?: number;                    // twice the angle of view, 0–240
  readonly height?: number;                         // percent of the width. Absent: fits the space
  readonly depth?: number;                          // percent of the usual
}

// ---- plots and series ----

export type PlotType =
  | 'bar' | 'line' | 'area' | 'pie' | 'doughnut' | 'ofPie' | 'scatter' | 'bubble' | 'radar' | 'stock' | 'surface'
  | ExtendedPlotType;
export type ExtendedPlotType = 'waterfall' | 'treemap' | 'sunburst' | 'histogram' | 'paretoLine' | 'boxWhisker' | 'funnel' | 'map'; // ChartML has them apart

export interface Plot {
  readonly id: string;
  readonly type: PlotType;
  readonly axes?: readonly string[];                // ids: of the categories (or x), of the values, of the series in depth
  readonly threeD?: boolean;
  readonly grouping?: 'standard' | 'clustered' | 'stacked' | 'percentStacked';
  readonly varyColors?: boolean;                    // a color for each point, when there is one series
  readonly labels?: DataLabels;                     // of all its series
  // bars
  readonly horizontal?: boolean;
  readonly gapWidth?: number;                       // percent of a bar's width between groups. Absent: 150. Also of the second plot of 'ofPie'
  readonly overlap?: number;                        // percent, -100 to 100
  readonly gapDepth?: number;
  readonly shape?: BarShape;
  readonly seriesLines?: ChartLook;                 // joining stacked bars, or the two plots of 'ofPie'
  // lines, areas and stocks
  readonly dropLines?: ChartLook;
  readonly highLowLines?: ChartLook;
  readonly upDownBars?: UpDownBars;
  readonly markers?: boolean;
  readonly smooth?: boolean;
  readonly scatterStyle?: 'none' | 'line' | 'lineMarker' | 'marker' | 'smooth' | 'smoothMarker';
  readonly radarStyle?: 'standard' | 'marker' | 'filled';
  // pies
  readonly firstAngle?: number;                     // degrees clockwise from the top
  readonly counterclockwise?: boolean;              // slices, or the corners of a radar, go the other way round: LibreOffice's own, nothing that Office knows
  readonly holeSize?: number;                       // percent
  readonly second?: 'pie' | 'bar';                  // what an 'ofPie' takes apart is shown as
  readonly secondSize?: number;                     // percent of the first
  readonly splitBy?: 'auto' | 'position' | 'value' | 'percent' | 'custom';
  readonly splitAt?: number;
  readonly splitPoints?: readonly number[];         // for 'custom'
  // bubbles
  readonly bubbleScale?: number;                    // percent
  readonly bubble3D?: boolean;
  readonly negativeBubbles?: boolean;
  readonly sizeRepresents?: 'area' | 'width';
  // surfaces
  readonly wireframe?: boolean;
  readonly bands?: Readonly<Record<number, ChartLook>>;
  readonly extra?: Extra;
}

export type BarShape = 'box' | 'cylinder' | 'cone' | 'coneToMax' | 'pyramid' | 'pyramidToMax';

export interface UpDownBars {
  readonly gapWidth?: number;
  readonly up?: ChartLook;
  readonly down?: ChartLook;
}

export interface Series extends ChartLook {
  readonly plot: string;                            // the plot's id
  readonly index: number;                           // picks the automatic color, and stays when series are reordered
  readonly name?: ChartData;
  readonly categories?: ChartData;                  // or x values
  readonly values?: ChartData;
  readonly sizes?: ChartData;                       // of bubbles
  readonly hidden?: boolean;                        // filtered out of the chart
  readonly points?: Readonly<Record<number, DataPoint>>; // points that look different. In treemaps and sunbursts, branches and leaves are counted as they come
  readonly labels?: DataLabels;
  readonly marker?: Marker;
  readonly trendlines?: readonly Trendline[];
  readonly errorBars?: readonly ErrorBars[];
  readonly smooth?: boolean;
  readonly shape?: BarShape;
  readonly explosion?: number;                      // percent of a pie's radius
  readonly invertIfNegative?: boolean;
  readonly invertedColor?: Color;                   // of negative bars then. Absent: white
  readonly bubble3D?: boolean;
  readonly picture?: PictureOptions;
  // the newer kinds
  readonly id?: string;
  readonly owner?: number;                          // the position of the series a 'paretoLine' adds up
  readonly axes?: readonly string[];                // if not the plot's
  readonly parentLabels?: 'none' | 'banner' | 'overlapping'; // treemaps
  readonly connectorLines?: boolean;                // waterfalls
  readonly subtotals?: readonly number[];           // waterfalls: points that are totals
  readonly aggregate?: boolean;                     // histograms: add up equal categories instead of counting in bins
  readonly bins?: Bins;
  readonly quartiles?: 'inclusive' | 'exclusive';   // box and whisker
  readonly meanLine?: boolean;
  readonly meanMarker?: boolean;
  readonly innerPoints?: boolean;
  readonly outliers?: boolean;
  readonly regions?: Regions;                       // maps
}

export interface Bins {
  readonly size?: number;
  readonly count?: number;
  readonly underflow?: number | 'auto';
  readonly overflow?: number | 'auto';
  readonly closed?: 'left' | 'right';               // which end of a bin belongs to it. Absent: right
}

export interface Regions {
  readonly entities?: ChartData;                    // ids of the places
  readonly colorNames?: ChartData;                  // colored by category instead of by value
  readonly labels?: 'none' | 'bestFit' | 'all';
  readonly colors?: readonly { readonly color?: Color; readonly at?: 'extreme' | { readonly number: number } | { readonly percent: number } }[]; // 2 or 3, from low to high
  readonly extra?: string;                          // the projection, the culture and the shapes of the places that came with the file
}

export interface DataPoint extends ChartLook {
  readonly marker?: Marker;
  readonly explosion?: number;
  readonly invertIfNegative?: boolean;
  readonly invertedColor?: Color;
  readonly bubble3D?: boolean;
  readonly picture?: PictureOptions;
}

export type MarkerSymbol = 'none' | 'auto' | 'circle' | 'dash' | 'diamond' | 'dot' | 'picture' | 'plus' | 'square' | 'star' | 'triangle' | 'x';
export type MarkerShape = 'arrowDown' | 'arrowLeft' | 'arrowRight' | 'asterisk' | 'bowTie' | 'hourglass' | 'verticalBar';
export interface Marker extends ChartLook {
  readonly symbol?: MarkerSymbol;
  readonly shape?: MarkerShape;                     // OpenDocument only: what it really is, where `symbol` is only the nearest
  readonly size?: number;                           // points
}

export interface Trendline extends ChartLook {
  readonly type: 'linear' | 'exponential' | 'logarithmic' | 'polynomial' | 'power' | 'movingAverage';
  readonly name?: string;
  readonly order?: number;                          // of a polynomial
  readonly period?: number;                         // of a moving average
  readonly forward?: number;                        // extended by this many categories or units
  readonly backward?: number;
  readonly intercept?: number;
  readonly showEquation?: boolean;
  readonly showRSquared?: boolean;
  readonly label?: ChartTitle;
}

export interface ErrorBars extends ChartLook {
  readonly direction?: 'x' | 'y';
  readonly type: 'both' | 'plus' | 'minus';
  readonly amount: 'fixed' | 'percentage' | 'deviation' | 'error' | 'custom'; // standard deviations, the standard error, or `plus` and `minus`
  readonly value?: number;
  readonly plus?: ChartData;
  readonly minus?: ChartData;
  readonly noEndCap?: boolean;
}

// ---- labels, titles and the legend ----

export interface LabelLook extends ChartLook, TextLook {
  readonly hidden?: boolean;
  readonly showValue?: boolean;                     // y, in scatter plots
  readonly showCategory?: boolean;                  // or x
  readonly showSeries?: boolean;
  readonly showPercent?: boolean;
  readonly showSize?: boolean;
  readonly showLegendKey?: boolean;
  readonly showRange?: boolean;                     // the text from `DataLabels.range`
  readonly separator?: string;                      // Absent: ', ', or a new line in pies
  readonly format?: string;
  readonly formatLinked?: boolean;                  // use the cells' number format
  readonly position?: LabelPosition;
}
export type LabelPosition = 'bestFit' | 'bottom' | 'center' | 'insideBase' | 'insideEnd' | 'left' | 'outsideEnd' | 'right' | 'top';

export interface DataLabels extends LabelLook {
  readonly points?: Readonly<Record<number, DataLabel>>;
  readonly leaderLines?: ChartLook | false;
  readonly range?: ChartData;                       // cells with the text of the labels
}

export interface DataLabel extends LabelLook {
  readonly layout?: ManualLayout;
  // Its fields (`TextField`) are filled in when it is drawn: 'VALUE', 'XVALUE', 'YVALUE', 'CATEGORYNAME', 'SERIESNAME',
  // 'PERCENTAGE', 'BUBBLESIZE', 'CELLRANGE' (of `DataLabels.range`), 'CELLREF', 'TXLINK'.
  readonly text?: RichText;
  readonly source?: ChartData;                      // a cell with the text
}

export interface ChartTitle extends ChartLook, TextLook {
  readonly text?: RichText;                         // neither text nor source: automatic
  readonly source?: ChartData;                      // a cell with the text
  readonly layout?: ManualLayout;
  readonly overlay?: boolean;                       // over the plot area, which does not make room
  readonly format?: string;                         // of the numbers in a trendline's label
  readonly formatLinked?: boolean;
  readonly side?: Side;                             // the newer kinds
  readonly align?: 'start' | 'center' | 'end';
}
export type Side = 'left' | 'right' | 'top' | 'bottom';

export interface Legend extends ChartLook, TextLook {
  readonly position?: Side | 'topRight';            // Absent: right
  readonly align?: 'start' | 'center' | 'end';
  readonly overlay?: boolean;
  readonly layout?: ManualLayout;
  readonly entries?: Readonly<Record<number, LegendEntry>>; // by their place in the legend
}
export interface LegendEntry extends TextLook {
  readonly hidden?: boolean;
  readonly extra?: Extra;
}

export interface DataTable extends ChartLook, TextLook {
  readonly horizontalBorder?: boolean;
  readonly verticalBorder?: boolean;
  readonly outline?: boolean;
  readonly keys?: boolean;
}

// ---- axes ----

export interface Axis extends ChartLook, TextLook {
  readonly id: string;
  readonly type: 'category' | 'date' | 'value' | 'series';
  readonly position?: Side;
  readonly hidden?: boolean;
  readonly crosses?: string;                        // id of the axis it stands on
  readonly crossesAt?: 'auto' | 'min' | 'max' | number; // where on that axis. Absent: auto, at zero if there is one
  readonly min?: number;
  readonly max?: number;
  readonly logBase?: number;
  readonly reversed?: boolean;
  readonly majorUnit?: number;
  readonly minorUnit?: number;
  readonly majorGridlines?: ChartLook;
  readonly minorGridlines?: ChartLook;
  readonly majorTicks?: TickMark;                   // Absent: 'cross'
  readonly minorTicks?: TickMark;
  readonly labels?: 'nextTo' | 'low' | 'high' | 'none'; // Absent: next to the axis
  readonly format?: string;
  readonly formatLinked?: boolean;
  readonly title?: ChartTitle;
  readonly displayUnits?: DisplayUnits;
  readonly betweenCategories?: boolean;             // of values: they cross between two categories, not in the middle of one
  // of categories and dates
  readonly auto?: boolean;                          // dates if the data has dates
  readonly labelAlign?: 'center' | 'left' | 'right';
  readonly labelOffset?: number;                    // percent of the usual distance
  readonly labelEvery?: number;                     // Absent: as many as fit
  readonly labelFit?: LabelFit;                     // OpenDocument only
  readonly tickEvery?: number;
  readonly singleLevel?: boolean;                   // the outer levels of the categories in front of the names, not as groups below them
  readonly baseTimeUnit?: TimeUnit;
  readonly majorTimeUnit?: TimeUnit;
  readonly minorTimeUnit?: TimeUnit;
  readonly gapWidth?: number;                       // the newer kinds: as a multiple of a bar's width
}
// What may be done with names that are too long to lie beside each other.
export interface LabelFit {
  readonly breaks?: boolean;                        // into lines
  readonly overlaps?: boolean;                      // they may lie on each other, and none is left out
  readonly staggered?: 'even' | 'odd' | 'auto';     // in two rows: which of them are farther away, or only if they do not fit into one
}
export type TickMark = 'none' | 'inside' | 'outside' | 'cross';
export type TimeUnit = 'days' | 'months' | 'years';

export interface DisplayUnits {
  readonly unit: number | BuiltInUnit;
  readonly label?: ChartTitle;                      // absent: not shown
}
export type BuiltInUnit =
  | 'hundreds' | 'thousands' | 'tenThousands' | 'hundredThousands' | 'millions' | 'tenMillions' | 'hundredMillions' | 'billions' | 'trillions' | 'percentage';

// ---- shapes drawn on the chart ----

// From one corner to the other, as fractions of the chart; or from a corner with a size in points.
export interface ChartShape {
  readonly from: readonly [x: number, y: number];
  readonly to?: readonly [x: number, y: number];
  readonly size?: readonly [width: number, height: number];
  readonly drawing: Drawing;
}
