# Editing charts (`core/chart/edit`)

What PowerPoint, Word and Excel do by the tabs "Chart Design" and "Format", the panes beside them, "Edit data" and the
buttons beside a chart, as functions that give operations ("Editing" in architecture.md). The same for all three
applications: a chart is named by the path of the drawing that holds it. `edit/edit.fuzz.test.ts` tries all commands at
random, alone and by two people at once, writes the chart and reads it again; `test/charts-editing.corpus.ts` does so on
the charts of the corpus, and compares the workbook inside the file with the chart. `./dev node tools/charts/show.ts out edited`
draws a chart for every command, beside LibreOffice's picture of the file.

## Making charts, and their kind

- [x] Every kind that `CHART_KINDS` lists, from data or with a sample to type over
- [x] Another kind for all of a chart: data, titles, scales, colors, labels, trendlines and error bars stay where the new kind can have them
- [x] Another kind for some series: columns, lines, areas, points, pies, doughnuts and radars together; bars that lie among columns, on axes of their own
- [x] A second axis for some series, and back
- [-] A third pair of axes: no file can have one
- [ ] Templates (.crtx), "recommended charts"

## Data

- [x] As a table: cells typed or pasted, also beyond its edge; categories and series added, removed, moved; groups of categories; sizes of bubbles
- [x] Rows and columns switched, for values in the chart and for references to cells
- [x] The workbook inside the file follows when it is written: the cells that the data came from are changed, tables grow, all else in it stays
- [x] Charts of cells: other cells for all, for one series, series added and removed, with their references
- [x] Series and categories hidden by the filter
- [-] What hidden categories hold, in a chart linked to a workbook outside: a file only has the rest, as with Office. With the workbook inside it comes back
- [~] A workbook that the chart only links to is not opened; the chart's own values change
- [~] Formulas in the workbook inside: in cells that were edited the values replace them; the others Excel calculates anew when it opens the workbook

## Parts

- [x] Titles of chart and axes, typed or from a cell, over the plot or above it
- [x] Axes: scale, logarithm, units, display units, number format, direction, crossing, ticks, where their labels are, dates or texts
- [x] Gridlines, legend and its single entries, data table, view of charts in three dimensions
- [x] Labels: what they show, where, separator, number format, from cells; single ones moved, hidden, with a text of their own
- [x] Trendlines of all six kinds with their equation; error bars of all amounts, upwards and sideways
- [x] Gaps, overlap, holes, first angle, second plot, bubbles' size, drop lines, high-low lines, up and down bars, lines between series, a color for each point
- [x] Bins, quartiles, totals, branches of the kinds of 2016
- [ ] Projection and regions of maps: kept, not chosen
- [x] Shapes, texts and pictures on the chart

## Looks

- [x] Fill, line, effects, markers and letters of every part, of a series or of one point; a color for a branch with all that is in it
- [x] Colors for all: 17 sets as in Office, or any list. The kinds of 2016 get them as Office does, as a part beside the chart
- [~] 10 styles of our own making, for all kinds. Office's own styles are not in files, so they are neither listed nor told apart
- [x] Quick layouts for charts with axes, for slices, for branches
- [x] Reset, for all or for the selected part
- [x] Parts moved and sized, and back to where they go by themselves

## Selecting

- [x] What is where, and the bounds of every part: `hitTest`, `boundsOfElement`, `elementsIn` of `chart/paint`
- [x] What is selected stays selected when others add, move or remove series (`mapChartSelection`)
- [x] With the pointer and the keys: `edit/pointer`, a mode of `core/drawing/edit/pointer`. Slides, sheets and Word have it by the same code (`SelectedChart` in `pointer/selected.ts`)
- [x] Titles and labels written in directly, with all that formats text: a click on the one that is selected, Enter or typing. What they showed by
  themselves becomes their text (`openPart`; where it is painted, `chartText` of `chart/paint` says). In all three, and tried in browsers
- [-] Entries of the legend, categories and numbers on axes written in directly: they are cells of the data, and changed there, as in Office
- [x] Charts that two people changed at once are put right again (`repairChart`)
