# Editing spreadsheets (`sheets/edit`, and `core/edit` for what all documents share)

What the ribbon, menus, dialogs, keys and mouse of Excel and Calc do to a workbook, as functions
`(workbook, selection, …) => { ops, selection }` ("Editing" in architecture.md), and how several people edit one workbook
(collaboration.md). No operations means that there is nothing to do, or that it cannot be done there: over the end of the
sheet, into a part of an array formula, into a table.

`commands.fuzz.test.ts` does all commands at random on small workbooks and looks afterwards whether the workbook is right
(references that can be read, no overlaps, tables that say what their headers say…), whether a shared workbook comes to the
same, and whether undo gives back what was there. A second part has two people do them at once, and repairs what they came to.
`shared.fuzz.test.ts` does the same for several people and single operations. `test/sheets-editing.corpus.ts` does all commands
(`trying.ts`) to the workbooks of the corpus: 792 files, 9,006 commands, none that crashed or left something wrong.
`test/cells-kept.corpus.ts` does one of each to a file, saves it, opens it again and looks what is still there ("In files" below).
On December 26 the editing sample with `--formats xls,xlsx --steps 10 --every 120 --seed 53 --write` tried 141 files.
After two refusals and five files left out, 610 commands passed and all edited values and formulas survived saving to XLSX.

On December 27, seeds 880080 through 881059 passed the editing and input tests, including undo and collaboration.
A sample at seed 130 covered 115 XLS and XLSX files for sizing, moves, outlines, subtotals and filters. One file
was refused and one was left out. The remaining 113 passed 638 commands and the XLSX save and reopen check.

Sessions with seeds of their own that went through with the code of 2026-12-26, 03:00 local: 60 each from 620000, 730000 (both files),
880000 (all but the pivot table below), 40764, 77310 and 912000 (`shared.fuzz.test.ts`). Later on December 26 both tests in
`shared.fuzz.test.ts` passed 2,000 sessions from 3400374. Both tests in `commands.fuzz.test.ts` passed 400 from 3400374
and 300 from 3400780.
A session that takes more than 20 seconds is named and ended (`test/sessions.ts`).

## Together (`shared.ts`, `canonical.ts`, `ends.ts`, `axis.ts`, `cells.ts`, `texts.ts`)

- [x] Rows, columns and sheets that come, go and move, cells, sizes, and everything else of a workbook, by several people in any
  order
- [x] Cells are found by their row and column, whoever inserted what. Two people's value and color for one cell are both there
- [x] References in all places that `shift.ts` knows: formulas, names, conditions, validations, merges, tables, charts, print
  areas…
- [x] What is lost with a deleted row, column or sheet, or pushed over the end of the sheet, is there again when that is undone,
  whatever others did meanwhile
- [x] Relative references of names, conditions and validations, whole rows and columns, ranges over several sheets
- [x] A range whose last row was deleted ends at the row before. If a new row comes in there it is not in the range, as in Excel,
  and if the old one comes back it is
- [x] A formula or print area that reaches the last row or column keeps that end when lines go. Excel 2021 keeps
  `B1:XFD1` through deletion of column D but moves the single cell reference `XFD1` to `XFC1`. A column moved between
  others can make `A1:XFC1` a whole row (3400374). Shared workbooks follow the same rules, including undo
- [x] Pictures and notes: sized with their cells, only moved with them, or neither
- [x] What is sorted goes along as whole rows: what others write in one of them meanwhile is in the same row afterwards
- [x] Two sheets that get the same name at once: the newer one is `Name (2)` for all
- [x] What makes no sense in others' changes is refused: anything that is not what the model says (`fits.ts`, held against the
  corpus by `test/fits.corpus.ts`). References that mean nothing are `#REF!`
- [x] Changes as bytes with pictures (`core/edit/binary`), a byte or two for a letter typed
- [~] Moving rows between others is an insertion, a move of the cells and a deletion. What someone else writes in those rows at
  the same time is lost with the rows it was written in
- [~] Moving and pasting cells carries over what is there. What someone else writes at the same time in the place they came from
  stays there
- [~] Page breaks, frozen rows and columns and the columns of a filter are plain numbers. Who inserts a row sets them right, but
  two people who insert at once may leave them one off
- [x] What was right where each made it and is not together (two tables or names `Sales`, merged cells, tables or arrays over
  each other, two notes on a cell, an answer to a comment that is gone, no sheet left) is found by `validate` and put right by
  `repair` (`check.ts`): the second gets another name or goes back to plain cells, notes are joined. An application calls
  `repair` when it likes, best before it writes a file; what is opened is repaired by `editWorkbook`
- [~] Two pivot tables over each other: said when they are refreshed, not repaired
- [~] A relative formula given to a condition whose cells are all deleted is `#REF!` until they are back
- [~] If one changes a formula while another puts rows in beside the end that its range has lost, one of both versions wins
- [~] A formula written for a sheet that did not exist, and then somebody makes one of that name: it does not follow its new names
- [ ] Taking back what an editor has forgotten: the log grows until the document is written out and started over from

## Typing (`enter.ts`, `formulas.ts`)

- [x] Numbers, percentages, currencies, fractions, dates, times, truth values, errors, text after `'`, each with the number
  format Excel gives it
- [x] In the language of a country, formulas too: separators, names of months, and in German and French the names of functions
- [x] Formulas: brackets left open, small letters, spaces; the format of what they refer to; refused with the place of the
  mistake
- [x] Into all selected cells, relative references moving along; array formulas; formulas that spill
- [x] An array over a whole column begins at its first cell even when only cells further down were used. An array cannot
  be entered over a merged cell
- [x] What a formula spilled is never taken for typed, nor the other way around: it goes with the formula, and if its cells are
  typed into, moved, merged or pasted over apart from each other, the formula is as if just entered
- [~] Except when undoing brings back such a formula after someone else has typed where its results were: they count as results
- [x] What a cell has to say when it is edited again
- [x] Line breaks turn on wrapping; web and mail addresses become links (if wanted)
- [x] Below or beside a table: it grows, its formulas go on, a formula in an empty column fills it; headers name columns, in
  formulas too
- [x] Checkboxes
- [~] A cell under a merge stands for the merged one, wherever it is typed
- [ ] Formats and formulas that go on by themselves below a list ("extend data range formats")
- [-] Suggestions while typing, AutoCorrect: for the interface. `regionOf` and the values of a column are there for it
- [ ] Phonetic text, handwriting, pictures in cells

## Formats (`formats.ts`, `borders.ts`, `clear.ts`)

- [x] Fonts, fills, alignment, number formats, protection, of cells, whole rows, whole columns and the whole sheet, which keep
  them themselves
- [x] Bold and its like: on for all if the active cell has it not
- [x] Named styles, Excel's own too; more and fewer decimals; what the selected cells have in common, for the buttons
- [x] Borders: outline, inside, single sides, diagonals, none. The cell beside gives up its line
- [x] Clearing contents, formats, comments, links, validations or all, where a column's own format does not show through
- [~] Making and changing named styles, themes: plain properties of the workbook, with no commands
- [x] The format painter: `copy`, then `paste` with `what: 'formats'`

## What a filter hides (`visible.ts`)

- [x] Typing into all selected cells, clearing, formatting, links, filling, series, one cell pasted into many, and deleting rows
  leave it alone, as in Excel. Rows that somebody hid are changed like others; `visibleCells` leaves these out too (Alt+;)
- [x] A selection can become entirely filtered. It keeps its address, but copying, clearing, deleting rows, pasting
  a single cell and applying formats or links leave the hidden cells alone. In a selection with several ranges,
  only the ranges with visible rows contribute cells to the copy.
- [x] A hidden dropdown alone leaves manually hidden rows in a copy. Clearing criteria keeps the dropdown hidden.
  Sizing, AutoFit and Unhide skip filtered rows. Alt+; skips absent rows on sheets that hide them by default.
- [~] Borders, merging and pasting several cells can still change filtered rows. Cutting a rectangle between sheets
  moves the whole rectangle, including filtered rows, with links kept beside their own cells.

## Copying, moving, filling (`clip.ts`, `paste.ts`, `exchange.ts`, `clipboard/`, `move.ts`, `fill.ts`, `series.ts`)

- [x] Copying cells next to each other, several ranges in line, without what a filter hides; from another workbook with its
  styles
- [x] Calculated array results can be pasted as values before they are saved. When a filter splits an array, the visible
  results go along as values. Copying an uncalculated array visits only the stored cells
- [x] Pasting: all, formulas, values, formats, with number formats or widths, without borders, comments, validations,
  conditions; adding, subtracting, multiplying, dividing; without blanks; turned; as links; as often as it fits
- [x] What hangs on cells comes along: merges, links, conditions, validations, comments, whole tables under a new name
- [x] Cutting and dragging: whatever refers to the cells follows, also to other sheets. Rows and columns between others
- [x] Moving a block inside a filtered list preserves its filter and sort range in 512 generated moves. For formulas
  that refer to part of a moved or overwritten range, 51,485 comparisons matched Excel 2021 exactly. Another 104
  whole-row and whole-column references matched after equivalent spellings were normalized.
- [x] Text with tabs in and out
- [x] HTML tables (Excel, Calc, Google Sheets, web pages) in and out, with looks, merges and links (`sheets/edit/clipboard`, an
  entry point of its own, for it reads and writes pages)
- [x] The fill handle down, right, up and left, and back into the selection to clear; double click; Ctrl+D and Ctrl+R
- [x] In filtered lists, filling skips hidden rows. Validation rules follow the same pattern as values even with gaps
  in both the source and the destination. Checked in all four directions with 1,536 combinations.
- [x] Filling from blank cells across a nearly empty sheet visits stored cells only. At seed 880130 the fill
  from row 1 through row 1,048,575 in C:D clears just C3. Compared the two paths in 1,792 generated fills.
- [x] On server2, filling `I2:J1048575` in `0111-xlsx.xlsx` at seed 120 took 3.6–6.5 ms of CPU time for 132
  changed cells, down from 3,012 ms for 2,097,024 writes. Only formatting in `D1048576` extended the sheet
  beyond row 129. Checked 780 generated fills and their undo, including single rows, validation and formulas
  at the bottom of a filtered sheet.
- [~] When both the selection and the used range reach past row 1,000,000, a vertical fill spanning more than
  a million rows counts values and formulas anywhere on the sheet and formatted cells in the selected columns.
  Row or column formatting in the selection keeps the full used extent. A validation rule alone does not
  extend the fill.
- [x] Series: linear trends, growth, dates by day, weekday, month (the end of a month stays), year, times, weekdays and months
  in any language, lists of one's own, texts with numbers (`Item 1`, `1st`), several kinds beside each other
- [x] Growth series stop in the direction of growth even for negative starting values. All 560 cases agreed with
  Excel 2021 on the number of cells filled and their values. Overflow gives `#NUM!` in the affected cells.
  Weekday series now skip whole weeks at once.
- [x] Only formats, or without them. Pasting formats from a merged cell preserves values and formulas in the target (3400572)
- [x] Repeated column widths and groups of sparkline references are changed together. Filling an empty range takes no
  work per cell even when another column reaches the last row
- [~] Pasting whole columns turned: only their used part. More than a million cells at once: only the used part
- [~] Moving cells to another sheet: names and conditions of the sheet they leave go as Excel has it, charts follow
- [~] Earlier failures after inserting rows into an array (614024) and moving rows or columns with links (614039)
  did not recur in a run of `commands.fuzz.test.ts` from 614024 through 614039 on December 26
- [ ] Flash Fill; pasting as a picture; inserting copied cells is `insertCells` and `paste` one after the other

## Rows, columns, cells (`structure.ts`, `sizes.ts`, `outline.ts`, `merges.ts`)

- [x] Rows and columns: insert several at several places, looking like those before; delete. All references follow
- [x] Cells: insert and delete, the others moving down, right, up or left. In tables these are whole rows of the table
- [x] Nothing is pushed over the end of the sheet. Several insertions must leave room for all results of an array,
  including those yet to be calculated. When only cells move, only their rows or columns need room
- [x] Heights and widths, hidden and shown; AutoFit of rows and columns, or for selected cells only
- [x] AutoFit preserves a measured height if repeated. Ungroup leaves folded rows hidden. Clear Outline shows them.
- [x] Undo restores explicitly visible rows, including empty rows in sheets that hide unused rows by default.
- [x] Groups in groups: made, taken away, folded by their button, by level or around the active cell, all removed
- [x] Subtotals use 11 functions and can go beside each other with page breaks. A final SUBTOTAL is outside
  the data used for a worksheet filter, including Top 10. Removing subtotals in filter mode keeps the levels
  and visibility of the remaining rows, as in Excel 2021. Otherwise it clears the outline.
- [x] In filter mode each group that has a visible member gets a subtotal over the whole group.
  Replacing totals keeps the filter area and outline levels. Checked 2,056 additions and replacements
  on 514 generated lists. Removing the last subtotal leaves groups outside the selection alone.
  Two corpus samples (seeds 7429 and 7633) passed 2,205 edits including 626 moves and 94 sequences
  of adding, replacing and removing subtotals. Ten files were skipped and three inputs required repairs.
- [x] Merging all, across, centered; apart again
- [ ] Groups made from formulas ("Auto Outline"); settings of the outline (sums above) are plain properties

## Lists (`sort.ts`, `filter.ts`, `lists.ts`, `find.ts`, `tables.ts`, `region.ts`)

- [x] What a single cell stands for: the table, the filtered list, the cells around it, and whether it has a header
- [x] Sorting by several keys: values, colors, icons, lists of one's own, case; rows or columns. Hidden rows stay
- [x] Formulas are as if copied, links and comments go along
- [~] Conditions and validations stay where they are when rows are sorted, as in Excel
- [~] Cells that one formula fills (also by spilling), merged cells and pivot tables cannot be sorted
- [x] Rows that a filter hides are seen again when it goes, with its table or its columns too, also where a sheet hides all
  empty rows
- [x] Filters of a sheet and of tables: chosen values, dates by year to second, two comparisons with `*` and `?`, top and
  bottom, above and below average, periods (today, last quarter…), colors, icons; by the active cell; applied again, with rows
  added below
- [x] What a filter's menu shows: values with counts, dates, blanks, colors, icons, what kind the column is
- [x] Text to columns: delimiters, quotes, fixed widths, orders of dates, columns left out
- [~] Text to columns refuses an output that cuts a merge, as Excel 2021 does. Where the output covers the entire
  merge, Excel keeps it and hides some fields. Here the cells come apart so every field stays visible
- [x] Duplicates removed, by some columns or all
- [x] Find: in formulas, values or comments, by format, whole cells, wildcards, regular expressions, sheet, selection or
  workbook. Replace, with formats, keeping the look of rich text
- [x] Tables: made, resized, renamed, styled, header and totals on and off, any function or formula for totals, calculated
  columns, back to cells
- [~] `resizeTable` does nothing while there is a totals row: take it off and put it on again, it comes back as it was
- [x] Slicers and timelines (`slicers.ts`): `insertSlicers`, `insertTimelines`, `setSlicer`, `changeSlicer`, `connectSlicer`, `removeSlicers`.
  They filter the table or the pivot tables and refresh these; they follow their column, table and sheet, also when a sheet is copied
- [ ] Advanced filter with a range of criteria, consolidating several ranges, pivot tables on several ranges: not begun
- [ ] Scenarios, forecast sheets
- [x] Data tables and goal seek: `insertDataTable` and `seekGoal` in `sheets/formula/analysis`
- [x] `createPivot` reads the column names from the table when its header is hidden. Rechecked `FUZZ=60 SEED=880000` in commands.fuzz.test.ts
- [x] Pivot tables are moved along with their cells, and like array formulas not torn apart. Making and refreshing them:
  `sheets/pivots`

## What belongs to cells (`names.ts`, `conditions.ts`, `comments.ts`, `links.ts`, `drawings.ts`)

- [x] Names for the workbook or a sheet, relative ones, from the edges of a list; formulas follow a new name; what is wrong with
  a name
- [x] Conditional formats and validations: formulas are typed for the active cell; add, change, other cells, order, off some
  cells or all. Ranges are split and joined, and formulas stay right for each cell
- [x] Choices of a list, whether a value is valid, all cells with invalid values
- [x] Notes, and comments with answers, done or not, with their people
- [x] Links to the web and to places
- [x] Charts from a selection or the list around a cell, with series by rows or columns as Excel guesses
- [x] Pictures and shapes: all commands of `core/drawing/edit`, hanging on cells in any of the three ways
- [x] Sparklines; [~] their settings are plain properties
- [~] Form controls: worked (`setControl`), kept, moved and copied, not made. The cell and the list they are linked with follow like
  other references. Those of ActiveX are pictures

## Sheets, window and page (`sheets.ts`, `page.ts`)

- [x] New, renamed, moved, hidden (never the last), deleted, colored. Formulas follow, and are `#REF!` where a sheet is gone
- [x] The sheet that is open first when the file is opened stays the same one, wherever it goes
- [x] A copy stands on its own: its formulas mean the copy, tables and names of its own
- [~] A copy into another workbook: only by copying its cells
- [x] Frozen panes, print areas, titles, page breaks, page setup, headers and footers, settings of the view
- [~] Panes that are split but not frozen: a plain property
- [~] A sheet that is only a chart has no cells. Commands do not ask; the interface shows no cells to select there
- [x] Protection with what is still allowed, and whether cells may be changed. Commands do not ask; the interface does before
  calling them
- [~] Passwords of protection are kept, not checked and not made. Protecting the workbook is a plain property

## Keys, pointer, clipboard (`sheets/input`)

Plain events in, commands out, nothing drawn. `input.fuzz.test.ts` has hands do anything at random, alone and with somebody else at
the same workbook, and takes all of it back. `test/sheets-input.browser.ts` does the most usual in Chromium, Firefox and WebKit.

- [x] Moving and selecting with all keys of Excel (End, F8, Shift+F8, Ctrl+., current region…), over hidden rows and merged cells, from
  right to left too
- [x] Its keys for commands: fill, insert, delete, hide, number formats, borders, fonts, filter, groups, sum, date and time, what is
  above, boxes. Those that open a dialog go to the application
- [x] To the cells that a formula uses and to those that use a cell (Ctrl+[ and Ctrl+], with Shift all the way), F9 for the value of a
  part of a formula, Ctrl+` for formulas instead of results
- [x] Arrows from what a formula uses and to what uses a cell, a level further each time, and in red to where an error comes from (`ui/sheets/tracing.ts`).
  They go along with their cells; what is on another sheet is named beside the cell, and pressing the name goes there
- [~] The arrows are not saved in the file, and there are 2,000 of them at most
- [x] Typing over a cell or into it, completed from the column; Enter, Tab and back to where the row began; a formula that cannot
  be read stays open and says why
- [x] References picked by pointer and arrows, whole rows and columns, several, on other sheets, in tables by the names of the columns;
  F4; each place in its color, dragged by its edge and sized by its corners
- [x] Selecting, dragging cells, the fill handle and its double click, sizes of rows and columns and their double click, groups, lines
  between panes, past the edge of the window with the sheet going along. Escape or a lost pointer calls it off
- [x] Drawings, parts of charts, text in shapes with equations: as on a slide (`core/drawing/edit/pointer`, `core/chart/edit/pointer`,
  `core/text/edit/input`)
- [x] Form controls: ticked, chosen, arrows held, thumbs dragged; with Ctrl they are taken as drawings
- [x] Slicers and timelines: a button, more with Ctrl and Shift, several by dragging over them, the funnel, their bars; taken by the
  caption, and with one that is deleted what it hid is there again. The level of a timeline is for the application to ask
  (`hit`), and why nothing was done comes through `refused`. Tested without a browser so far
- [x] Fingers: a tap selects, a second one writes, knobs for more cells, shapes and headings once they are selected, two fingers size
- [x] Clipboard: cells as text, HTML and with everything inside of the library; drawings between sheets, texts, slides and other
  programs; pictures and files
- [~] Slicers arrive elsewhere as pictures only
- [ ] Ctrl+B on a selected part of a chart, lists and links in the text of shapes

## In files

What `test/cells-kept.corpus.ts` found gone after saving and opening again, December 2026, in samples:

- xlsx (576 files) and xlsb (245): nothing. xls (413): only what the format cannot hold, each with a warning. ods (300): see
  odf.md
- From one format to another, only what the other cannot hold, and it is said through `onWarning`. csv has the values of one sheet
- [ ] csv says nothing of names, frozen panes, the page, sizes, and hidden rows and columns, which can be read by everybody in the
  file (`losses.ts` leaves them out on purpose; hidden rows and names would be worth a word). Texts that look like numbers come
  back as numbers
- [ ] ods, 40 of 175 files: the font of a page header is gone (`&"Arial,Bold"` is `&B` afterwards), without a warning:
  libreoffice/chart2/qa/extras/chart2dump/data/normal_column_chart.ods. Perhaps only where it is the usual font anyway
- [ ] An earlier run found "Kept lists", authors of comments, tab colors and the view gone in `0174-ods.ods` saved as xlsx (which took
  20 minutes then, and 0.7 seconds since `hidden-rest.ts`)

## Speed

`test/edit.speed.ts` and `test/sheets-typing.browser.ts`, medians, 10 processors with 10 others at work. Measured once more with 30
at work, all but the first took two to three times as long by the clock, and undoing a filter 0.4 ms, which cannot be all of it.

| | first | now |
|---|---|---|
| a row above 100,000 formulas, alone | 400 to 750 ms | 5 ms, as formulas are written anew when somebody asks for them |
| the same in a shared workbook | 15.5 s | 300 ms; not the 200 ms that were wanted |
| undoing that | 354 ms | 160 ms |
| a filter over 100,000 rows, shared | 4 s | 370 ms |
| undoing that; somebody else who hears of it | 519 ms; 1 s | 194 ms; 409 ms |

- A value among a million cells: 0.2 ms. Opening these costs nothing
- From key to picture in Chromium, a million cells: typing 16 ms (95 of 100 below 31), arrows 11, a page down 26, a row at the
  top 381, filling 100,000 rows 939. Two people: typing 23, a row 1,380. Firefox: typing 24 (46), alone; a row 499
- [x] A row that is moved goes in two or three pieces, whatever it goes by; more than 100,000 rows carried by one change are refused
- [x] Commands in a filtered list of 10,000 rows with every other one hidden: 0.05 to 0.6 s
- [x] When the selection is already split into 4,000 visible pieces, resizing rows took 15 ms on server2
  (402 ms before). AutoFit on empty cells went from 440 to 15 ms. The filter gaps are computed once per sheet.
- [~] Subtotals of 4,000 groups: 1 s, of 30,000 groups 10 s
- [~] A row inserted above 20,000 links takes 0.3 s, in a shared workbook 1.3 s more (40,000: 6 s), as each link has a range of
  its own
- [ ] `sheets/edit` is 285 KB, `sheets/input` 100: what a menu does now and then (subtotals, text to columns, comparison, slicers)
  could be loaded when it is first used
