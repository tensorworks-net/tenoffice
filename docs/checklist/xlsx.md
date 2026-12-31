# Workbooks: Excel's XML and the text formats

`sheets/xlsx/`, after ECMA-376 part 1 §18 and MS-XLSX. In the list, "kept" means that the model does not have it, but that it is written again as it was
(`extra` where it stood, or `workbook.kept` for whole parts). Checked with `test/sheets.corpus.ts` (reading, writing, reading again), `test/xlsx.validate.py`
(schemas and references), `test/xlsx.openpyxl.py` and `test/sheets-libreoffice.corpus.ts` (what those two find in the original and in the file written here),
and `test/sheets-values.corpus.ts` (LibreOffice's values and texts).

## Files

- [x] xlsx, xlsm, xltx, xltm. Transitional and Strict, any prefixes and any case of names; files of the betas of Office 2007
- [x] Damaged files: a part, or a list of links, that cannot be read is lost with a warning, and the rest opens; without a workbook it is refused
- [x] Passwords: reading, with standard and agile encryption, and writing with agile (`core/package/crypto`)
- [x] Macros (`vbaProject.bin`) kept in xlsm and xltm, left out of xlsx and xltx
- [x] Properties, theme, custom XML, ribbon changes, printer settings, connections, query tables, the data model: kept
- [x] Custom XML at the usual path of a workbook, worksheet or theme gets a free name in the same folder when saved.
  The parts and their relationships survived two xlsx saves and a round trip through xlsb in generated files.
  For 249 corpus files (`test/sheets.corpus.ts --below 0.5 --every 40`), the bytes written matched those before this change and `test/xlsx.validate.py` found no new schema or reference errors.
- [-] Calculation chain, revisions of shared workbooks, signatures: left out, for any change makes them wrong
- [x] Alternate content: the best choice this library knows is read

## Made from nothing (`sheets/create.ts`, `sheets/content.ts`)

Seven workbooks in `examples/sheets`, made with the public functions alone, are checked by `test/examples-sheets.test.ts` and against the schemas; so are
random ones (`create.fuzz.test.ts`): what is made comes back from a file as it was.

- [x] `createWorkbook({ sheets, names, styles… })`: rows, columns, single cells and blocks by their place; values, dates, times, formulas (also by row), formats,
  links, notes, names and merged cells said at the cell itself
- [x] Tables with formulas and totals of columns, styles, filters
- [x] Conditions, validations (lists written out or by place), charts and pivot tables of ranges, tables or their columns; page, print area and titles
- [x] What Excel would have to repair is refused with a reason: names of sheets and tables that cannot be or are there twice, merged cells and tables over
  each other, cells beyond the last row or column, dates there are not

## Workbook (§18.2)

- [x] Sheets with their order, names, ids and visibility; chart sheets; dialog sheets and macro sheets (what the model has no room for is kept)
- [x] Defined names, also of one sheet, hidden, of macros; print areas and titles as the names they are
- [x] Calculation settings, 1904 dates, active sheet, protection of structure and windows
- [x] External links with their last values and names, DDE and OLE links
- [x] Links relative to Excel's startup, alternate startup and library folders use the
  [workbook base path relationships](https://learn.microsoft.com/en-us/openspecs/office_file_formats/ms-xlsb/ea3aa674-0411-498d-9eb0-3c1f99a9c0c0).
  Unrecognized relationship URIs survive a save.
- [x] Calc beta probabilities and densities use editable Excel expressions when their interval rules can differ.
  Excel 16.0 build 20326 reproduced 69 native Calc results and four subsequent edits in each of XLSX and XLSB.
  Saving back to OpenFormula restores the original call if only its inputs changed.
- [~] Several windows: the first is modeled, the views of the others kept
- [x] On an unchanged Excel workbook we keep the original `fileVersion` and `calcId` together. Edits drop the pair,
  so Excel checks the results again. The calculation feature list survives conversion between XLSX and XLSB.
- [-] The folder the file was in, file sharing data that only Excel uses

## Cells (§18.3)

- [x] Numbers, shared, inline and formula strings, logical values, errors, ISO dates
- [x] Excel displays up to 32,767 UTF-16 units per cell. For a longer constant, the XLSX writer stores the original
  text and runs in an extension, with a warning. The [Excel check](../../tools/office/formula-length.ps1) covers
  the 65,534-character example from the Calc archive and an edit in Excel. Excel can retain the original even after
  editing. If the displayed text changes, TenOffice uses the new value and drops the obsolete extension when saving.
  Long formula results are shortened with a warning.
- [x] Repeated long text has one backup in the shared strings part. The 11,997 populated cells of POI's
  `poc-shared-strings.xlsx` keep the same megabyte of text through a 122 KB save. Excel 16.0 build 20326
  preserved the references in generated workbooks after edits. Earlier inline backups can still be read.
- [x] Rich text with all of its properties, phonetic text (kept with the cell, and its font instead of the number that the file has for it)
- [x] Formulas: normal, shared (each cell gets its own), array, dynamic array (`metadata.xml`), what-if tables
- [x] Prefixes of newer functions (`_xlfn.`, `_xlws.`, `_xlpm.`), `#` and `@` for spilled and single values, `[@Column]`, functions passed by name (`_xleta.`). Functions
  that this library does not know keep their prefix
- [x] The scope of `@` includes ranges and intersections with deleted references. `NETWORKDAYS(@#REF!,A38)`
  survives editing, saving and reopening. Excel 2021 writes the argument as `_xlfn.SINGLE(#REF!)`.
- [~] Trimmed ranges (`A1:.A9`) are read, and written, as the `TRIMRANGE` that they stand for
- [x] Errors of newer functions (`#SPILL!`, `#CALC!`, `#FIELD!`, …), which stand beside the cell as rich values. Written as `#VALUE!` with that mark, which is made if the file had none, or as themselves in cells without a formula
- [-] Errors that no version of Excel knows become `#VALUE!`
- [x] Spaces at the ends of texts, formulas, headers and values of other workbooks are marked, for some readers drop them; a cell that comes twice keeps the value it had
- [x] Rich values: the number that refers to them is kept as long as the cell is. Pictures in cells (`xl/richData`) are read, and written for cells that got one here
- [ ] Linked data types (stocks, places): kept, not shown
- [x] Rows and columns: height, width, hidden, outline levels, collapsed, format
- [-] `thickTop`, `thickBot`, `spans`, `dyDescent`: hints for drawing that Excel makes anew
- [ ] `transitionEvaluation` of a sheet, by which formulas follow the rules of Lotus 1-2-3: kept, but calculated by Excel's
- [x] `ca` refreshes a marked formula result when the workbook opens, leaving other saved results in place.
- [x] `aca` refreshes every result of a fixed array. Both flags survive [XLS, XLSB and XLSX round trips](../../src/sheets/xlsx/xlsx.test.ts).
- [x] In cells and defined names from an Excel-authored file, a bare `Concat` remains a [custom function](../../src/sheets/xlsx/xlsx.test.ts).
  Excel 16.0 build 20326 treated both `Concat` and `_xludf.Concat` as custom calls and calculated `_xlfn.Concat` as the built-in.
  Other writers that omit Excel's prefixes still get the built-in. The seven affected files in 12,228 scanned workbooks kept these distinctions on reopening.

## Looks (§18.8)

- [x] Number formats, fonts, fills (patterns, gradients), borders with diagonals, alignment, protection
- [x] Named styles with what they apply, built-in and own; cells hold only what differs from their style
- [x] Differential formats, table styles and pivot styles, the default ones, own palettes of indexed colors, tints
- [x] Fonts and formats in two versions (`mc:AlternateContent`), as Hancom Office writes them: one entry each, the version for all others
- [x] Check boxes (2024), of cells and of columns of tables, by the bags of properties they are said with; `quotePrefix`, buttons of pivot tables
- [ ] `relativeIndent`: a dialog's setting that no file of the corpus uses

## Sheets

- [x] Whole columns and rows: `B:B` in the model and in formulas, `B1:B1048576` in all `ref` and `sqref` attributes, as Excel writes them
- [x] Views: frozen and split panes, zoom, selections, grid lines, headings, zeros, formulas, right to left, page modes; more views than one are kept
- [x] Merged cells, hyperlinks with tips and texts, background pictures, tab colors
- [x] Conditional formats: all rules of 2007 and 2010, data bars with axes, borders and negative colors, own sets of icons, priorities and stopping
- [x] Validations, also those in the extension for lists on other sheets
- [~] An `x12ac:list` with a quoted comma keeps all three choices in
  [tdf#104310](https://bugs.documentfoundation.org/show_bug.cgi?id=104310). On an equivalent generated workbook,
  Excel 2021 with the US list separator split the comma on save and produced four choices.
- [x] Filters: values, dates, custom, top, dynamic, color, icon; sorting, also by color, icon and own lists
- [x] Filters and sorting of 2010 (`x14:iconFilter`, `x14:customFilters`, `x14:filter`, `x14:sortCondition`) in their alternate content, written with what older versions can show
- [x] Tables: columns with formulas and totals, styles, filters; query tables kept
- [x] Notes with author, rich text, box and visibility; threaded comments with replies, people, dates and whether they are resolved. The note that older versions show is written along
- [x] Drawings with all anchors, through `core/drawing`; charts, through `core/chart`; form controls with their VML, whose places are brought in line with the DrawingML (files saved on a screen of another resolution have others there)
- [x] Controls and pictures of objects that are only in the VML, as Excel 2007 wrote them, also in groups (`old-controls.ts`): they are drawings with their settings, and go back into the VML; OLE objects kept
- [x] Moving controls and saving notes keep the namespace declarations on the VML root. Excel 2021 opened
  generated XLSX and XLSB files with a checkbox moved to C5 and a note in A1. All 249 sampled spreadsheets
  reopened with no new schema or reference errors. All 55 converted anchors matched the DrawingML positions.
- [~] Form controls that Excel 2010 and later have grouped with others in the DrawingML: kept with their settings, but the model does not say these, so they are not shown
- [x] Slicers and timelines of tables and pivot tables (`slicers.ts`, `slicers-write.ts`): read into `SheetDrawing.slicer` and written from it, new ones too, also from and to xlsb. `test/slicers.corpus.ts` finds no difference in the 31 of the corpus' 26 workbooks
- [x] Excel 2021 opened, saved and reopened new table slicers, pivot slicers and timelines in both xlsx and xlsb. It kept the selections, hidden rows and pivot totals in the filtered and unfiltered examples
- [~] Slicers in a group of drawings are taken out of it and written as drawings of their own (`withoutSlicers`)
- [~] Slicers of cubes: kept and shown. The corpus has none, so only made-up ones are tested
- [x] Sparklines
- [x] Protection of the sheet and of ranges, with the passwords' hashes (kept); ignored errors; scenarios, custom views, smart tags and web publishing (kept)
- [x] Pages: paper, scale, fitting, margins, order, breaks, what is printed; headers and footers, with their pictures and how these are cropped or paled
- [-] Automatic page breaks: whoever prints works them out

## Pivot tables (§18.10)

- [x] A [pivot with one missing cache link](../../src/sheets/xlsx/pivots.test.ts) recovers the connection from the other link.
  Excel 16.0 build 20326 reopened both generated repairs and refreshed the total from 60 to 130 after a source edit.
  An absent or truncated cache with no other copy cannot be recovered this way.

- [x] Where they are, their fields and style, and their caches: modeled as far as showing them needs; the rest of the definition is kept and written with what changed. While it is kept, number formats stand in it as codes, for they get other numbers when the file is written
- [x] Tables that ask for a refresh on opening, and have no lines or nothing in their cells, are worked out when they are read (`pivots-left.ts`)
- [x] Pivot tables that have no XML, from xls or made here: written with their fields, for Excel and LibreOffice to work out when they open the file. One whose data is not in the workbook is written as plain cells, with a warning
- [x] Computing them again (`sheets/pivots/`), from a range, a table, a name, or the records alone: rows, columns, pages, several values; groups of dates and numbers; all functions and shares; subtotals above and below, grand totals; sorting by labels, lists and values; filters by hand, by label, by value and the first so many; calculated fields; compact, outline and tabular layout, repeated and merged labels, blank lines. `test/pivots.corpus.ts` compares with what Excel has saved
- [x] Making them, changing their fields, refreshing (`createPivot`, `changePivot`, `refreshPivot` in `sheets/edit`, `pivots` of `createWorkbook`); cells keep the look they had
- [x] What was changed is written from the model, with the attributes, formats and extensions of the XML it was read from. 
- [x] A table that would have more lines than the sheet has rows or columns, or more than five million cells, is refused (`size`) before it is made, also while reading: with their empty items three fields of 2,000 ask for billions
- [~] Calculated items: kept with what they last gave, and worked out where their formula names items of one field
- [ ] Data from cubes and connections, several ranges as one source: shown and kept, not computed
- [x] Slicers and timelines follow a refresh: new items, those without data, the years of a timeline (`sheets/pivots/slicers.ts`)
- [ ] How many of the corpus' pivot tables come out as Excel stored them after a refresh, and why the others do not: not counted since slicers filter too (`./dev node test/pivots.corpus.ts --shard 1/4`)
- [-] That a table without any line was worked out: the lists of lines may not be empty, so it is worked out again when it is read

## SpreadsheetML 2003 (`sheets/spreadsheetml/`)

- [x] Reading and writing: cells, rich text, formulas in R1C1, arrays, styles with parents, names, merged cells (whose lines are said once, and lie on the cells at the edges here), links, comments, page setup, views, protection, filters, validations,
  conditional formats, properties
- [-] What the format has no room for is lost when writing: drawings, charts, tables, themes, gradients, conditions beyond three for each range

## Text and other formats

- [x] A warning where formulas without a result are written as csv, tsv, html, dif or dbf, which have only results
- [x] CSV and TSV: encoding, delimiter, quotes as Excel understands them, `sep=`, types as if typed or as text, numbers of other countries; writing as shown or in full
- [x] A first line like `sep=^` is quoted so it survives as data, even if a number format or a delimiter between two fields produced it
- [x] CSV, TSV and HTML: the sheet is called like the file; `read` and `write` take what these formats leave open (delimiter, encoding, locale, which sheet)
- [x] Random workbooks through 2003's XML, SLK, DIF, HTML and CSV: every value of the workbook is in the first file where it was (`lostValue` in `testing.ts`), and what is read once is the same after writing it again (`create.fuzz.test.ts`; `--as` of `test/sheets.corpus.ts` does both with the corpus)
- [x] SYLK: values, formulas, number formats, alignment, bold, italic, borders, fonts with colors of the usual palette, the default font, widths and heights, formats of rows and columns, names. A file with the name of one but without its `ID` is read as text, as by Excel
- [x] SYLK arrays keep their range and mark each saved result with `I` and the original cell's coordinates. Excel 2021 opened the four results in `C2:D3` as one array. Literal escapes in text survive a round trip
- [x] For both SYLK and tab-delimited files with an `.slk` extension Excel 2021 uses the file basename for the sheet tab, including internal dots. A tab-delimited header beginning with `ID` remains data
- [x] DIF preserves types and quoted lines that look like records. Large sheets omit trailing blank cells. Excel 2021 read a sparse sheet through `IV4097` and Calc also preserved blank rows
- [x] FoxPro timestamps before March 1900 agree with date fields. Fields extending into another record are rejected
- [x] dBASE III to 7, FoxPro (reading): all types of fields but memos, which are in another file; code pages; deleted records are left out
- [x] HTML: tables with spans, tables in tables, text around them, styles, links, pictures, what Excel, Calc and Google Sheets add for each other, texts that look like numbers or have more spaces than one; MHT archives of several sheets
- [x] HTML: workbooks of the corpus written as HTML, read, written and read again (`test/sheets.corpus.ts --as html`, for there are none in HTML): the same values and looks. The font and the side that are usual are not said of a cell
- [x] HTML: a page holds a million cells; in a sheet with more, rows end with their last cell, and a warning says it if rows are left out
- [x] HTML preserves the address of sparse cells with Excel's `mso-xlrowspan` and `mso-ignore:colspan`.
  The Calc `export-millon-rows.xlsx` example kept every visible value, including the last merged cell, in 3,453 bytes
  of HTML. Excel 16.0 build 20326 opened generated HTML through XFD1048576 and recalculated a formula at C500001.
- [x] HTML preserves custom column widths beyond the last occupied cell. Excel 16.0 build 20326 read
  the specified widths at B, J and XFD in a generated page with a single cell at A1.
- [x] HTML: notes, as Excel hides them in its own HTML; title, author, subject, keywords and description
- [x] Reading Excel HTML and web archives with VML drawings. Excel 16.0 build 20326 reopened generated
  archives converted to XLSX with editable rectangles, ellipses, lines, text boxes, pictures, groups
  and a chart. Changing B2 in Excel changed its plotted series. Individual DrawingML anchors kept exact
  positions. For a moved group the outer box had only the pixel-rounded dimensions given by the HTML.
  A damaged embedded drawing can still use its preview. Pasting cells uses previews.

## Where to go on

- [x] The complete XLSX, XLSM, XLTX and XLTM corpus through `test/sheets.corpus.ts` on 2026-12-31.
  Of 9,925 files up to 500 KB on server2, 9,743 came back the same, 157 differed and 25 were refused.
  Of the 427 larger ones on server1, 411 came back the same, 15 differed and one was refused. No crashes.
  For the faster cell writer, a separate comparison on 10,168 readable workbooks produced byte-identical
  row XML in all 27,800 sheets.
- [ ] The text formats have been compared value by value (`--as`) with samples only. Of 9,925 files, SLK 1,629, DIF 1,629, CSV 1,086, 2003 1,086, HTML 1,047. In another sample (`--formats xlsx,xlsm,xls --below 0.2 --every 40`) all 404 came back the same in SLK and DIF. CSV and TSV preserved values as text, with 25 differences each after a second save with guessed types. DBF is read only and has generated tests
- [x] The 100,000-row, ten-column sales workbook of `test/sheets.speed.ts` on server2. Reading used
  1.02–2.05 s of user CPU under varying load. In alternating trials against the previous writer, median
  user CPU fell from 1.29 s to 0.71 s for the sheet rows and from 3.12 s to 2.28 s for the full XLSX.
  Both versions produced 35,989,592 bytes of row XML and a 4,736,558-byte workbook.
- [ ] Icon filters of 2010 and custom filters of x14 are applied, but no file of the corpus has any whose result could be compared
- [ ] `gnumeric/samples/excel12/countif.xlsx` keeps its columns 2 to 256 now, but has not been drawn by LibreOffice again (`./dev node tools/compare/converted.ts xlsx:xlsx --only 09e509e70e4b --page 1 --keep`)
