# Charts (`core/chart`)

ECMA-376 part 1 §21.2 (ChartML) with Microsoft's additions ([MS-ODRAWXML]: `c14`, `c15`, `c16`, `cx`, `cs`). One model for all
applications and formats; `chartml/` reads and writes it, `paint/` draws it, `create.ts` makes new charts.

Checked by the tests beside the code; by `test/charts.corpus.ts`, which reads, writes, reads again and paints every chart of the corpus
at two sizes; by `test/charts.fuzz.ts`, which paints charts made at random; and against Office itself:

- `tools/charts/office.ts` compares with the places that Excel gives the parts of some 600 charts, or 2,400 with other sizes of the same,
  and PowerPoint those of twelve, which agree to a twentieth of a point (published by the docx4j project): limits and units of axes are the same in all, titles, legends, plot areas, bars and pies are
  where Excel has them to a tenth of a point in nine of ten, labels of points to one and a half
- `tools/charts/office-texts.ts` compares where Word and PowerPoint drew the texts of such charts: within 0.6 points in nine of ten
- `tools/charts/show.ts` draws them beside Excel's pictures (39 charts of XlsxWriter's documentation), the pictures that Word and
  PowerPoint saved with the newer kinds, and LibreOffice's; `tools/charts/speed.ts` takes the time
- `tools/charts/compare.ts` draws every chart of real documents alone and beside the picture that the file itself has of it (Office's own,
  or LibreOffice's in OpenDocument), else beside LibreOffice's page, and lists them by how different they are; with `--texts` also which
  texts only one of the two has, and with `--written odp` beside what LibreOffice makes of the file that we write
- `tools/charts/libreoffice.ts` compares the place of every text with LibreOffice's drawing of some 700 charts of OpenDocument, one for
  each rule and size, or with those of the corpus (`--corpus 300`)

Where LibreOffice and Excel differ, Excel is followed, except in charts of OpenDocument (see below). The differences that show most:

- What a file leaves out: Office 2007 means "off" by a missing boolean, later versions "on"; its axes have ticks outside, and gaps for
  missing values. Lines without `c:smooth` are straight, and there are no minor ticks unless a file asks for them
  The small packages in .doc, .xls and .ppt do not say their version: there a chart without `c:roundedCorners` is taken for one of 2007 (in files that say it, 1,246 of 1,248 are)
- Scales: Excel's rules for the ends of an axis (zero is left out if the range of the values is less than a sixth of the largest one,
  and then half that range is left below them), 5% of room, of all that is shown and not only of the values (`Format-Axis`), units of 1, 2 or 5
- In areas that are not stacked later series cover earlier ones; LibreOffice has it the other way round
- Bars that cross the axis stand on it, wherever it crosses; bars in a reversed group are reversed too
- The colors of the 48 styles, and their shades beyond the sixth series; the order of legends of stacked and lying bars, each
  plot for itself
- Fonts of 10 points (18 for titles) in plain charts, and all distances: Excel lays charts out from the outside to the inside with fixed
  margins of 11 points, and lines of text are 1.2207 times their size high, whatever the font
- As many units on an axis as leave a line of text and two more for each, at most ten; LibreOffice has more on small charts
- Pies get smaller by the same part for any labels outside, or that may be there, however large these are

## Model

- [x] Plots and series apart: a series names its plot, so that changing its type is one property, and several people can change it at once
- [x] Data as a reference and the values it had: numbers, texts, errors, empty cells, categories in levels, formats by value
- [x] Absent means automatic, everywhere
- [x] `createChart` makes any of 60 kinds (all of Excel's gallery) from a table of cells or from ready series, `sourceFromCells` finds out
  which row or column has the names
- [x] `hitTest` and `boundsOfElement`: which part of a chart is at a point, and where a part is
- [x] `touch/`: what the pointer, the keys and a reader of screens share, as data: the parts of a chart as a tree of names and values
  (`core/access` reads the same), the part under the pointer with what to show there, what a first and a second click select, where the
  arrow keys go, and a chart with one series or point highlighted and the rest dimmed

## ChartML: read and written

- [x] Transitional and strict. Strict charts are written as transitional ones
- [x] All sixteen types of plots, several of them in one chart, each on its own axes
- [x] Series: name, categories, values, bubble sizes, points, markers, labels, trendlines, error bars, shape, picture options
- [x] References with their caches, literal values, categories in several levels, dates in the 1904 system
- [x] In numeric caches Excel 2021 writes zero for text and all six classic cell errors besides `#N/A`. The cells in the workbook
  keep their errors. PowerPoint 2021 opened all 64 generated test files after the change, up from 52, and another twelve cases.
  Separately, we checked chart type and series count for 59 kinds in both PPT and PPTX. We left out maps, which may use online data.
- [x] Axes: category, date, value and series axes with everything they have
- [~] OpenDocument's 3D scatter charts become 2D scatter charts in Office. Both value axes and the data survive,
  as in slides 10 and 29 of the [OpenOffice benchmark](../../test/interop/slides-charts.ts).
  [PowerPoint checks](../../tools/office/slides.ps1) verify the chart type, axes and points after a native save.
- [x] Titles, legend and its entries, data table, manual layouts, walls and floor, 3-D view, up and down bars, all kinds of lines
- [x] [Leader lines with the default stroke](https://learn.microsoft.com/en-us/openspecs/office_standards/ms-odrawxml/80e97775-804a-4f7e-90a1-8e87e1734d83)
  use only the visibility flag in the 2012 extension, checked against the Excel chart in `tdf81396.xlsx`.
- [x] `c14`: styles 101–148, the color of inverted bars. `c15`: ranges of labels, series that were filtered out, leader lines, sizes of
  labels, text from cells. `c16r3`: errors as empty cells
- [x] Extension lists that are not known here, with the parts they refer to
- [x] Categories and series that were filtered out (`c15:filteredSeries`, `c15:categoryFilterExceptions`)
- [x] The embedded workbook or the link to one, shapes on the chart (`cdr`), a theme and a color map of its own, style and color parts
- [x] Pivot charts: the name of the table; `c:pivotFmts` is kept, not used
- [-] `c:printSettings` and `c:protection` are kept as they are. `c:clrMapOvr` is modeled
- [-] Files of Office 2007's beta, with other namespaces (17 charts in the corpus)

## `cx` charts: read and written

- [x] Waterfall, treemap, sunburst, histogram, Pareto, box and whisker, funnel, map
- [x] Data, formats, subtotals, bins, quartiles, parent labels, labels by point, axes, titles, legend, extensions
- [x] Their style and color parts are read for how they look, for only these say it. They are written as they were
- [x] The shapes of places on maps that Office saved in the file, which are drawn; they are written as they were
- [x] `mc:AlternateContent` around them belongs to whoever has the drawing

## Drawing: plots

- [x] Columns and bars: clustered, stacked, 100%; gap, overlap, inverted colors (white with a black outline if the file has none, as Word prints them), lines between stacks, pictures (stretched, stacked, scaled)
- [x] Lines and areas: plain, stacked, 100%; markers of all kinds, smooth lines, drop and high-low lines, up and down bars; automatic markers grow with the width of
  the line (7 points at three pixels, 11 at five, 17 at eight, measured in PowerPoint's pictures; not known for thinner lines)
- [x] Missing values as gaps, zeros, or passed over
- [x] Pies, exploded or not; doughnuts with several rings; pie of pie and bar of pie, split in all five ways; each slice has the whole of its gradient
- [x] A 2-D pie and a ring on top of each other share a square plot background and reserve room together for outside labels.
  Excel 2021 prints the outline of a zero slice from the rim to the center of a pie, or to the edge of the hole in a ring.
  This draws the needle in the gauge of `tdf111173.xlsx`, with the label 540. An empty cell plotted as a gap has neither.
- [x] Scatter in its five kinds, bubbles by area or width, negative ones, `[~]` 3-D bubbles are shaded, not lit
- [x] Radar: lines, markers, filled; as many units on the axis as fit its diameter (known from only two charts of PowerPoint)
- [x] Stock charts, also with volume
- [x] Surfaces: contour, wireframe, 3-D, with a legend of the bands
- [x] Combinations, with second axes
- [x] Waterfall, histogram, Pareto, box and whisker, funnel, sunburst: as Office's pictures. In sunbursts and treemaps, looks and labels
  of single points are counted over branches and leaves, as in the file. `[~]` Values without any names are numbered: what Excel does
  then is not known
- [~] Treemaps: Office sometimes puts the leaves of a branch in other rows than here; sizes, colors and labels are the same
- [~] Maps: drawn from the shapes in the file, in all projections. Without these, which only Bing has, the places are tiles with their names.
  What draws them is loaded only for documents that have one, and their outlines are read beforehand in steps that block for less than
  a tenth of a second; then the first picture takes 10 to 50 ms
- [x] Three dimensions: box, cylinder, cone, pyramid, also cut off; lines, areas, pies, surfaces; turned, in perspective or oblique; walls,
  floor and their gridlines. Faces are drawn from back to front, shaded by where they face
- [~] In three dimensions: the thickness of walls (one chart in four hundred has it) and pictures piled up on bars are not drawn, nor bevels and
  materials

## Drawing: axes

- [x] Linear and logarithmic scales, set or automatic ends and units; reversed; crossing at a value, a category or an end
- [x] Dates: base unit found from the data, units of days, months and years, points in the order of time; rows without a date and a value have no place
- [x] Labels: near, low, high; number formats through the environment, those of the cells where linked; every so many, or as many as fit
- [x] Long labels are broken over lines, else turned by 45°, else by 90°, else left out here and there, as Excel does it
- [x] Categories in levels, with lines between groups; `[~]` as plain text in front of the names if so asked (`c:noMultiLvlLbl`), by the
  words of the specification and from memory, for there was no picture to compare. Legends and labels always have them like that
- [x] Major and minor gridlines and ticks, for categories halfway between; display units with their label, titles turned or upright
- [x] Automatic titles of axes and of the chart, moved ones, and those that lie over the plot. Titles of deleted axes are drawn: a
  picture by an old Excel shows one, and today's switches them on and off apart; there was no picture by today's to compare
- [x] Names of series: "Series1" for one that has none, and nothing where the cell it is in is empty, as Excel itself has it. `[~]` A chart
  whose only series has such a name is titled "Chart Title", as in LibreOffice; what Excel does then is not known

## Drawing: the rest

- [x] Data labels: value, x, y, category, series, share, size, cells, key, own text with fields; all positions; moved, with lines leading to them
- [x] Labels that go where they fit best are in their slice near the rim if their text fits there, in two lines if need be, and else beside
  the pie, where they move along the rim until none lies on another. Of 64 whose place by Excel is known 48 are within a point, 56 within four.
  `[~]` Excel moves crowded ones other ways, by a rule that is not known: only `r15-labels-pie-twelve-bestFit` and `r15-labels-pie-everything` have
  its numbers. Files with stored places (`c15:layout`) were not yet searched for. Others may overlap, as in Excel.
  A label that was moved counts from the place beside the pie, and takes no room from it if those of its series are inside
- [x] Trendlines: linear, exponential, logarithmic, polynomial, power, moving average; carried on, through a point, with equation and R²
- [x] Error bars: fixed, percentage, standard deviation, standard error, custom; x and y; with or without caps
- [x] Legend at all sides, moved and sized; columns as many as fit; hidden entries; trendlines; the points of varied plots; the lines in
  it are longer the thicker they are, as measured at 2.25 and 3.5 points
- [x] A legend at the top right begins below the title and takes the room beside the plot and above it. LibreOffice puts it beside the title
- [x] Data table, with keys and borders, also below 3-D charts, and below lying bars under the names of the values: `[~]` from memory and Microsoft's
  pages, there was no picture by Office; 3-D bars that lie have none
- [x] A series whose cells are hidden (a formula, but no values in the file) is not drawn and not in the legend, if there are others (`0076-pptx.pptx`)
- [x] Fills, lines, shadows and glows, rounded corners, text with several formats: by the shared drawing and text layers
- [x] Styles 1–48 by the tables of §21.2.2.227, over the document's theme; the plainer look where no style applies.
  `[~]` No picture by Office was found for the dark plot areas of 41–48; LibreOffice draws them the same
- [x] Shapes on the chart, by the shared `paintDrawing`
- [x] A hundred thousand points and more: time grows with their number (150,000 columns take about a second, with labels fifteen). A data
  table is left out where its columns would be narrower than a point
- [x] Painted again after a change, a chart of three series of 100 points takes 3 to 30 ms, whatever its kind; one of 1,000 points 5 to 100.
  Words that look the same are measured once, and a map with two million points on its coasts is laid flat once (then 40 ms, before 1,200).
  `[~]` Three series of 5,000 points take 10 to 35 ms as columns, bars, lines, areas, bubbles or points, but 100 to 400 in three dimensions
- [x] Numbers of any size, scales and settings that make no sense: everything has a place, and nothing goes on forever. Numbers count up to
  1E+150, dates up to the year 9999
- [x] Automatic layout by the rules that Excel's numbers show, see above. `[~]` For 3-D charts, radar charts and pies with a second plot
  there are no numbers, only few pictures. How high a box in perspective is that does not say so, and from where one sees it, is from
  four small pictures of PowerPoint's
- [x] A chart that has not changed is not laid out again: `paintChart` remembers its scene for as long as the chart object, its size and
  what it needs from outside are the same

## Charts of OpenDocument (`paint/libreoffice`)

There LibreOffice is right by definition. Its rules replace Excel's where the reader says so (`Chart.rules`), and are loaded only for such documents.
How many texts are within a point of LibreOffice's, in the charts of `tools/charts/suite.ts`:

- [x] Plain charts, lying ones, titles, legends, scales, two axes, stock charts, labels of bars, lines and points: 98 to 100 %
- [x] Pies and rings with labels at all places: 100 %, within 0.3 points
- [x] Radars 93 % (`radar 8x12 10pt` is off by 7 points at one unit), bubbles 97 %, long names 91 %, names of months 94 %, many names 97 %
- [~] Labels in the middle of areas: LibreOffice has them between the value and the bottom of the plot, here they are at the value
- [~] Logarithmic scales: all stands on the lowest line since a fault was found (20 % before); not measured again
- [~] Three dimensions at right angles: boxes, deep ones, lying ones, lines and areas are within one to three points at 16 × 9 cm, but only 13 to 51 % of
  the texts within one, and up to 80 points off in some sizes (`tools/charts/libreoffice.ts --each 3-D`)
- [ ] Three dimensions in perspective (axes 20 to 50 points off) and 3-D pies (labels up to 57 off): still by Excel's rules
- [ ] Not measured yet: names and equations of trend lines, error bars, axes of dates, data tables, small ticks, the order of stacked legends
- [ ] The charts of real files: `tools/charts/libreoffice.ts --corpus 300` and `tools/charts/compare.ts odt ods odp ott ots otp --all --name odf` have not been run
  to the end, nor `--written odp` for rings and for pies with a second one since the writer changed

## Charts of the old formats (`core/ole/chart`)

[MS-XLS] 2.4 and [MS-OGRAPH], for sheets, and for the objects in old documents and presentations. What the specifications leave open
is as Excel has it where it saved the same workbook in the old format and in the new one (OpenOffice's test documents, from the versions
5 to 2007).

- [x] All types with their series, points, markers, labels, trendlines, error bars, axes, titles, legends, drop and high-low lines
- [x] Data by reference, by value, and from the sheet of Microsoft Graph, by rows or by columns; the formats of the cells.
  Shares, which Microsoft Graph counts in percent
- [x] Series in the order of the file, with the colors that their numbers give them; colors by palette, window or document
- [x] What is automatic: thin lines in the color of the window's text, white areas, the palette's colors, fonts by what they are for
- [x] Places: of the plot and the legend as the old versions stored them, and as the newer ones do beside these. A legend that was as
  large as its entries is so again, where Excel keeps the box of its old version: nearly the same, but sometimes too small.
  A box of another size gets the room that as many rows need today: the old programs moved them together rather than lose one
- [x] What Excel 2007 and later say in records of their own: looks and texts as DrawingML, layouts, theme, style, and properties such as
  smooth lines, bases of logarithms, and texts over the plot
- [x] Excel 5: a chart without a frame has the background and the line of its object
- [x] Shapes on charts, with their texts, which stay upright, keep Excel's distances from the sides, and are cut off below
- [x] Embedded charts in another size than they were made in: text and lines are larger or smaller with them
- [~] The old programs left out labels of axes, broke legends and rounded shares (always to a sum of 100%) in ways that Excel does not have
  any more; here they are drawn as Excel does it today. Viewers show the saved picture of an object until it is edited
- [x] Colors of embedded charts. In a presentation, a graph that is to follow the scheme (`exColorFollow`, so in 71 of 72) has the slide's
  text, background and six more colors: places 24 to 29 of its palette are both accents, both links, the second background and the
  second text. The palette says the same in 62 of them; in four presentations where it does not, PowerPoint drew them in the slide's.
  Charts of Excel have the theme in their workbook. One that names none has that of Excel 2007 in Word and the slide's in PowerPoint
  (one file of each shows it)
- [~] The sides of 3-D bars and slices are shaded as Excel does it today; the pictures of Microsoft Graph have darker ones
- [ ] Charts of Excel 3 and 4, whose records [MS-XLS] leaves out: only size and background are read, with a warning

## Open

- [ ] Every chart of real documents beside its picture (`tools/charts/compare.ts`): 402 of Word and PowerPoint were compared, about half of them, and the 64 worst
  looked at. Begin again with `docx docm dotx pptx pptm potx --all --name wordslides --worst 64` (then the same with `--more`; twenty minutes do not suffice), then `xlsx xlsm xltx --without docx4j-chart-render`, then the old formats
- [ ] `tools/charts/office.ts` over all of Excel's charts was not run again since labels that fit best, empty rows of dates, hidden columns and the newer kinds' limits
  changed. Before: plot areas left 86 %, top 100, right 96, bottom 99, axes, titles and legends 100, bars 93 to 98, labels 78 and 83
- [ ] The box of 3-D charts in PowerPoint is smaller than here, 412 × 258 for 473 × 290 pixels in `Chart_3D (Column).pptx`, with everything else in its place
- [ ] The writers of `doc` and `rtf` bring what draws maps and OpenDocument's charts with them (`paint/complete.ts`), so also whoever copies text in Word documents.
  Better: their `index.ts` waits for `loadPainters` and hands over what paints charts

## Not here

- [-] New values from the cells: `sheets/layout/chart-data.ts` puts them in before painting, and leaves out hidden rows
- [-] Pivot charts' field buttons, and the filter buttons of newer versions: they belong to the application, not to the chart
- [-] Charts of `xls`, `xlsb` and OpenDocument are written by the parts for these formats, and those of OpenDocument read, from and into this model
