# Showing sheets

`src/sheets/layout`. Measured against ECMA-376 part 1 §18 for what files can say, against Excel's behavior as it is known for how it
looks, and against LibreOffice's pages (`tools/compare/run.ts sheets`). `test/sheets-rendering.corpus.ts` shows, scrolls, probes and prints
the sheets of the corpus.

## Where Excel and LibreOffice differ, and this follows Excel

A comparison with LibreOffice's pages finds these again and again. They are meant to be so.

- **Column widths on paper.** Excel counts widths in digits of the default font on the screen, whole pixels, and prints the same number of
  digits in the font's true width: a default column in Calibri 11 is 0.71 in on paper. LibreOffice prints the width of the screen, 0.67 in
- **Row heights in the file** hold even if `customHeight` is not set. LibreOffice measures such rows again
- **A sheet without `defaultRowHeight`** has rows as high as its default font needs. LibreOffice takes 12.8 pt
- **`showZeros="0"`** holds in print too; **`applyFill`, `applyAlignment`…** say nothing about whether the cell's own format counts
- **Orientation** holds even with `usePrinterDefaults`
- **Text beside the edge of a cell** has 2 pixels of room on the left and 3 on the right
- **Manual page breaks** do not count when a sheet is fitted to pages
- **The font of a run in rich text** is complete, so what it does not say is plain, even in a bold cell. Automatic color is black;
  LibreOffice makes it white on dark cells

OpenDocument files are shown by the rules of OpenDocument (`Workbook.dialect`), and not by Excel's: widths of columns are the lengths in the
file, a line break shows without wrapping, `TRUE` is 1 in conditions, the thinnest line has no gaps, the lines around merged cells are those of
the first of them, a sheet can say that it is not to be printed (if all do, all are), and empty cells that look alike for 84 rows or more are how
the rest of a column is, and are not printed for their own sake (`empty-cells.ts`). Where a sheet is fitted to pages, the areas of its header and
footer shrink with it. Row heights are those in the file here too.

## Geometry (`axis.ts`, `geometry.ts`, `sizes.ts`, `heights.ts`)

- [x] Places of a million rows by index or by coordinate in logarithmic time; only stretches that differ take memory
- [x] Hidden rows and columns, heights of zero, `zeroHeight`, default and custom sizes, `baseColWidth`
- [x] Widths in characters ↔ pixels ↔ points, by the widest digit of the default font; exact lengths where the file has those
- [x] Automatic row heights: wrapped and rich text, large fonts, turned and stacked text. Measured when rows come into sight, kept over edits
- [x] Where another font stands in for the default one, a line is as high as the file says, for Excel saved that height for the right font
- [~] A row far down that nobody has seen counts as an ordinary one, so the scroll bar may still move a little when it is reached
- [x] AutoFit of rows and columns. Merged cells do not count, as in Excel
- [x] Sheets from right to left; columns twice as wide while formulas are shown
- [x] Zoom: scenes are in points of the sheet, and `pixel` keeps lines sharp at any size of a pixel
- [ ] Phonetic text (furigana) above cells: neither shown nor counted in heights

## Cells (`cells.ts`, `matrix.ts`, `cell-*.ts`, `place.ts`, `line.ts`, `block.ts`, `stacked.ts`)

- [x] Number formats: text, colors, `*` fill, `_` room, `#####` where a number does not fit, General with as many digits as there is room for
- [x] Values from a `Calculation` or from the file; formulas instead of results; hidden zeros
- [x] Horizontal: general, left, center, right, fill, justify, distributed (also its last line), center across selection; indents
- [x] Vertical: top, center, bottom, justify, distributed
- [x] Wrapping, line breaks, shrink to fit, rich text, reading order, text from right to left
- [x] Text over empty neighbors on both sides, also from cells that are out of sight (up to 64 columns away)
- [x] Turned text, also from cells beside what is painted; upright letters below each other. Only a cell with a border leans with its text, with
  its fill (Microsoft's article 169722). Turned by 90 degrees, text without an alignment is on the right, by -90 on the left (ECMA-376, 18.8.1)
- [x] Lines of turned text: aligned, justified and distributed along the text by the vertical alignment, spread over the width of the cell by
  the horizontal one
- [~] Upright letters in several columns (line breaks, wrapping), aligned and spread in both directions; East Asian ones from right to left, as
  LibreOffice has them. A letter takes the height of a line, so a column can hold one or two fewer than in LibreOffice
- [x] Fonts: bold, italic, underlines incl. those of accounting, strike, super- and subscript, theme and indexed colors, palettes
- [-] Outline and shadow of letters: Excel shows them only on the Mac
- [x] Fills: solid, the 17 patterns, linear and path gradients. Patterns go on from cell to cell
- [x] Borders: 13 styles, both diagonals, which of two neighbors has its way, corners, doubles that open into each other
- [~] Precedence of borders: the heavier style, and of two alike that of the cell on the left or above. Excel changes both cells when one is
  formatted, so that a file seldom has two different ones
- [x] Merged cells, also where only some of them are in sight
- [x] Lines of the grid with their color; not under text, fills and in merged cells
- [x] Table styles: 60 built-in ones as data, custom ones, sizes of stripes, stripes that pass over hidden rows, borders inside and around parts
- [x] Pivot table styles: 84 built-in ones, custom ones; headings, subheadings, subtotals, grand totals, stripes, filters above
- [~] Pivot tables whose definition is missing or damaged have only a heading and a body
- [x] Built-in cell styles come from the file; the usual style lies under tables, the cell's own format over them
- [x] Checkboxes in cells: painted, found under the pointer
- [ ] Pictures in cells (`IMAGE()`, "Place in Cell"), data types with icons: `#VALUE!` or the text

## Conditional formats (`conditions/`)

- [x] Order, stop, several that hold together; ranges of several parts; formulas from the first cell
- [x] Comparisons, text, dates, blanks, errors, duplicates and unique, top and bottom, average and deviations, formulas
- [x] Scales of two and three colors; all kinds of thresholds
- [x] Bars: gradient and solid, borders, negative colors, the axis at zero or in the middle, direction, only the bar
- [x] All 20 sets of icons as vectors, custom sets, reversed, only the icon
- [x] What a rule must know about its range is found once and kept while its values stay
- [~] Weeks begin on Sunday, whatever the locale

## In and over cells (`marks.ts`, `extras.ts`, `sparklines.ts`, `notes.ts`, `overlay.ts`, `drawings.ts`, `controls.ts`)

- [x] Sparklines: line, column, win/loss; markers, axis, colors, limits of their own or of the group, gaps, dates, hidden cells
- [~] Columns along an axis of dates are drawn with equal steps; lines are not
- [x] Marks of notes and conversations, mistakes (errors, numbers as text, formulas unlike their neighbors), what is to be ignored
- [~] Excel knows more kinds of mistakes (years of two digits, formulas that leave out cells beside them, unprotected formulas…)
- [x] Filter buttons with their states, of sheets, tables and pivot tables; the arrow of a list; the line around spilled cells
- [x] Notes that always show, and any note on demand, with the line to its cell
- [x] The picture behind a sheet
- [x] Pictures, shapes, charts and groups by all three kinds of anchors, turned ones; painted once while nothing about them changes
- [x] Charts with the values that are in the cells now, without hidden rows; names, several ranges, titles and labels out of cells
- [~] Charts of other workbooks and of formulas that are not plain ranges keep the values of the file
- [x] Shapes that show the text of a cell: what it is now, as it is formatted there
- [x] Form controls (`controls.ts`) of all eleven kinds: state, what is written on them, their fill, the entries of lists out of cells; a
  linked cell goes before the state in the file. In today's flat looks, whatever `noThreeD` says
- [x] Option buttons: the one of a group is on whose number is in the linked cell
- [x] ActiveX controls and embedded objects as they looked last, by the picture in the file
- [ ] Controls in groups: not painted, for the model has no settings for them
- [ ] Slicers and timelines: nothing is painted. The model keeps their XML

## In a window (`panes.ts`, `tiles.ts`, `headings.ts`, `hit.ts`, `navigate.ts`, `tooltips.ts`)

- [x] Frozen panes, split ones, both from right to left as well; where to scroll for a cell; scrolling by points
- [x] Tiles of 32 rows by 8 columns that keep their very scene while nothing in them changes, so that a picture of them can be kept
- [x] Headings with their states, outline symbols and buttons of the levels, all as scenes of their own
- [x] What is at a point: cell, link, note, filter button, list, checkbox, fill handle, edge of the selection, drawing, heading, the line
  between two, corner, outline, level, divider
- [x] The parts of a range in each pane, with the edges that can be seen
- [x] Ctrl+arrow, the region around a cell, the last cell, Tab and Enter in a selection, ranges grown to whole merged cells
- [x] Tooltips of links, filters and drawings; sizes while a heading is dragged
- [x] A sheet that is a chart (`chart-sheet.ts`): in the shape of its page, as large as the window or at a zoom, and what is at a point of it

## On paper (`print/`)

- [x] Paper by number or size, orientation, margins, scale, fit to pages, breaks, print areas (of whole columns or rows as far as there are cells), repeated rows and columns, order, centering
- [x] Headings, grid lines, black and white, draft, errors as something else, first page number
- [x] Headers and footers: all codes, fonts, colors, first and even pages, scaled or not, aligned with the margins or not
- [x] Pictures in them (`&G`)
- [~] `&Z` gives nothing: the environment knows a name, but no path
- [x] Notes at the end of the sheet, or where they show
- [x] Sheets that are charts; links in PDF
- [x] Sheets that are not to be printed, unless they are asked for or there are no others
- [-] Dialog and macro sheets are not printed
- [x] Without a print area (`contents.ts`): up to the last cell that shows something, also what text, merged cells and drawings reach. Pages
  without anything are left out, without painting them: one cell at the end of the sheet costs nothing
- [~] Every row of a sheet is measured before its first page is there, to know how many pages there are. That is quick unless tens of
  thousands of wrapped cells come without the heights of their rows: 67,000 with long web addresses took 18 s, before words were divided in
  half the time. What is left of a word is still measured anew for each line. A million rows of plain numbers take 82 s

## Speed

Processor time on the build server, for a window of 1920 × 1080 with 54 rows by 28 columns, of which 10 are filled with seven formats.

- [x] Opening a sheet of 500,000 rows: 0.2 s, 10,586 of its 5 million cells looked at; as many at the jump to its end
- [x] Scrolling in tiles: 2.4 ms a frame
- [~] Painting the whole window anew: 5.8 ms if its text was seen before, 7 ms with new numbers and text, 13 ms if some of it is wrapped too.
  The aim was 5 ms
