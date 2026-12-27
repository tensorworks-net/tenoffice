# Showing sheets

`src/sheets/layout`. Measured against ECMA-376 part 1 §18 for what files can say, against Excel's behavior as it is known for how it
looks, against pictures that Excel itself left in files (below), and against LibreOffice's pages (`tools/compare/run.ts sheets`). `test/sheets-rendering.corpus.ts` shows, scrolls, probes and prints
the sheets of the corpus.

## What Excel itself says

Workbooks embedded in documents have a picture beside them that Excel painted, and old files have one as their thumbnail. We also
compare against PDFs printed by Excel 2021, and measure row heights and column widths directly in generated workbooks.

- 16 pictures of embedded sheets and 10 thumbnails were looked at beside ours: cells, borders, wrapping, tables, filter buttons, notes and
  icons are nearly the same
- The sizes of headings follow what was measured in 96 thumbnails. In these, baselines are at the same pixel as ours (Calibri 11, Arial 10,
  Verdana 10), 440 rows are as high, and in 71 all columns are as wide. The others are from another resolution or in a default font that
  another one stands in for
- Scales of fitted sheets: ours are the ones that Excel saved in 130 of 307 sheets, within 1 % in 180
- Automatic heights: 85 of 133 combinations of font, size and weight are right. Most of the others are in fonts that are not here
- [~] Excel cuts a height of 14.45 points to 19 pixels; here it stays as it is, for a sheet to be as long at every zoom
- [x] On paper, convert heights to quarter pixels, round the corresponding quarter dots and drop the fraction
  of a dot before scaling. A 28.35 pt row with Calibri 11 prints at 228 dots whether set individually or by
  default (tdf#144642 and tdf#145129). Checked against Excel 2021 PDFs for 160 Calibri row heights and
  152 Arial row spacings, plus 189 spacings with three fonts at 100%, 75% and 50%.
- [~] On the printer used for the Excel references, A4 sheets at fixed zoom keep their original page breaks
  when reduced to Letter. The comparison uses the original scale to fit cells, then paints at the reduced
  scale. Checked both sides of the first page break with 90 generated sheets. The printable short side varies
  by several dots with the margins. The comparison uses the limit measured near one-inch margins.

## Compared with LibreOffice's pages

200 files of each format up to 500 KB, on December 26, 2026, without those that change with the time of day or with random numbers. `TODAY()` is the day
of the reference.

- xlsx: 80.6 points of 100, as many pages in 99 %; 47 as good as the same, 100 near, 51 clearly wrong
- xls: 76.7 points, as many pages in 94 %, before the last changes of this day (fills alone on a page, the scale of an empty one)
- ods: 89.1 points, as many pages in 99 %; 93 as good as the same, 67 near, 33 clearly wrong
- [ ] Not compared again since letters in cells follow the program (`CellRules.letters`): `tools/compare/run.ts sheets --sample 200 --format ods`, and `xls`, which
  needs more than the 20 minutes that a job has while the servers are full
- Pages that are more or fewer, by cause: rows that LibreOffice measures anew or that are higher in its fonts (xls and ods, most of them), a scale to fit
  that comes out one percent apart, damaged files of which each reads another part, sheets of macros, rows that it lets be higher than 409.5 pt.
  In an xlsx or an xls whose Excel left its count or its widths in the file, ours are those
- Looks that are clearly wrong, by cause: what the next section lists; functions that LibreOffice does not know or works out anew; fonts that are missing
  there and here, with other stand-ins; charts in three dimensions and the room around a plot; East Asian rows; dates whose order hangs on the country;
  shapes that are skewed and lines with measures in OpenDocument (`core/odf`)
- [x] Pivot tables that Excel computes when it opens the file (`refreshOnLoad`), whose cells are not in it: the readers work them out

## Where Excel and LibreOffice differ, and this follows Excel

A comparison with LibreOffice's pages finds these again and again. They are meant to be so.

- **Column widths on paper.** Excel counts widths in digits of the default font on the screen, whole pixels, and prints as many digits of
  whole dots of a printer: a default column in Calibri 11 is 0.72 in on paper. In LibreOffice a digit takes whole twips, and a column without a
  width is 5 pixels wider than its digits: 0.67 in, or 0.69 in from an xls. The comparison uses LibreOffice's (`asInLibreOffice`)
- **Row heights on paper.** Excel's rows are whole dots of the printer (600 to the inch), once at 100 % and again in the size they are printed in. How high
  the usual row is depends on the default font: 3 % lower than on the screen in Calibri 11 and Arial 10, 9 % higher in Comic Sans MS 10. `excel-lines.ts` has what
  Excel 2021 made of 56 fonts, asked with `tools/office/lines.ts`; a font that Windows does not have counts
  as Arial, `Helv` as MS Sans Serif, `Times` as Times New Roman. LibreOffice's are those of the file,
  in xlsx cut to whole pixels if they were not set by hand (16 pt are 15.75). The comparison uses these too
- **Where a sheet begins on paper.** Excel puts it 5.5 dots to the right of the margin and 4.5 below it, however large it is printed, and 3.2 dots before the middle
  if it is centered. The default printer reserves 10 dots for the lines at the edges, based on the scales Excel saved in 1,733 sheets fitted to one page.
- **Fitting to page height** needs one more dot than fixed zoom. In Excel 2021, 490 rows of 12.75 pt on Letter with one-inch
  margins fit at 11 % fixed, but fit-to-page picks 10 %. Reducing the bottom margin by one dot changes that to 11 %
- **Letters on paper** take whole dots each, in a size of whole dots: a line of Arial 10 is 0.7 % shorter than its letters are. Lines may so end at another word than
  on the screen, in Excel as here (`print/in-dots.ts`). The outline of a printed grid and the lines of printed headings are 8 dots thick in every size
- **A font of the theme** (`scheme`) is the one that the theme has for Latin letters, whatever name stands beside it: files from Japan and China name one of theirs. Asked with eight fonts, in cells and as the default font
- **Headers and footers** on paper: lines as high as rows there, the parts of a footer end together, a single line keeps 8 dots free on each side. All to 0.2 pt from Excel in 20 workbooks. Those that do not align with the margins are 54 pt from the sides; in .xls that is so unless a record of Excel 2007 says otherwise
- [x] What Excel prints of a sheet ends with the cell that a drawing touches, with its outline and its shadow too, also if it ends just where that cell begins (10 files). A print area of all
  256 columns of an .xls is the whole sheet, of which what is used is printed; a chosen area prints its empty pages (7 files)
- [x] Rows are measured with the cells in hidden columns, as wide as these would be, and get a pixel for a border that the row itself says is thick (`thickTop`, `thickBot`), whatever its cells have (5 files).
- [x] Excel counts a column's font where neither the row nor a cell overrides it. A single column with a larger
  font also raises missing rows in .xls. A sheet formatted all the way across can use a smaller font than Normal.
  Checked with 42 generated .xls, .xlsb and .xlsx files. In `blaw272gradesSTUDENT.xls` all 1,025 words are on the right lines.
- [x] Latin letters in Batang, Dotum, Gulim and MS PGothic at 8 to 12 pt, regular, measured with Excel AutoFit
  (`tools/office/letters.ps1`). These widths affect which lines fit on screen. `kluwer.xls` now prints 39 pages as in Excel.
- [x] For MS PGothic, Excel 2021 PDFs supply digit widths at 8 to 12 pt and the advances of 402 characters
  in regular and bold, including Japanese kana and punctuation. Excel may wrap immediately before closing
  punctuation or after an opening bracket. On `cell-justify-distributed.xls` all 3,420 words now match their
  reference pages. Rotated paragraphs still differ in punctuation placement and some line breaks.
- [x] When Calibri is missing, use Excel's measurements for regular ASCII text at 8 to 12 pt for wrapping.
  The score for `0896-xlsx.xlsx` rose from 72.2 to 94.7.
- [x] For regular Arial 8 to 12 pt and a seven-pixel digit, AutoFit measures whether ASCII text fits
  on one line. Trailing spaces take no room and Arial 12 takes two more pixels of padding. Checked both sides of 140 breaks in Excel 2021
  with Calibri 11 as the default and again with Arial 10. Manual breaks start new paragraphs, including
  blank ones. AutoFit wraps words using the measured screen widths. Checked
  1,470 generated paragraphs across five sizes. For simple words these measurements can increase a stale
  automatic height. They leave custom heights alone. Hyphenated words, long words that do not fit and other
  possible breaks still use the font provider's widths. `0388-xls.xls` now has 99.13% of words on
  the right line, up from 63.25% with the old row heights and print scale.
- [~] Arial 10 regular and bold with indents, punctuation and repeated spaces. Of 2,160 generated
  paragraphs in Excel 2021, the measured rule covered 1,929 and matched all their line counts.
  The other 231 fell back to the font provider. All 60 boundary cases gave the same heights in XLS and XLSX.
  Page three of `pwpSurveyResults.xls` still fits a paragraph that Excel places on page four.
- [x] Cells with a missing symbol font use the same Unicode substitution in a single line as when wrapped.
  In `form_rso_1.xls` the printed β−, γ and η are within 0.2 pt of their Excel positions. Excel's PDF
  exposes the original Latin codes for those glyphs, so the page looks closer even as fewer words match.
  Checked 88 word positions in Symbol against generated Excel 2021 PDFs at 99% and 100% scaling, within 0.5 pt.
- [x] With a seven-pixel digit, Excel AutoFit needs at least seven extra pixels, and for long lines four plus
  one per 28 pixels of text, rounded up. `tools/office/letters.ps1 -CheckWrap` checks both sides of 140 breaks
  across five sizes of Calibri with letters, spaces and digits.
  In `0492-xlsx.xlsx` the extra line in row 458 now gives 44 pages instead of 40, with all 9,538 words on the right line.
- [x] With eight-pixel digits, AutoFit adds one pixel per 32 on long lines of Latin text in MS PGothic.
  Checked at 8 to 12 pt in Excel 2021. `jp.xls` prints 38 pages as in Excel, down from 40.
  Its text still has different line breaks in some Japanese cells.
- [x] A merged range extends the printed area to its last visible cell even when empty or outside the other cells.
  Checked in Excel 2021 with 72 workbooks, with and without grid lines. Whole rows and columns still go by their contents.
- [x] Whole-row fills and borders print through stored cells in each block of 16 rows, except where a cell
  overrides the row format. Moving the last formatted cell from row 32 to 33 in an Excel 2021 test changed
  seven pages to three. This accounts for the last four pages of `SuggestedList.xls` and six in `7_gradebook_xls.xls`.
- [x] Within a block's stored columns, a column fill or border can extend the printed area down through
  otherwise blank rows. A hidden column or an explicit cell format can prevent that. In Excel 2021 these
  differences changed the one-page scale of six rows between 55% and 57%. The first page of `0334-xls.xls`
  now prints at 54% and all five pages match Excel's paper sizes.
- [x] A medium or thick bottom border below repeated title rows takes eight additional printer dots on
  pages where the titles repeat. Checked the position at 35%, 60% and 100% and both sides of a page
  break in Excel 2021. In `ApprovedStandardsandMetrics.XLS`, 99.95% of words are on the right line,
  up from 43.50% over 20 pages.
- [x] The inset for horizontal cell text starts eight printer dots below the margin, even at small scales.
  Checked the baseline at 13 zooms in Excel 2021. At 10% in `0226-xlsx.xlsx`, 99.99% of 11,436 words now
  match their reference lines. In rows with mixed font sizes Excel can use one baseline for all
  bottom-aligned cells, while we still position each independently.
- [x] The Office comparison uses the printable margins of the lab printer in both orientations. In Letter
  landscape, Excel 2021 used 9.12 pt at the top and 12.48 pt on the left when asked for zero. This
  accounts for the vertical position of the centered floor plan in `6th floorplan 10.04.xlsx`. Measured
  on Letter, Legal, Executive, A5 and B5. The metric paper limits are approximate within two printer dots.
- [x] On Letter and Legal the Office comparison reserves eight dots inside the margins and adds one dot
  per whole half inch of each margin on the short axis, per whole inch on the long axis. Fitting needs
  one more dot on each axis without a repeated title. Checked both sides of page breaks in portrait and landscape in Excel 2021.
  At 99% the last column of `form_rso_1.xls` now goes to page two. With zero margins the fourth page of
  `0388-xls.xls` fits at 64%. Its long URL on page two still wraps differently.
- [x] Measure the print extent of sideways shapes from their turned box before adding outline and shadow.
  In `tdf135828_Shape_Rect.xlsx` the 77° arrow now includes the tip in column D, as in the Excel 2021 PDF.
- [x] Printed cell borders belong to the page with the cell, including at manual breaks. Checked with
  four distinct colors at a row and column break. Page three of `ZONE3TILDEN.xlsx` now matches the Excel image.
- [x] Cell fills on Excel's printer repeat every eight printer dots, even when scaled down. Checked the
  17 two-color patterns at 50% and 100% in Excel 2021. All 68 tiles in the PDFs for two color pairs
  match pixel for pixel. `PatternPaint.bitmap` optionally carries the same tile as raster data for PDF
  viewers that merge fine vector lines. Screen cells still use the original six-point vector patterns.
- [x] Excel starts drawings 3½ printer dots above and to the left of the grid and clips them over an
  extra eight dots. Checked at 50%, 90% and 100% and with two line weights across a break. The second
  page of `AS2004puna.xls` now scores 97.5% against the Excel image, up from 4.7%. Centering can
  differ by a couple of printer dots.
- [~] Embedded Excel 5 charts use a five-pixel inset for the two-dimensional plot and keep the saved
  height of perspective plots, including those marked automatic. Checked against Excel 2021 conversions
  of 16 flat and 16 three-dimensional charts. In `chart_charttype_bar_import_biff5.xls` all 11 pages
  keep their sizes. Some labels and the proportions of three-dimensional plots still differ.
- [x] In right-to-left sheets Excel determines how far the text reaches before mirroring a page. Checked across
  80 combinations of alignment and text length. `viewsettings_import_biff12_12.xlsb` now prints 39 pages.
- **Columns wider than a page** are printed as wide as the page. Text in them is aligned and broken there, and goes on over the next pages if nothing is beside it. To fit a sheet, all columns get smaller until the widest has room
- **Empty pages** are printed between others, but not after the last that has something on it: a fill, a border, a space or a formula is something
- **Beside text on paper** there is a quarter of a digit of the font of the cell, not of the default font. Lines that are broken may be 3 dots longer than others have room
- **Rows from elsewhere** (the default height is not that of the default font here) are measured again, but those that are a whole number of our lines high keep that: Excel measured them so, with letters in whole pixels
- **A row of one line with a text that takes several** is measured again though the file gives it a height, for Excel measures all rows again that nobody set by hand
- **To fit a sheet to its pages**, Excel keeps room for repeated rows and columns on every page, also on the one they are from
- **Text at the bottom of a cell** is 1 pt higher in LibreOffice. In 96 thumbnails by Excel it is where it is here
- **Letters in cells** do not move closer to each other in Excel and are never joined: in 154 thumbnails that it wrote as WMF each has the same advance whatever
  follows it. LibreOffice does both, and so do we for OpenDocument files
- **Row heights in the file** only hold in Excel if `customHeight` is set: it measures all others again when it opens a file (asked on 2026-12-26
  with 12 workbooks of ours and 60 real ones). That comes to the same unless the file was saved where rows of the default font had
  another height: `defaultRowHeight` is 14.4 with Calibri 11 on a large screen, 12 with Arial 10 on a Mac, and Excel has 15 and 12.75. Only then do we
  measure again (`heightRule`), and if we have the measures of the font: 3,112 of 3,156 rows are as in Excel, before it were about 2,450. LibreOffice always measures again
- **Pages without margins in the file** have 0.7, 0.75 and 0.3 in in Excel, those of an .xls 0.75, 1 and 0.5 in
- **A sheet without `defaultRowHeight`** has rows as high as its default font needs. LibreOffice takes 12.8 pt
- **`showZeros="0"`** holds in print too; **`applyFill`, `applyAlignment`…** say nothing about whether the cell's own format counts
- **Text higher than its cell**, in the middle or at the bottom, shows its first lines, and only those that have room for half of
  them or more: in a thumbnail by Excel a row of 1¼ lines has one, where a single line would be; the half is a guess. LibreOffice also shows one that is cut, and so do we for OpenDocument files
- **Orientation** holds even with `usePrinterDefaults`
- **Printed grid lines** end at cells with a fill, as on the screen: [Microsoft says](https://support.microsoft.com/en-us/Excel/show-or-hide-gridlines-on-a-worksheet) that
  one has to take the fill away to see or print them. LibreOffice prints them over it
- **Pages without anything** between the first cell and the last are printed by Excel, blank, as
  [Microsoft says](https://learn.microsoft.com/en-us/troubleshoot/microsoft-365-apps/excel/blank-pages-unexpectedly-printed), and so they are here. LibreOffice
  leaves them out, and so do we for OpenDocument files; the comparison leaves them out too (`SheetEnvironment.emptyPages`)
- **Numbers in the format `@`** are on the left, booleans in the middle, and an underline of accounting is as wide as the cell
- **Digits.** The widths of columns that Excel saved are whole pixels only for a digit of so many: that is taken for the default font's where another
  font stands in for it
- **Rows higher than 409.5 pt** do not exist in Excel, whatever the file says; in LibreOffice they do
- **Vertically centered text** that is higher than its cell loses its last lines; in LibreOffice the first and the last
- **Notes** are printed only if the page setup says so. LibreOffice prints those that are open
- **Dialog sheets and macro sheets** are printed; LibreOffice shows macro sheets with results instead of formulas
- **A formula of more than 8,192 characters** and functions that LibreOffice does not know show what the file has saved
- **Chart sheets** in XLSX and XLSB print at their saved size and offset relative to the top left margin.
  Excel clips the portion outside the opposite margins. In the Apache Calc `sheettypes_import_biff12_11.xlsb`
  reference the 725.25 pt chart is wider than the 684 pt print area. Only the start of the legend is visible.
- **XLS chart sheets** have three print modes. Excel 2021 interprets `PrintSize` 1 as actual size, 2 as
  proportional and 3 as full page. [MS-XLS §2.4.204](https://learn.microsoft.com/en-us/openspecs/office_file_formats/ms-xls/67d08dd9-153e-4763-8519-8354a5ef3ace)
  lists 1 and 3 in reverse. Changing just that record on the same generated chart on landscape Letter
  produced sizes of 399.75 × 300, 608.25 × 457.5 and 674.25 × 457.5 pt in that order. Excel confirmed
  those sizes again on three XLS exports from TenOffice. Saving to XLSX or XLSB fixes the frame for
  the sheet's current paper. The remaining space at the edges depends on the printer and is approximate.
- **Text beside the edge of a cell** has 2 pixels of room on the left and 3 on the right
- **Manual page breaks** do not count when a sheet is fitted to pages
- **The font of a run in rich text** is complete, so what it does not say is plain, even in a bold cell. Automatic color is black;
  LibreOffice makes it white on dark cells

OpenDocument files are shown by the rules of OpenDocument (`Workbook.dialect`), and not by Excel's: widths of columns are the lengths in the
file, a line break shows without wrapping, `TRUE` is 1 in conditions, the thinnest line has no gaps, the lines around merged cells are those of
the first of them, a sheet can say that it is not to be printed (if all do, all are), and empty cells that look alike for 84 rows or more are how
the rest of a column is, and are not printed for their own sake (`empty-cells.ts`); cells that are not there have the look of their column. Where a sheet is fitted to pages, the areas of its header and
footer shrink with it.

- [x] What else is LibreOffice's way in these files: a number that does not fit is always `###`; one in the format General has all the digits that there
  is room for, and at most the decimals that the usual style of the file says (one file of some 150 shows more there, `64K_Chart1.ods`); links are navy and underlined; open notes are printed where they are;
  controls that are not to be printed are not; text boxes that name no common style have no room around their text; a cell that is a link and
  nothing else is one line high
- [~] LibreOffice shows headers and footers only if the page style has properties for them. We show their text anyway
- [~] Dates that go by the language of the system (`number:automatic-order`) are in the order that the file has them in
- [x] Heights of rows in OpenDocument (`cell-rules.ts`): the file's hold for rows set by hand only. All others are measured as LibreOffice does:
  a line of 1.18 of the letters' size, at least 12.8 pt for a row without text; the letters of cells that are not there count; a height
  that takes as many pixels as before stays. In 57 of 71 files compared the rows agree to 0.15 % over a page
- [x] Room around the text (`CellAlign.padding`), which makes rows higher too
- [~] In 13 of the 71 files rows still differ by 0.2 to 7 % over a page, each for a reason of its own that was not found

## Geometry (`axis.ts`, `geometry.ts`, `sizes.ts`, `heights.ts`)

- [x] Places of a million rows by index or by coordinate in logarithmic time; only stretches that differ take memory
- [x] Hidden rows and columns, heights of zero, `zeroHeight`, default and custom sizes, `baseColWidth`
- [x] Widths in characters ↔ pixels ↔ points, by the widest digit of the default font; exact lengths where the file has those
- [x] Automatic row heights: wrapped and rich text, large fonts, turned and stacked text. Measured when rows come into sight, kept over edits
- [x] Recheck an automatic row saved at a single line when its turned text needs more room.
  In `RowHeightTdf165003.ods`, row five grows for 90-degree text even after conversion to XLSX.
- [x] Where another font stands in for the default one, a line is as high as the file says, for Excel saved that height for the right font
- [~] A row far down that nobody has seen counts as an ordinary one, so the scroll bar may still move a little when it is reached
- [x] AutoFit of rows and columns. Merged cells do not count, as in Excel
- [x] Sheets from right to left; columns twice as wide while formulas are shown
- [x] Zoom: scenes are in points of the sheet, and `pixel` keeps lines sharp at any size of a pixel
- [x] Rows that are hidden unless the sheet says otherwise (`zeroHeight`), from xlsx, xlsb and xls
- [x] When hiding rows to the end, use `zeroHeight` only if it saves row records. Rows with cells stay hidden,
  including a single value on the last row. The XLS writer counts only the rows and columns that fit.
- [~] For blank rows that must be named above a hidden stretch, keep the saved default height where a column font
  could change it. This can differ from a height measured on another screen. Without a saved default the column font
  may still make these rows taller. Empty rows represented by `zeroHeight` lose individual heights and thick border
  flags when shown again.

## Cells (`cells.ts`, `matrix.ts`, `cell-*.ts`, `place.ts`, `line.ts`, `block.ts`, `stacked.ts`)

- [x] Number formats: text, colors, `*` fill, `_` room, `#####` where a number does not fit, General with as many digits as there is room for
- [x] Values from a `Calculation` or from the file; formulas instead of results; hidden zeros
- [x] Horizontal: general, left, center, right, fill, justify, distributed (also its last line), center across selection; indents
- [x] Vertical: top, center, bottom, justify, distributed. Excel centers a single distributed line.
- [x] Wrapping, line breaks, shrink to fit, rich text, reading order, text from right to left
- [x] Text over empty neighbors on both sides, also from cells that are out of sight (up to 64 columns away)
- [x] Turned text, also from cells beside what is painted; upright letters below each other. Only a cell with a border leans with its text, with
  its fill (Microsoft's article 169722). Turned by 90 degrees, text without an alignment is on the right, by -90 on the left (ECMA-376, 18.8.1)
- [x] Lines of turned text: aligned, justified and distributed along the text by the vertical alignment, spread over the width of the cell by
  the horizontal one
- [~] Upright letters in several columns (line breaks, wrapping), aligned and spread in both directions; East Asian ones from right to left, as
  LibreOffice has them. A letter takes the height of a line, so a column can hold one or two fewer than in LibreOffice
- [x] Excel stacks letters in square steps, wraps at word boundaries and centers short stacks with vertical
  distribution. Excel 2021 prints horizontally distributed East Asian columns leftward from their original
  right edge, clipping columns outside the cell. The model and on-screen display retain all the letters.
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
- [x] Pictures in cells (`IMAGE()`, "Place in Cell"): fitted, filling, at their own or a given size (`cell-pictures.ts`)
- [ ] Data types with icons: only the text
- [~] Phonetic text above cells that show it (`phonetics.ts`): its font, script and alignment, counted in heights; not in turned text. Only two
  workbooks of 10,114 show any (`cellformat_import_xml_11.xlsx`, `_12.xlsx`): readings are right there and
  fit into the heights that Excel gave these rows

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
- [x] Also years of two digits in text, formulas that leave out cells beside them, formulas in cells that are not locked, formulas unlike the rest of their table column
- [x] Filter buttons with their states, of sheets, tables and pivot tables; the arrow of a list; the line around spilled cells
- [x] Notes that always show, and any note on demand, with the line to its cell
- [x] The picture behind a sheet
- [x] Pictures, shapes, charts and groups by all three kinds of anchors, turned ones; painted once while nothing about them changes
- [x] Printed offsets inside cells follow their rows and columns. Absolute positions and explicit widths and heights stay in points.
  Measured in 24 generated Excel 2021 PDFs, for six default fonts and sizes in both xlsx and xlsb
- [x] Charts with the values that are in the cells now, without hidden rows; names, several ranges, titles and labels out of cells
- [~] Charts of other workbooks and of formulas that are not plain ranges keep the values of the file
- [x] Shapes that show the text of a cell: what it is now, as it is formatted there
- [x] Form controls (`controls.ts`) of all eleven kinds: state, what is written on them, their fill, the entries of lists out of cells; a
  linked cell goes before the state in the file. In today's flat looks, whatever `noThreeD` says
- [x] Option buttons: the one of a group is on whose number is in the linked cell
- [x] ActiveX controls and embedded objects as they looked last, by the picture in the file
- [x] What a press on one does (`controls/press.ts`): a box, an option button, an entry of a list or of a drop-down, the arrows, the bar and the thumb of a
  spinner or a scroll bar, between their limits. `controlChange` says what is to be written, into the linked cell and into the control
- [x] `setControl` (`sheets/edit/controls.ts`) writes it, and the pointer works them (`sheets/input/working.ts`)
- [ ] Controls in groups are painted as the shapes they are, without their state: the settings of a control belong to a drawing of the sheet, and a
  group is one. 8 of 10,114 workbooks have any
- [x] Slicers of tables and pivot tables, and timelines (`slicers/`): caption, buttons with their states, columns, scroll bar, the built-in
  styles and those of the workbook
- [x] What a press on one is for (`slicers/press.ts`): a button, the one that clears all, a period of a timeline, its level, how far it is scrolled.
  `setSlicer` (`sheets/edit/slicers.ts`) does it
- [~] No command filters the table or the pivot table by it yet (`sheets/edit`)

## In a window (`panes.ts`, `tiles.ts`, `headings.ts`, `hit.ts`, `navigate.ts`, `tooltips.ts`)

- [x] Frozen panes, split ones, both from right to left as well; where to scroll for a cell; scrolling by points
- [x] Rows before the frozen ones that show are out of reach, as in Excel, whose files count the frozen ones from the first that shows (`frozen.ts`)
- [x] Sheets from right to left, looked at beside LibreOffice's window and its pages: headings and the corner on the right, scrolling to the left, frozen panes,
  the frame of a selection with its handle on the left, texts, pages that begin at the right margin
- [x] Tiles of 16 rows by 8 columns that keep their very scene while nothing in them changes, so that a picture of them can be kept. `paintAhead`
  paints those beside the window one by one, for the time that is left in a frame, first where one is scrolling to
- [x] Lines are whole pixels thick and on whole pixels at any zoom and resolution, from tile to tile without gaps: looked at from 25 % to
  400 %, with 1.33, 1.5 and 2 pixels to a point, frozen, from right to left, with hidden rows and outlines
- [x] A tile is the same item for as long as it looks the same (`isLasting`), and so are the headings in groups (`heading-tiles.ts`): a canvas keeps
  a picture of each. At 200 % a tile has a quarter of the cells
- [x] Headings with their states, outline symbols and buttons of the levels, all as scenes of their own
- [x] Sheets longer than an element of a browser can be (`ScrollTrack`): a million rows at 200 % are 42 million pixels, and Firefox has 17.9, Chromium 33.6.
  The bar reaches the last row, and small steps are as large as ever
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
- [x] In a PDF the cells are a table with rows, heads and merged cells, which goes on over pages; what is repeated is no content (`tags.ts`)
- [x] Sheets that are not to be printed, unless they are asked for or there are no others
- [x] Macro sheets that are not hidden, with their formulas, as worksheets are
- [x] Dialog sheets are printed as they are drawn, without cells
- [x] Without a print area (`contents.ts`): up to the last cell that shows something, also what text, merged cells and drawings reach. Pages
  without anything are found without painting them
- [x] The first page is there without the other rows being measured (`later.ts`, `plan.ts`): of 50,000 rows after 0.3 to 0.6 s on the busy server, wrapped, fitted to
  a width or plain, where it took 2.4 s before, and each further page in 6 to 70 ms. Pages made one by one were the same as those with all rows
  measured before in 130 workbooks each of xlsx, xls and ods
- [~] Only a header with the number of pages needs all of them: `pageCount: '?'` shows a mark there until it is known, and 0.3 s are not 1.5 s

## Speed

Processor time on the build server, for a window of 1920 × 1080 with 54 rows by 28 columns, of which 10 are filled with seven formats.

- [x] Opening a sheet of 500,000 rows: 0.2 s, 10,586 of its 5 million cells looked at; as many at the jump to its end
- [x] Scrolling in tiles: 2.4 ms a frame
- [~] Painting the whole window anew: 5.8 ms if its text was seen before, 7 ms with new numbers and text, 13 ms if some of it is wrapped too.
  The aim was 5 ms
- [x] Real workbooks, window of 1440 × 810, scrolled by three rows a frame: half of 290 sheets have no frame above 7 ms, and half of the median
  frames take 0.7 ms or less. The same screen again takes 1 to 5 ms in the slowest four
- [x] What comes next is painted ahead between frames (`paintAhead`): with 8 ms for it after each frame the worst one falls from 67 to 10 ms
  in one of the slowest workbooks, 81 to 18 in another, and only 29 to 24 in a third
- [~] `test/scroll.browser.ts` in Chromium, 1440 × 810, on server1 with three times the work it has processors for, and none for graphics; the middle frame in ms, of
  which script takes half (up to 8 of it are for what comes next). The aim is 17, and a first screen in 200
  - 2,000 and 1,048,576 rows by 6 columns, 60 pixels a frame: 14 to 17 at 50, 100 and 200 %, at most 32; the bar dragged 13 to 40; the first screen 115 to
    165, at 50 % 250; the jump to the end 13 to 40, and it is the last row
  - The densest real sheet (`000032.xls`, 15,384 × 126) at 100 %: 42 before, now 20 down and 17 across; at 50 % 48, dragged by a whole window a frame 92 and 336.
    `0196-xlsx.xlsx`, formatted up to the last column: 24 down and 16 across, which took 143 while each frame measured all its columns
  - As a phone has it (390 × 844, three pixels to one, two rows and a column frozen): 25 to 40, of which script takes 6 to 16. The rest is moving three
    million pixels without a graphics processor
  - [ ] Open: a quiet machine, a real phone, and all ten of the heaviest with the last version: `Database_excel95`, `000032`, `002505`, `nj_rc03_data`, `000043` (xls),
    `0381`, `0594`, `0109`, `0196`, `modeldutch` (xlsx), with `--zoom 0.5,1,2`, also `--phone --frozen`; `--plain` is without kept pictures. What is left at 50 % is
    writing new texts, 20 µs each
- [ ] `examples/together/view/sheets.ts` has neither `paintAhead` nor `ScrollTrack`, zoom, or `dir="rtl"` with `Math.abs(scrollLeft)`: `test/app/scroll.ts` shows how
- [~] The first screen: half within 91 ms, 95 % within 936 ms, measured while the server was busy. The slowest took 240 to 680 ms when run
  alone, nearly all of it for laying out text that was not seen before
