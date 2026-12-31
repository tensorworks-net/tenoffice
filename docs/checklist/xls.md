# Excel's binary files up to 2003 (`src/sheets/xls/`)

`.xls` and `.xlt`, after [MS-XLS] for BIFF8 (Excel 97 to 2003, and what later versions save as "Excel 97-2003 workbook"). Excel 2 to 95 (BIFF2 to 5) have no
specification that is still published: what is here is what files show. `[r]`: only read, `[w]`: only written. Written is always BIFF8. "Kept" means that the
model does not have it, but that it goes back to its place in an xls. Formulas, rules, looks and links are shared with xlsb (`src/sheets/biff/`), the records
themselves and charts with Word and PowerPoint (`src/core/ole/biff`, `src/core/ole/chart`).

Checked with `test/xls.corpus.ts`: every file of the corpus is read and held against LibreOffice's conversion of it to xlsx, value by value, formula by formula,
look by look; written, read again and compared; what was written is opened by LibreOffice and compared once more. `test/xls.fuzz.ts` damages real files record by
record. For want of Excel, `test/strict/xls.ts` holds what we write against [MS-XLS] itself, with code that shares nothing with the reader: its grammar of which record
may follow which, their lengths, and whether positions, looks, strings, names, sheets, shapes, shared formulas and the parts of charts are there that others point at.
A rule is there if Excel's own files keep it (`test/xls-strict.corpus.ts --by "Microsoft Excel"`; `--ours` for what we write); each test of the writer checks its file.

## The file (2.1)

- [x] Compound file with `Workbook` or `Book` (when a file has both, the newer); BIFF2 to 5 without a compound file around them `[r]`
- [x] Records with their continuations, also of texts that change between one and two bytes a character in the middle, or of which only the length is in the record before
- [x] Workbooks of Excel 4, which are sheets in a bundle `[r]`
- [x] Code pages of BIFF2 to 5, from the workbook and from fonts `[r]`
- [x] Damaged and cut files: what is there is read, with a warning. Data that says it is larger than it is, chains in circles, records of a wrong length
- [x] Encryption (2.2.10): XOR, RC4, RC4 with CryptoAPI `[r]`, also of the properties; Excel's own password for protected workbooks (`VelvetSweatshop`).
  Written with CryptoAPI and a key of 128 bits, the best that the format has, which is little today. Macros cannot be encrypted, of which the writer warns
- [x] Properties (summary streams, custom ones)
- [x] Macros: the storage as it is, which is the same in xls, xlsm and xlsb, so they go from each to each; with the code names of workbook and sheets, and what shapes and names call
- [x] Signatures of macros, which are a property of the document here (`VtDigSig`) and a part in xlsm and xlsb: they are about the macros
  alone, so they stay, in all directions. Those that later versions of Office add (agile, V3) have no place here, which is said `[w]`
- [-] `Revision Log` and `User Names` of shared workbooks (2.2.11): any change would make them wrong. Signatures for the same reason
- [x] `Ctls`, `MsoDataStore`, `_SX_DB_CUR`: kept
- [x] `write` tells what does not fit (`onWarning`): cells beyond row 65,536 and column IV, and each kind of thing below that BIFF cannot say

## Workbook

- [x] Sheets: worksheets, charts, dialogs, macro sheets; order, names, visibility, tabs' colors, code names. Names of more than 31 characters are cut
- [-] Modules of Excel 5 and 95, which are sheets there: left out with a warning, for their code is compiled
- [x] Defined names, also of one sheet, built-in, hidden, with comments; of macros of both kinds, with their shortcut and their group among the functions
- [x] Calculation settings, 1904 dates, precision as displayed, active sheet, protection of structure and windows
- [~] Several windows: the first
- [x] The theme that Excel 2007 puts beside the palette. Without one, colors and fonts are those of 2003
- [x] Palette of 56 colors: those a workbook needs take places that are not used; if there is no room the nearest, and Excel 2007 and later read the exact one from the additions
- [x] `RecalcId` survives an unchanged XLS save. An edit drops the old calculation engine identifier so Excel checks cached results again.
- [-] What only a program needs that has the file open: `BookExt`, `Compat12`, `CrErr`, `OleObjectSize`, `Template`, `Intl`, `WriteProtect`, `DocRoute`, functions' groups

## Cells (2.2.1)

- [x] Numbers (RK, MulRk, Number), shared strings with their index, rich text, booleans, errors, blanks, formulas with results of every kind
- [x] An empty formula result marked for recalculation keeps its `String` record and flag. All 180 such results in
  EUSES `Option1.xls` and `VBFns.xls` survive a save. Excel 16.0 build 20326 recalculated the generated examples after an edit.
- [x] Long cached formula results have a character width byte on each Continue record. A surrogate pair can span records
  in an Excel save. [Seven generated Excel tests](../../tools/office/cached-strings.ps1) check the cached and recalculated
  values in Excel and after reopening. Longer cell values are cut at a character boundary with a warning.
- [x] Cells, looks and column widths of BIFF2 to 4, where a cell has its look with it or by a number `[r]`
- [x] BIFF2: the looks of rows and of columns (record 0x20), heights that Excel has chosen itself. Its first XF is one of those in use, and not what cells without a record look like `[r]`
- [x] Rows and columns: height, width, hidden, outline levels, collapsed, format, default sizes, the standard width
- [x] `ColInfo` ending in 256 specifies the default for new columns as well (MS-XLS §2.5.44, `Col256U`).
  This differs from ending at IV. Reading and writing preserve the distinction, including for sheets whose columns set the row height.
- [x] Phonetic text of strings and cells: the readings, their places, alignment and font; the default of a sheet (`PhoneticInfo`) is put back
- [x] Merged cells, in as many records as it takes
- [x] Errors of newer versions (`#SPILL!`, `#CALC!`, …) are written as `#VALUE!`

## Formulas (2.2.2)

- [x] All tokens, both ways: operators, constants, arrays, references in one and in several sheets, relative ones in names, shared formulas and rules, deleted ones, unions,
  intersections, ranges, white space, choices and jumps, the volatile mark
- [x] Reference, value and array classes of operands, as Excel chooses them by where they stand
- [x] Functions by number, with fixed and any number of arguments; add-in functions; those of 2007 and later by name (`_xlfn.`); macro functions
- [x] Shared formulas `[r]` (each cell gets its own), array formulas, what-if tables with one and two inputs, also with inputs that were deleted
- [x] Labels in formulas ("natural language", PtgElf…) become the places that they stand for `[r]`
- [x] Other workbooks: their paths in Excel's own notation, sheets (also that one was not found the last time), names, last values; add-ins; DDE and OLE links
- [x] BIFF VirtualPath markers for Excel's startup, alternate startup and library folders survive conversions through XLSX and XLSB.
  A UNC address with no share keeps its host ([tdf#171084](https://github.com/LibreOffice/core/blob/3522c0c1d1b0d1ef3ab59d1e3b5622731611688c/sc/qa/unit/subsequent_export_test6.cxx#L64-L75)).
- [x] More than 32,767 cached rows keep the sign of the [XCT count](https://learn.microsoft.com/en-us/openspecs/office_file_formats/ms-xls/7b5ed322-cc93-451d-a553-846066fe2f8c).
  Excel 16.0 build 20326 read 33,000 rows and a full row of Unicode strings to column IV with link updates off,
  both for available and unavailable links. A missing B2 gave zero and `#REF!` respectively.
- [x] The same in BIFF2 to 4, where tokens between two marks are of another sheet, and hidden names stand for the cells of a link `[r]`
- [x] Names that are cells in the wider sheets of today, such as `TAX2024`: with a line in front as Excel does it, more of them if that name is taken; names in other workbooks and
  programs with `_xlbgnm.`, which is taken off again in writing. Of two with one name in one place the first, for formulas find no other
- [~] References to tables become cell ranges. Excel recognizes the row of totals by its relative references. Outside the table the ranges stay absolute (`xls/wanted.test.ts`)
- [x] A formula that cannot be written leaves its value, and a warning: with rows beyond the end, more than 30 arguments, functions as values
- [-] MDX metadata (2.2.4)

## Looks (2.2.6)

- [x] Number formats, fonts, borders with diagonals, patterns, alignment with rotation, indent and shrinking, protection
- [x] What Excel 2007 adds (XFExt, StyleExt): exact and theme colors with tints, gradients, fonts of the theme, deeper indents. Only if the checksum says that nothing changed the rest since
- [x] Named styles with what they apply, built-in and own; table styles with their elements
- [x] At most 4,050 looks. Styles that cells use are written first, and what is left out is told
- [~] `scheme` of gradients: shares of tints are resolved to the color they give

## Sheets

- [x] Views: frozen and split panes, selections, zoom, grid lines and their color, headings, zeros, formulas, right to left, page break preview, page layout
- [x] Page setup: paper, orientation, scale and fit, margins, order, centered, print quality, comments and errors, first page number, breaks
- [x] Headers and footers, with first and even pages and with pictures
- [-] Printer settings (`Pls`): they are of one printer
- [-] Smart tags
- [x] Protection with what is allowed in spite of it, ranges with a password, the old password hash
- [x] Hyperlinks to addresses, files, places, with tips (monikers of all kinds that occur)
- [x] Conditional formats: the old ones with up to three rules each, more of them for the same cells, and CF12: color scales, data bars, sets of icons, top, average, texts, dates, blanks, duplicates
- [~] Of data bars as 2010 has them (axis, negative colors, borders, without gradient) what 2007 knew
- [x] Validations with messages and lists
- [x] AutoFilter: values, two conditions, top 10; and what 2007 adds: lists of values, dates, colors, icons, dynamic ones
- [x] Tables (Feature11 and 12, List12): columns, header and total rows, their formulas, styles, filters. Of a calculated column the format only says that it is one: its formula is that of most of its cells
- [~] Tables linked to a SharePoint list or a query: the table, without its source
- [x] Sort settings (`SortData`), also by color and icon. `[-]` The older `Sort`, which only fills in the dialog
- [x] Ignored errors
- [x] Outline settings, consolidation kept
- [x] Notes: author, rich text, box, visibility; those longer than a record in BIFF5
- [~] Threaded comments become one note with all answers, with a warning
- [x] Pictures behind a sheet. `[-]` As JPEG, which the format cannot say, with a warning
- [x] Scenarios, custom views, watched cells, web publishing, query tables: kept
- [x] Excel's paired `Pls` printer settings also occur inside custom views (`pfs.xls`). The record checker still
  requires both view markers. Query and pivot refresh records can follow the sheet's code name or window and
  query extensions can follow phonetic settings. Kept with their tables when saving again.
- [x] Pivot tables (`SxView`, `Sxvd`, `SXVI`, `SXVDEx`, `SxIvd`, `SXPI`, `SXDI`, `SXLI`, `SXEx`, `QsiSXTag`, `SXViewEx9`; versions, style, captions, compact fields and filters of `SXAddl`): as xlsx has them. What was changed, and what comes from xlsx, xlsb or the model, is written anew; the rest is put back as it was. A table or a name as the source is written as Excel does it (`DConName`); LibreOffice shows the cells of such a pivot table but drops the table itself, from files of Excel too
- [x] Their data (`SXStreamID`, `SXVS`, `DConRef`, `DConName`, `DConBin`; `SXDB`, `SXFDB`, its items, the rows `SXDBB`): with groups (`SXRng`, `SxIsxoper`), calculated fields and items (`SxFmla`, `SxName`, `SXPair`), also in files with a password
- [r] Pivot tables of Excel 95 (`_SX_DB`), which are written as those of Excel 97
- [x] Formats of parts of a pivot table (`SxFormat`, `SxDXF`, `SxRule`)
- [~] What is selected in a pivot table (`SxSelect`), data from databases, OLAP, several ranges or scenarios (`DbQuery`, `SXTbl`, `SxTbpg`): only put back as it was
- [-] Sparklines, slicers: the format has none, with a warning
- [-] Merges, links, rules, tables on a sheet of macros or a dialog: the format has no records for them there, with a warning

## Drawings (MS-ODRAW, MS-OSHARED)

- [x] Shapes, text boxes, lines, connectors, groups, pictures, WordArt, through `src/core/ole/art` (`office-art.md`); anchors to cells and how they move
- [x] What the old properties cannot say stands as DrawingML beside the shape, as Excel does; only where they do not say all
- [x] Text with fonts and alignment, text linked to a cell, macros, links with tips, whether it is printed
- [-] Whether a drawing can be changed on a protected sheet: the model has no place for it
- [x] SmartArt: as shapes with the diagram beside them. `[~]` From an xls it comes back as a group
- [x] Drawings of BIFF3 to 5 (2.4.181 has only the later ones): lines, rectangles, ovals, arcs, polygons, text boxes, pictures, charts, groups; shadows and round corners; metafiles without what Windows had in front of them in memory `[r]`
- [x] Form controls with all settings, linked cells and lists, those of BIFF5 too; written as such
- [~] ActiveX controls: their picture; `Ctls` is kept, but nothing connects the two after the way through another format
- [x] Embedded documents with data, program and picture; one from an xlsx or xlsb is written as the picture of how it looked last. `[~]` Linked ones by their picture

## Charts (2.2.3)

- [x] On sheets and as sheets of their own, those with data in other workbooks, their last values
- [x] Bar, column, line, area, pie, doughnut, pie of pie, scatter, bubble, radar, surface, stock, 3D and mixed ones, two pairs of axes
- [x] Series with names, categories, values, sizes, order; looks of series and points, markers, smooth lines, error bars, trendlines, up-down bars, drop and high-low lines
- [x] Axes: scale, logarithmic, reversed, dates, crossing, ticks, number formats, display units, titles, grid lines
- [x] Titles, legend, data labels, data table, with rich text, links to cells, places set by hand
- [x] Automatic looks: which color, line and marker a series has when the file says "automatic"
- [x] Shapes inside a chart, pivot charts as charts
- [-] Filters of charts: the format has none. Hidden series are left out; hidden categories are shown again, with a warning
- [x] What 2007 adds that is structure (label contents, layout, shapes of bars, missing series)
- [x] What 2007 adds to the looks: `ShapePropsStream`, `TextPropsStream`, `RichTextStream` (colors of the theme, exact widths, gradients, effects), `CrtMlFrt` (style, perspective, overlay, …). They count only if their checksum is that of the records beside them; how it is made stands in `src/core/ole/chart/checksums.ts`, and gives the sums of Excel's own files, also where the specification is silent
- [x] `StartBlock`, `EndBlock`, `ChartFrtInfo` around all that is newer: `src/core/ole/chart/blocks.ts` puts them where Excel has them, byte for byte in 1,580 of the corpus' 1,582 charts that have some
- [x] What is absent on purpose: no title although there is one series, series and entries of the legend that are not shown
- [-] The looks of the bands of a surface: the format has no place for them, Excel gives them the colors of the theme
- [-] A side wall that looks different from the back wall: both get the look of the back wall
- [-] Rounded corners of the whole chart: the specification does not say where they are, and no file of the corpus has them
- [~] Kinds that are newer (waterfall, tree map, funnel, …): written as the nearest old one, with a warning

## Corpus checks on 2026-12-26

- [~] `test/xls-strict.corpus.ts --ours` on server1 checked 7,605 rewritten workbooks. 7,600 passed, 33 additional
  inputs were refused and none crashed. The five remaining warnings also occur in the originals. Three older files
  (`mpsgoali98.xls` and both `Response_Disposition` examples) have queries without `QsiSXTag` and `DBQueryExt`.
  `xls_pivot.xls` lacks `SXViewEx9` and the raw worksheet in `ofz20904-1.xls` has a scenario without `ScenMan`.
- [x] `test/xls.fuzz.ts --seed 77 --seconds 210` on server2 tried 7,320 damaged workbooks, with 28 refusals,
  1,041 warnings, one slow read and no failures.
- [ ] Run `test/xls.corpus.ts --format xls --shard 1/4…4/4 --twice` again and the same with `--format xlsb`.
