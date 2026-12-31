# Excel's binary workbook (`src/sheets/xlsb/`)

`.xlsb`, after [MS-XLSB]. It is an xlsx whose large parts are records and not XML. So it goes through the same code: `shapes/` has a table that says for each
record which element of SpreadsheetML it is and what its fields are, one table for reading and writing, and `sheets/xlsx` does the rest. What is on
`xlsx.md` therefore holds here too, and this list says what is of the binary parts. Only cells, texts and formulas have code of their own, for speed.

Checked with `test/xls.corpus.ts --format xlsb`: all 252 files of the corpus are read, held against LibreOffice's conversion to xlsx, and written, read again and
compared; what was written is opened by LibreOffice. `test/xls.fuzz.ts --formats xlsb` damages records.

## Records (2.1.4)

- [x] Numbers and lengths of one to four bytes; records that are not known are skipped, or kept with the element they are in
- [x] Records for later versions (`BrtACBegin`, `BrtFRTBegin`): the alternatives this library knows
- [x] Damaged records are left out with a warning, and lists that are longer than their part end there
- [x] Files of the betas of Excel 2007, whose records for sheets and calculation are a little different
- [x] Passwords, as those of xlsx, both ways

## Parts (2.1.7)

- [x] [BrtWbProp](https://learn.microsoft.com/en-us/openspecs/office_file_formats/ms-xlsb/4d7ffab6-6ba7-4825-94f8-a5eb3fedbd22)
  preserves the Excel bit positions for link updates, privacy, backup, pictures and refresh. Both the compact and documented
  forms of BrtWorkBookPr15 keep chart tracking settings. BrtCalcFeature retains the source calculation features.

- [x] Workbook: sheets, windows, names, calculation, protection (both kinds of hash), pivot caches, custom views, functions' groups, smart tags' types
- [x] Worksheets, chart sheets, dialog sheets, macro sheets
- [x] Shared strings with rich and phonetic text
- [x] Styles: all of xlsx's, colors with the value that theme and tint give, differential formats of 2010, table styles
- [x] Tables, single cells mapped to XML
- [x] Notes; threaded comments and people are XML in both
- [x] External links: sheets, names, values, DDE and OLE; paths in formulas by the number of the link
- [x] Pivot tables, their caches and records, with grouped and calculated fields
- [~] Pivot tables on OLAP data: levels, sets, key figures (`BrtBeginPCDHierarchies`, `BrtBeginSXTHs`, …) are not read; in an xlsb the parts stay as they are
- [x] Metadata: dynamic arrays, rich values, properties of cells
- [x] Drawings, charts, diagrams, theme, pictures, VML, controls, properties, custom XML: the same XML as in xlsx
- [x] Macros, printer settings, embedded documents, ActiveX: kept. Macros also go to xlsm and xls and back
- [~] Connections, query tables, web extensions, custom maps, volatile dependencies: kept from xlsb to xlsb. Between xlsb and xlsx they are lost, with a warning,
  for their records are not among the shapes
- [x] Slicers and timelines (`shapes/slicers.ts`): the same model and XML as in xlsx, between both formats too
- [x] Excel 2021 opened, saved and reopened pivot date filters with and without a timeline. The whole-day flag occupies one byte in `BrtSxFilter15` (2.4.831, `wanted.test.ts`)
- [-] Calculation chain, indexes of sheets (`BrtIndexBlock`), revisions, sort maps, signatures: left out, for any change makes them wrong

## Cells (2.2.1)

- [x] All records of values, also the short ones that go on where the last ended (`BrtShort…`), and of formulas with their results
- [x] Rows with height, looks and outline; columns; the spans that the format asks for `[w]`
- [x] Array formulas, dynamic ones, what-if tables, also with deleted inputs
- [x] Shared formulas `[r]`: each cell gets its own
- [x] Phonetic text

## Formulas (2.2.2, 2.5.97)

- [x] All tokens, both ways; the tables are those of xls (`src/sheets/biff/formula`), with 1,048,576 rows, 16,384 columns and 255 arguments
- [x] References to tables (`PtgList`), `#This Row`, columns of a table that is somewhere else in the workbook
- [~] References to tables in other workbooks are read as `#REF!`
- [x] Functions by number, newer ones by name (`_xlfn.`, `_xlws.`), user-defined ones; `LET` and `LAMBDA` with their names
- [x] Names of other workbooks, of the workbook itself (`[0]!name`)
- [x] A formula that cannot be written leaves its value, and a warning: with functions that are the result of others, as `LAMBDA(x,x+1)(A1)`, for nothing says how Excel writes them

## Sheets

- [x] Views, panes, selections, page setup, breaks, headers, protection, scenarios, consolidation, custom views, watched cells, ignored errors
- [x] Conditional formats of 2007 and 2010, validations of both kinds, filters, sorting
- [x] Lists of choices that are too long for a formula (`BrtDValList`)
- [x] Hyperlinks, merged cells, sparklines, tables, backgrounds
- [ ] Protected ranges of more than 8,191 pieces (`BrtRangeProtection14`): no file of the corpus has any
- [~] The filters by rich values of Microsoft 365 (`BrtBeginRichFilters`, …) are skipped
