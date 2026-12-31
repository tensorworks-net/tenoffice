# Formulas and calculation

ECMA-376 part 1, 18.17, OpenFormula 1.3 and what Excel does beyond them. `sheets/formula/`. `test/formulas.corpus.ts` calculates the spreadsheets of the corpus again
and compares with the results that Excel or LibreOffice left in them. `test/formulas-edits.corpus.ts` edits them and compares following the edits with
calculating from scratch.

In December 2026 these were 24,283 workbooks (all up to 14 MB that can be read) with 12.07 million formulas: 99.4 % give the result in the file, 0.2 % another
one from the same values, 0.4 % depend on those. Three quarters of the other results are in 20 workbooks. What is behind them: files that were never calculated or
were changed since, by programs or by hand; LibreOffice's own ways (values that are almost equal, regular expressions in criteria, bonds, ETS); old versions of
Excel with fewer right digits; other workbooks that were closed; circles; and the points marked `[~]` and `[-]` below.

## Reading and printing (`tokens.ts`, `parse.ts`, `print.ts`, `ast.ts`)

- [x] Operators with their precedence: `-2^2` is 4, `2^3^2` goes from left to right, percent, intersection by a space, unions, ranges between expressions (`INDEX(…):B5`)
- [x] Cells, whole rows and columns, other sheets, several sheets (`Jan:Dec!A1`), other workbooks, names, errors, arrays, arguments left out
- [x] Calls to deleted functions keep their arguments, including `#REF!(SUM(A1:A2))` in XLS and XLSX.
  Checked against Excel 2021 and the [Calc regression for cool#16026](https://github.com/LibreOffice/core/commit/f806ff98be1f6ee6795c70311502f0cf9d98cf6b).
- [x] A deleted sheet's address (`#REF!$E$59`) survives XLS and XLSB export. Excel 2021 and TenOffice both
  write `#REF!` in XLSX. Checked with [generated workbooks](../../tools/office/deleted-sheets.ps1) and
  [four historical examples](../../test/interop/sheets-deleted.ts).
- [x] Tables: `Table1[[#Totals],[Price]]`, `[@Price]`, columns from one to another, signs behind `'`
- [x] `@` and `#`, LET, LAMBDA, calling what an expression gives (`LAMBDA(x,x+1)(2)`)
- [x] A formula that is read and printed is the same to the letter, white space included. What is wrong is said with its place (`FormulaError`)
- [x] `_xlfn.`, `_xlws.` and `_xlpm.` in front of names are understood. Files are read without them, by the reader
- [x] Calc Analysis calls in XLSX use their Excel ToolPak names. The [EOMONTH workbook](https://github.com/LibreOffice/core/blob/3522c0c1d1b0d1ef3ab59d1e3b5622731611688c/sc/qa/unit/subsequent_filters_test3.cxx#L792-L801) returns 44926 at L7 without cached results
- [x] R1C1, in INDIRECT and ADDRESS
- [x] What Excel cannot read (too few arguments, values where it wants cells, texts over 255 characters) does not get into an .xlsx as it is, for Excel
  refuses the whole file: `readable.ts` splits texts and writes the rest as `_xludf.DUMMYFUNCTION("…")`, which is the formula again when we read it
- [x] A formula containing U+0000 goes into the cell extension. Excel refuses a NUL even as `_x0000_` inside a formula.
  Excel can display a cached scalar through recalculation, and Tenoffice recovers the original formula after Excel saves.
- [~] [tdf#139974](https://bugs.documentfoundation.org/show_bug.cgi?id=139974) has a 17,203-character sum.
  Beyond Excel's 8,192-character limit, TenOffice can recover the source from an XLSX cell extension after an
  [Excel save](../../tools/office/formula-length.ps1). A changed cell formula takes precedence. For unreadable formulas
  with cached finite numbers, Booleans or short text, an IFERROR fallback can retain the displayed result after
  Excel recalculates. It cannot calculate a new answer in Excel. Other programs may discard the extension.
- [x] Sums of thousands of terms, functions within functions far deeper than the 64 of Excel. What is nested too deep to be read is refused as wrong, not a crash
- [x] Names that mean the sheet they are used in (`!$A$1`), and `[0]!Name` for the workbook's where a sheet has one of its own
- [x] Calc workbook ranges such as `.$A$1:.$A$3` follow the calling sheet and respect local overrides.
  The [tdf#113991 test](../../test/interop/sheets-openformula.ts) recalculates both sheets after ODS and XLSX saves.
- [ ] Calc names that refer to a sheet a fixed number of tabs away from the caller
- [x] Formulas typed and shown in German and French (`locales/`, loaded on request): function names, TRUE and FALSE, errors, parts of tables, separators, decimal commas, the
  separators in arrays. English names are understood there as well. For other languages only the separators
- [~] 83 of the 580 German names and 97 of the French ones are from knowledge alone, no document at hand has them: PROGNOSE.ETS*, REGEX*, `.N`/`.P` variants and other late ones;
  also that French arrays have `\` between columns
- [ ] In a formula in another language these stay English: Z1S1 and L1C1, date codes in TEXT (`"JJJJ"`), the words of CELL and INFO, names and descriptions of arguments

## OpenFormula (`openformula.ts`)

- [x] From it and to it: `of:=SUM([.A1:.B2])`, `[$Sheet1.A1]`, `~` and `!`, inline arrays, functions with other names, `oooc:`, `msoxl:`, workbooks by address
- [x] Table references, which it does not have, are written as the places they are now
- [x] OpenDocument dates go from 1 BC to AD 1 without year zero. Calc calendar add-ins count complete
  periods or crossed boundaries and truncate fractional days. [WEEKS](../../test/interop/sheets.ts) includes tdf#145587.
- [x] XLSX uses LET for WEEKS, MONTHS, YEARS, DAYSINMONTH, DAYSINYEAR, WEEKSINYEAR and ISLEAPYEAR.
  Excel 16.0 build 20326 matched 7,766 Calc results in each date system. Restoring the short function
  name requires an [unchanged calculation](../../src/sheets/xlsx/calendar.test.ts).
- [~] Calendar conversion leaves user-defined names, macro workbooks and formulas too long for Excel alone.
  Excel versions without LET cannot recalculate the converted expressions.
- [x] Calc DATE uses 1930 through 2029 for two-digit years. Its Gregorian calendar begins on
  October 15, 1582. DATEVALUE and VALUE also accept Julian date text through October 4.
  [The DATE workbook](../../test/interop/sheets-history.ts) keeps the original Excel answers as separate controls.
- [~] On conversion to XLSX, constant early dates use a 400-year shift. A year or date text computed
  in another cell can still be interpreted differently by Excel.
- [x] Calc TIMEVALUE and VALUE accept `4PM`. For literal times the reader inserts the space Excel needs.
  [The TIMEVALUE workbook](../../test/interop/sheets-history.ts) checks both forms.
- [x] [CONVERT](../../test/interop/sheets.ts) uses each application's own unit names, prefixes and historical
  factors. Excel 2021 and Calc 26.8 supplied separate references for 1,128 unit pairs in both directions and at zero.
- [~] For ODS inputs that differ, the XLSX formula checks both unit names before applying the Calc factor.
  Edited quantities use that factor. Changed or computed names may give Excel's result.
- [x] The old OpenOffice CONVERT exchanges currencies, while OpenFormula CONVERT changes units.
  [tdf#69539 and EUROCONVERT](../../test/interop/sheets.ts) cover the case rules and Calc's rounding.
  Excel 2021 and Calc agreed on 2,704 generated conversions, including invalid codes.
- [~] ODS conversions use LET and XLOOKUP in Excel so they can recalculate without Euro Currency Tools.
  Older Excel versions lack these functions. ODS output restores the native calls if the calculation is unchanged.
- [x] CLEAN removes C0 and C1 controls. Calc also removes DEL and unassigned characters.
  [tdf#97706](../../test/interop/sheets.ts) covers computed strings and array formulas.
- [~] Excel 2021 lacks a Unicode category test. The XLSX conversion removes DEL and up to 32 unassigned
  characters found in a formula's inputs. New unassigned characters after an edit may remain.
  Excel displays empty text in place of the NUL returned by Calc's CHAR(0) and UNICHAR(0).
- [x] Calc ASC and JIS preserve spaces and the Japanese kana width rules. XLSX uses DBCS for JIS and
  an explicit substitution for ASC’s horizontal bar. Excel's own width conversion depends on the locale.
- [x] [Excel Compatibility Version 2](https://support.microsoft.com/en-us/excel/compatibility-versions) counts Unicode code points in
  LEN, MID, REPLACE, FIND and SEARCH. Earlier workbooks keep UTF-16 positions. Calc takes a UTF-16 start
  for FIND and SEARCH and returns a character position. OpenDocument exports select Version 2 for Excel.
  [Tests for both versions](../../test/interop/sheets-excel.ts) include surrogate pairs and combining marks.
  Excel 16.0 build 20326 matched all 924 generated controls. Both the selected version and the
  [warning threshold](https://learn.microsoft.com/en-us/openspecs/office_standards/ms-xlsx/294f537a-8085-415a-82ad-979e2912c316)
  survive XLSX and XLSB saves.
- [x] Calc ADDRESS and INDIRECT use dotted A1 addresses. Literal ranges and sheet prefixes joined to ADDRESS
  also work in XLSX. [tdf#131455 and tdf#141914](../../test/interop/sheets-openformula.ts) cover the saved files.
- [~] INDIRECT can also get a dotted address from another cell in ODS. Excel needs an exclamation mark in that cell.
- [x] Calc exact lookups accept 0 and 1 for FALSE and TRUE. [tdf#100793](../../test/interop/sheets-openformula.ts)
  checks 177 sliding MATCH ranges before and after conversion, including edits to the searched cells.
- [~] For Excel the reader adapts literal lookup keys when it can infer one type for the search range.
  Mixed types and references to a key in another cell can still give different answers.
- [x] Declared and automatically discovered Calc labels resolve to cell references, including intersections
  and labels sharing a spelling with a defined name. [Six workbooks](../../test/interop/sheets-openformula.ts)
  cover recalculation and conversion to XLSX.
- [~] The reader resolves labels at import. It does not infer new labels as the headings change.
- [x] Calc's infix AND and OR are translated to function calls. [Array tests](../../test/interop/sheets-arrays.ts) recalculate the results.
- [x] When a reference loses only its row or column, import the cached answer as Excel does.
  A complete `[.#REF!]` still gives an error formula. Quoted text stays literal.
  Checked with [fdo#31741](https://bugs.documentfoundation.org/show_bug.cgi?id=31741)
  and [generated Excel controls](../../tools/office/deleted-sheets.ps1).
- [x] Old Calc defined names that now look like Excel cells (`VAT20`, `cat1`) get an unambiguous name, even when the definition
  appears after its uses. Explicit cell references keep their meaning. Checked with [tdf#170292](https://bugs.documentfoundation.org/show_bug.cgi?id=170292).
- [x] Empty SUM, PRODUCT, MIN, MAX, COUNT and AVERAGE calls have an explicit argument in Excel. The argument preserves the Calc
  result while keeping omitted arguments in calls like `COUNT(,)`. See [tdf#170565](https://bugs.documentfoundation.org/show_bug.cgi?id=170565).
- [x] SUMPRODUCT in Calc accepts a single blank and counts logical entries. Explicit comparisons and single-cell
  factors keep their values in XLSX. Checked with [tdf#131170 and fdo#36933](../../test/interop/sheets-openformula.ts).
- [~] In XLSX export, a single-cell array entry can preserve whole-range evaluation of selected SUMPRODUCT, CONCAT and TEXTJOIN
  formulas from ODS. [Examples](../../test/interop/sheets-ods-excel.ts) cover IF, IFERROR and TRANSPOSE. More complex nesting may differ.

## Values (`values.ts`, `coerce.ts`, `input.ts`)

- [x] Text to numbers as Excel does it: percent, currency, thousands, fractions, dates and times. Not in ranges, where only numbers count
- [x] Order of values of different kinds, text without regard to case, numbers by their first 15 digits (`0.1+0.2=0.3`)
- [x] A last addition that leaves next to nothing gives 0, in `+`, `-` and SUM
- [x] Errors go through, the first one counting. Those that came later: `#SPILL!`, `#CALC!`, `#BLOCKED!`
- [x] Dates from 1900, with its 29 February, and from 1904
- [x] OpenDocument YEAR, MONTH, DAY, HOUR, MINUTE and SECOND count back before March 1900.
  Calc rounds seconds without carrying them into the minute. [Apache date inputs](../../test/interop/sheets-uno.ts)
  cover years 999, 1899, 1900 and 2001 before and after conversion to XLSX.
- [~] The reader adapts early dates and fractional times for Excel when it can determine the input from a literal,
  a cell or a named cell at import. A computed argument or a later edit can still encounter Excel's calendar limits.
- [~] Dates in text are read in the American order, whatever language the workbook has
- [-] "Transition formula evaluation" of Lotus 1-2-3 (text counts as 0, a blank is equal to a space). Files that ask for it get Excel's usual results

## Compiling (`compile.ts`, `programs.ts`, `operators.ts`, `call.ts`, `signature.ts`, `key.ts`)

- [x] Omitted items in a defined array calculate as zero on import. Excel rejects omitted items, so XLSX writes
  an explicit `#N/A` like Calc. [tdf#170201](../../test/interop/sheets.ts) checks the values on both reads.
- [x] Functions declare what they take. That decides about conversion, single values and arrays, counts of arguments and what is calculated only if it is needed
- [x] Implicit intersection in formulas of before arrays spilled, array formulas, formulas that spill
- [x] FORMULATEXT shows legacy implicit intersections with `@`, fixed arrays with braces, and the formula
  only at the anchor of a dynamic spill. In older Excel formulas, TRANSPOSE and IF conditions inside
  SUMPRODUCT still intersect references. Checked 146 text results and 139 values against generated Excel
  16.0 build 20326 controls, plus [spill and FREQUENCY workbooks](../../test/interop/sheets-cse.ts).
- [x] Formulas filled down share one program, and so do cells that all have the same text
- [x] In formulas that are neither for arrays nor spill, all values of an array count (`COUNT(ABS(FREQUENCY(…)))`), but IF goes one way where a single value is wanted (`SUM(IF(FREQUENCY(…),1)*2)`), and VLOOKUP looks up
  once (`SUM(VLOOKUP(…,{2,3}))`), as in Excel's files
- [x] ROW() and COLUMN() expand over the fixed result range of an array formula. ROW and COLUMN can also return the coordinates
  of a reference in an external workbook without fetching cell data. See [array examples](../../test/interop/sheets-cse.ts).
- [x] ARRAYTOTEXT propagates a single error and prints errors in an array or multi-cell range.
- [x] Whole columns and rows compute with what is in use. An array may have 8 million computed values and 33 million read ones, more is `#NUM!`
- [x] Names: of the workbook and of a sheet, relative ones, names for constants and for lambdas
- [x] Recursion with LAMBDA; too deep gives `#NUM!`
- [x] Other workbooks: the values that the file has of them. In a sheet that was not found the last time (`refreshError`) the others are `#REF!`
- [x] On recalculation in Excel, [COUNTIF and COUNTIFS](https://support.microsoft.com/en-gb/excel/how-to-correct-a-value-error-in-the-countif-countifs-function?nochrome=true),
  [SUMIF and SUMIFS](https://support.microsoft.com/en-gb/excel/how-to-correct-a-value-error-in-the-sumif-sumifs-function), OFFSET,
  COUNTBLANK and database functions return `#VALUE!` for a range in a closed workbook. Scalar criteria, SUM and lookups can
  still use its values. The [forum #258437 regression](../../test/interop/sheets.ts) checks the Excel errors and the counts
  calculated from the same linked cells in the OpenDocument dialect.
- [x] An absent external sheet cache gives `#REF!` for missing cells in XLS, XLSX and XLSB. An empty cache gives blank cells.
  See [the linked worksheet checks](../../src/sheets/xlsx/xlsx.test.ts) with both types of cache.
- [x] What cannot be calculated here (functions in VBA and add-ins, databases, other workbooks that the file has no values of, formulas that cannot be read) keeps the result in the file,
  also if everything is calculated, until something it uses changes
- [-] Functions written in VBA, add-ins, macro sheets: `#NAME?` when they do have to be calculated

## Calculating (`calculation.ts`, `formulas.ts`, `graph.ts`, `schedule.ts`, `circles.ts`)

- [x] What the file has is shown until something changes that a formula depends on, also when functions are loaded. `fullOnLoad` calculates everything
- [x] Excel's [cell and array refresh flags](https://learn.microsoft.com/en-us/dotnet/api/documentformat.openxml.spreadsheet.cellformula)
  survive XLS, XLSX and XLSB saves. On opening a file, `ca` refreshes a single result and `aca` the entire fixed array.
  See the [generated Excel controls](../../src/sheets/xlsx/xlsx.test.ts) with stale cached results and the
  [edit and linked-range checks](../../src/sheets/formula/calculation.test.ts).
- [x] An edit calculates what it reaches, in order. A range is one node of the graph, however many cells it has
- [x] Functions that read on from a range that is too small (`SUMIF(A1:A9,1,B1)`, AVERAGEIF, LOOKUP) follow the cells they read there
- [x] LOOKUP extends a single result cell to the right and a vertical range down. A calculated array that runs out gives `#N/A`.
  Calc's blank search keys, omitted entries in array constants and direct comparisons of a blank result with `""` survive a save (AOO#74245 workbook).
- [x] Branches that are not taken, OFFSET, INDIRECT and ranges found while calculating
- [x] Spilling: `#SPILL!` where something is in the way, and its end when that goes; what spills because of a spill
- [x] The results that a file has of a formula that spills go when the formula does, and it begins anew when something is typed among them (`edit/spills.test.ts`). Operations written by
  hand, not by a command, do not see to that
- [~] If two formulas want the same cells, the one calculated first has them. Excel's order can be another
- [x] Circles: 0, and known in `circular`; or calculated again and again if the workbook says so (`maxIterations`, `maxChange`)
- [~] Circles that do not settle depend on the order in a round, which is by rows here. Excel's may give another number
- [x] What-if tables with one and two inputs, MULTIPLE.OPERATIONS. A table whose input cell was deleted is `#REF!`
- [x] Volatile functions with every edit; those that count hidden rows when rows are hidden or shown
- [~] SUBTOTAL and AGGREGATE take all hidden rows of a sheet for filtered ones while a filter on it leaves out something, also those beside the filter. Excel does on two sheets of
  the one file that shows it, and does not on a third; what decides is not in the file
- [x] Precision as displayed, also with formats from named styles
- [x] Work in slices of some 10 milliseconds, values from before meanwhile. No DOM, and results by value: it runs in a worker as it is
- [x] Functions are loaded before anything is calculated or linked. Until then values stay as they are
- [x] Rows and columns that come or go, names, tables and pivot tables that change (`changes.ts`, `lines.ts`, `rearrange.ts`): formulas, values and the graph are moved where they are, and only
  formulas for which something changed are calculated. Sheets that come, go or move, cells pushed aside and cells moved go the slow way (`moves.ts`): all is set up again, in slices
- [x] What is looked at (`calculation.sight`) is calculated first, and `finish(pause, show)` says when it is there. Both views in `examples/` use it; not yet tried or measured in a browser
- [x] LOOKUP, MATCH and the others in a list that is not sorted halve the whole range, as Excel does, not what is used of the sheet: 2,400 of 2,400 formulas give the same (`FUZZ=1 SEED=249` of
  `rearrange.fuzz.test.ts` failed before)
- [ ] Two people, one inserting rows while the other writes formulas, with both still calculating: no case is known where they end with different values, but there is no test of its own.
  Workbooks that are shared tell the calculation of changed cells without `follows` (`edit/shared.ts`), so there an inserted row goes the slow way
- [x] 100,000 formulas are calculated again in 0.02 to 0.8 seconds, up to 2.5 seconds on a server busy with other work; 48 ms for running totals over 10,000 rows (`SUM($A$1:A1)` filled down)
- [x] FREQUENCY accepts disjoint ranges and visits stored samples without sorting the entire data set.
  [Benchmark](../../test/formulas.speed.ts) edits took 0.05 ms for sparse million-row bins and 3 ms for 100,000 samples.
- [x] COUNT, COUNTA, COUNTBLANK and blank criteria in COUNTIF reuse running column totals. A
  [benchmark](../../test/formulas.speed.ts) with three columns of 10,000 formulas finished in 126 ms
  after editing the first input.
- [x] SUMPRODUCT over columns skips empty stretches and avoids allocating full arrays. An edit in two sparse
  million-row columns took under 1 ms in [the formula benchmark](../../test/formulas.speed.ts).
- [ ] More than one worker for one workbook

## Functions (`functions/`, `numeric/`)

578 of them, besides LET and LAMBDA: all that Excel has, and 53 of LibreOffice's. They are loaded by category when a workbook uses them.

- [x] Any function with any arguments gives a value that a cell can hold, and soon (`functions.fuzz.test.ts`)
- [x] Random formulas against LibreOffice (`test/formulas-random.corpus.ts`, `--seed`, `--function`, `--nested`, `--format ods`): 464 functions with odd arguments. Of 14,000 with seed 2,
  12,754 are the same and 1,130 differ in ways of LibreOffice's that are listed with reasons in `test/own-ways.ts`. 113 more were looked through by groups: Excel's ways, as far as known
- [ ] Of these, 47 that are nested have not been looked through, and other seeds and OpenDocument have not been run since. What was mended because of them has no tests beside the code: database
  functions (only references as the database; without a field only DCOUNT and DCOUNTA), `#NUM!` for endless results of GROWTH, digits of FIXED, DOLLAR and BAHTTEXT, PROPER
- [x] Results of the current Excel: in the 336 small workbooks of ironcalc, made to try out functions, 92,300 of 92,500 are the same. Of the 187 others none is a mistake: a file that
  LibreOffice calculated, dates in the order of another country, columns that almost depend on others, digits of TAN next to its poles, RATE where Excel gives up
- [~] Additional Excel 2021 build 20326 results from 120 synthetic XLSX workbooks. Use
  [the comparison procedure](../development.md) with `--each 500 --errors`. With `--seed 409 --count 20000`,
  18,807 agreed, 1,149 had a listed cause and 44 others differed. With `--seed 920 --count 40000 --nested 0.5`,
  37,176 agreed, 2,570 had a listed cause and 254 others differed. The remaining direct calls are listed
  in [the compatibility notes](../state.md#remaining-office-compatibility-work). These counts include the fixes
  developed with those examples.
- [~] With Excel 2021's saved results, 20,000 formulas each for seeds 21, 77 and 101 (`test/formulas-random.corpus.ts --answers … --each 500 --errors`).
  Of 60,000, 56,334 agree, 3,494 differ for reasons the test lists separately and 172 others still differ (down from 290).
  Of those 172, 161 are nested. Simulating missing Excel 2021 functions reproduced 96 of them, including IFERROR taking its fallback.
  The rest include convergence in RATE, YIELD and GAMMA.INV, error precedence and the last digits of numbers joined to text
- [~] With seed 617 (`--count 8500 --each 500 --errors`), Excel 2021 calculated 17 workbooks. Of 8,500 formulas, 7,993 agree,
  489 differ for listed reasons and 18 others still differ (down from 38). Replacing functions that gave `#NAME?` on their
  own with a missing function inside the nested formulas reproduced 14 of the 18, including `IFERROR(HSTACK(…),…)`.
  The other four differ in the last digit when joining POISSON, GAMMALN.PRECISE times T.DIST.2T, BETA.DIST or NEGBINOMDIST
  to text. Neither sample gained a new unexplained difference
- [x] Tests beside the functions cover long payment schedules, one-coupon yields, error precedence, very large Bessel orders, beta quantiles
  near the limits of Excel's numbers, DATE arguments just below integers, text coercion, R1C1 addresses and comparisons with apostrophes and hyphens
- [x] Excel 2021 rejects a range in a ToolPak argument where it accepts an array of values. An array of OFFSET or INDIRECT
  references gives errors as cell values but SUM can read the references. UNIQUE takes the first valid pair of flags in an array
- [x] On import of Calc matrix formulas, supply direct ranges to ToolPak functions as arrays of values.
  Preserve scalar arguments such as the day-count basis and the number of places in BIN2HEX.
  Pass logical constants as 1 and 0 and distinguish a missing upper limit in ERF from an explicit zero
- [x] Where versions of Excel differ, the current one counts: a text in `AND(1,"x")` is passed over, up to 2013 it was `#VALUE!`
- [x] Logic, information, math, trigonometry, text, dates and times, databases, lookup, engineering
- [x] DATE checks the normalized month before applying the day in both date systems. ADDRESS, XLOOKUP,
  DCOUNT and DCOUNTA distinguish omitted arguments from references to empty cells
- [x] In arrays, AVERAGEA counts text as zero while MINA, MAXA, STDEVA, STDEVPA, VARA and VARPA skip it.
  These functions all count text in cell ranges as zero
- [x] In wildcard mode, literal criteria and exact lookups follow Calc’s tilde escapes, including a
  final tilde. [tdf#171682](https://bugs.documentfoundation.org/show_bug.cgi?id=171682), [tests](../../src/sheets/ods/ods.test.ts)
- [x] MATCH, LOOKUP, VLOOKUP and HLOOKUP skip candidate text longer than 255 code units in Excel.
  Sparse approximate and reverse lookups skip unused blocks and preserve the positions of blanks and ties.
  [Tests](../../src/sheets/formula/functions/lookup.test.ts)
- [x] Excel’s original lookup functions, conditional aggregates and SEARCH limit search keys to 255
  UTF-16 code units. FIND, XMATCH and XLOOKUP accept longer strings. [Tests](../../src/sheets/formula/functions/lookup.test.ts)
- [x] Long wildcard patterns work in XMATCH, XLOOKUP and find-and-replace
  without exhausting the regular expression stack. [Editor tests](../../src/sheets/edit/find.test.ts)
- [x] In Calc files with regular expressions enabled, SEARCH and SEARCHB find the earliest of several
  [literal alternatives](../../test/interop/sheets-history.ts). The Excel formula uses LET and AGGREGATE,
  handles errors in the source cell and updates after edits. The ODS writer restores the original pattern.
  SEARCHB uses Calc’s double-byte counts. Excel with a single-byte default language counts characters.
- [x] In mixed Calc ranges, COUNTIF and two-argument SUMIF apply numeric comparisons to TRUE and FALSE as 1 and 0.
  A numeric COUNTIF key ignores numeric strings. Text keys also count their literal spelling, so `"01"` and
  `"1"` can give different totals. [Tests](../../src/sheets/ods/ods.test.ts)
- [x] Calc's GCD and LCM use zero for an omitted factor. Cell ranges ignore text and blanks,
  while a single cell can supply a numeric string. ROWS and COLUMNS add multiple arguments.
  COUNTBLANK counts each reference in a union, including overlaps. [Tests](../../src/sheets/ods/ods.test.ts)
- [x] Calc's [PERCENTRANK](https://wiki.openoffice.org/wiki/Documentation/How_Tos/Calc%3A_PERCENTRANK_function)
  and its INC and EXC variants round to significant digits. Converted formulas keep the point and precision
  editable in Excel, whose native function truncates decimal places. [Tests](../../src/sheets/ods/ods.test.ts)
- [x] GCD, LCM and MULTINOMIAL report conversion errors before numeric bounds. SERIESSUM checks zero bases
  at each power present. PDURATION takes the two logs separately and uses Excel's rounded growth factor
- [x] [EASTERSUNDAY](https://help.libreoffice.org/latest/en-US/text/scalc/01/func_eastersunday.html) follows Calc's Gregorian range of 1583 through 9956, including negative serials before 1900. The two-digit year boundary is 29/30. Out-of-range years give `#VALUE!`
- [x] INDEX of an entire row or column with one value still gives an array. SUM and COUNT ignore its text
- [x] IMDIV when squaring would overflow or give zero, omitted and empty arguments in IMSUM and IMPRODUCT
- [x] Complex text uses Excel's precision for small components and at powers of ten. The [Apache cases](../../test/interop/sheets-uno.ts) check 26 results against generated controls from Excel 2021
- [~] [7,198 of 7,200 divisions](../../tools/office/complex.ts) match Excel 2021 exactly. Two imaginary components differ in the final digit
- [~] Some complex results still differ in the last digit or at extreme values, including IMEXP of `1000+2i`
- [x] AOO#109200 uses a [named database](https://wiki.openoffice.org/wiki/Documentation/OOo3_User_Guides/Calc_Guide/Associating_a_range_to_a_name)
  as the first argument of DCOUNT and DSUM. Its header is part of the range, written as `Data[#All]` for Excel.
  A literal zero in the field of DCOUNT or DCOUNTA becomes an omitted argument, counting the entire record
- [x] Conditions of databases that are formulas, also with headings used like names (`=Age>14`). `=TRUE` as text is text there, unlike in COUNTIF
- [x] Excel database criteria use wildcards. [Twelve cases](../../test/interop/sheets-database.ts) check the original
  Calc result, an unmodified Excel query and a wildcard edit against [Excel controls](../../tools/office/database.ps1).
  Whole-column queries find the last stored row once per query
- [~] A single database condition in Calc can match an entire word, a prefix, a length or an ASCII character
  class. The translation keeps the cells editable in Excel. General ICU patterns, multiple conditions and
  conditions supplied by a formula are left as ordinary database queries
- [x] SUMIF and AVERAGEIF use the target range even when the criteria refer to an empty sheet.
  Conditional aggregates and COUNTBLANK skip empty stretches. [Whole-sheet tests](../../src/sheets/formula/functions/conditional.test.ts)
  check changes across sheets, overlapping conditions and repeated array values.
- [x] SUMIF and DSUM take tildes literally in criteria without `*` or `?`. MATCH, VLOOKUP and wildcard XMATCH still use them as escapes. Checked 198 criteria results against Excel 2021 and kept [controls](../../tools/office/database.ps1) for both modes
- [x] Arrays: FILTER, SORT, SORTBY, UNIQUE, TAKE, DROP, HSTACK, VSTACK, WRAPROWS, TOCOL, EXPAND, TRIMRANGE, SEQUENCE, RANDARRAY, GROUPBY, PIVOTBY
- [x] Excel 2021 SORT accepts a row or column of keys and one direction or a direction for each. It rejects excess keys, rectangular key arrays and mismatched counts with `#VALUE!`. Checked against Calc's `sort.fods` and generated Excel cases
- [x] [TAKE](https://support.microsoft.com/en-us/excel/functions/take-function) and [DROP](https://support.microsoft.com/en-us/excel/functions/drop-function) accept an empty rows argument for column selection. An absent second argument gives `#VALUE!`, as tested by Calc's `take.fods` and `drop.fods`
- [x] LAMBDA and what goes with it: MAP, REDUCE, SCAN, BYROW, BYCOL, MAKEARRAY. Functions without parentheses count as one (`BYROW(A1:B2,SUM)`)
- [x] Distributions and their inverses to about 12 digits, where Excel has fewer digits as well
- [x] Limits of COMBIN, PERMUT and HYPGEOM.DIST, BETA.DIST at its endpoints, PERCENTRANK on a single number
- [x] [BETA.DIST](https://support.microsoft.com/en-us/excel/functions/beta-dist-function) on a custom interval checks
  zero and one before rescaling in Excel. Calc evaluates the density at the actual endpoints.
  Outside the interval, `BETADIST` clips probabilities while `COM.MICROSOFT.BETA.DIST` returns `#VALUE!`.
  Verified with 99 Excel 16.0 build 20326 and 69 Calc 26.8.4.1 results.
- [x] Tiny beta densities survive intermediate underflow. Calc’s `betadist.fods` A129 and Excel agree on
  about 1.76782549716609E-280. Across 2,318 nonzero normal densities compared with 96-digit reference values,
  the largest relative error was below 1.8E-13.
- [x] For wide ranges above the mean, BINOM.DIST.RANGE subtracts the two upper tails. Subtracting two
  cumulative probabilities rounded to one gave zero for `BINOM.DIST.RANGE(4000,0.5,2316,3317)` instead
  of about 7.8E-24. All 297 checks against Excel 2021 agreed within 3E-12 relative error or gave the same error.
- [~] BINOM.INV returns 1 at the probability of zero successes, in all 104 comparisons with Excel 2021 using
  `BINOM.INV(n,p,BINOM.DIST(0,n,p,TRUE))`. With `(1-p)^n` instead, rounding still changes the result in 15 of 150 cases
  (previously 89). For example, Excel gives 0 at n=3 and p=0.25, here 1. At the median `BINOM.INV(5,0.5,0.5)` gives 2 here and 3 in Excel
- [x] FISHERINV uses the rounded exponential. EFFECT and positive integer powers round at each squaring. All 295 generated
  comparisons against Excel 2021 agreed within the test tolerance, including very small arguments and large exponents
- [x] POWER and `^` take the reciprocal last for negative integer exponents. A denominator below the smallest normal number
  gives `#DIV/0!`, and a negative base with an exponent of magnitude 4,294,967,295 or more gives `#NUM!`.
  All 550 further comparisons with Excel 2021 matched within tolerance, including overflow and underflow
- [~] BINOM.INV compares the midpoint of a symmetric distribution exactly, and scales the rounding allowance to the
  smaller tail. Checking the resulting integers exactly, 18 of 160 cases near the median with an odd number of trials
  through 63 differ from Excel 2021 (previously 49). In 96 further cases 7 differ (previously 31), and in 231 upper-tail
  cases 25 differ (previously 71). One of 225 mixed cases still differs, down from four
- [~] At exactly `p=0.5` and `alpha=0.5`, 42 of the 80 odd trial counts from 1 to 159 still differ. For five trials Excel 2021
  gives `BINOM.DIST(2,5,0.5,TRUE)` as 0.49999999999999989, just below the exact 0.5. The difference moves its quantile up by one
- [~] GAMMALN beside 1 and 2, where it is 0: right to 16 decimals, not to 12 digits
- [x] Regressions with several columns, with or without a constant, columns that depend on others
- [~] For columns that almost depend on others the noise in the last digits is not the same as Excel's
- [~] With rates next to nothing (`FV(1E-15,…)`) the results are right, Excel's are not
- [x] Payments, rates, depreciation, bonds and coupons in all five ways of counting days
- [~] RATE refines the estimate until the balance as well as the change in rate is small. In 716 generated loan cases with
  Excel 2021 answers, 12 now differ beyond the comparison tolerance (previously 228), all by less than 5E-12.
  In a separate 540-case stress test 19 still differ, down from 27. Which three- and five-period loans converge at
  extreme rates remains sensitive to rounding. A further 312 such cases had the same 50 disagreements before and after
- [x] ACCRINT walks through short months in both directions. COUPDAYS, DAYS360 and YEARFRAC account for the different ways Excel counts the end of February 1900
- [x] WORKDAY with zero days and NETWORKDAYS.INTL with one holiday given by itself or in an array, including workbooks with dates from 1904
- [x] SERIESSUM and FVSCHEDULE accept numeric text in a single cell and skip empty cells in ranges
- [x] ODDLPRICE counts the final period as complete if settlement is later than its end. ODDLYIELD returns zero
  when there are no days left. All 5,088 generated US 30/360 prices and yields at and around month ends now
  agree with Excel 2021 to within 1E-12 absolute or relative error, including coupons on February 29
- [~] An earlier report of 99.548 instead of 99.562 for ODDLPRICE with the last coupon on February 29 lacks
  the full inputs. That exact case has not been verified
- [x] [Calc FOURIER](https://help.libreoffice.org/latest/en-US/text/scalc/01/func_fourier.html?DbPAR=CALC)
  processes real and complex inputs in either direction, including prime lengths. The transform also speeds up
  season detection for long Excel forecasts. Tests compare with direct sums and check the return trip at 8,191
  and 16,384 samples
- [x] FORECAST.ETS groups repeated timestamps in one pass and checks for too many gaps before filling any large ones.
  Excel allows 30% missing values in the completed series. Calc uses the supplied sample count and fills every step
  in a gap with the same midpoint. CONFINT sums the variance in constant time for each forecast date
- [x] [tdf#165777](https://www.mail-archive.com/libreoffice-bugs%40lists.freedesktop.org/msg1082402.html) uses
  monthly observations with an eleven-month cycle. Excel 2021 and the tests now give 1461.632054 for the next month,
  0.126 for the level weight and 31 for the first step. Forcing a twelve-month cycle gives 1404.150354.
  [FORECAST.ETS.STAT](https://support.microsoft.com/en-us/excel/functions/forecast-ets-stat-function) uses the
  recent forecast errors, scaled against earlier steps. Forecasts within the series use the fitted model in Excel
  and the supplied samples in Calc
- [x] Calc's [ETS functions](https://www.mail-archive.com/libreoffice%40lists.freedesktop.org/msg158764.html)
  estimate a period from repeated changes, with separate additive and multiplicative models. With the same
  monthly observations, Calc gives 1481.629616. The XLSX writer provides a native editable additive formula
  for Excel, which uses its own calculation. A cell marker restores the Calc function on return while the visible
  expression is unchanged. Excel has no native counterpart for the multiplicative forecast
- [~] In Excel, the initial seasons use a moving average over two full cycles. The automatic period and the smoothing weights
  remain estimates. Excel's weights are chosen from observed combinations by minimizing squared errors here.
  Forecasts, statistics and confidence intervals can differ, particularly on noisy series and outliers
- [x] GETPIVOTDATA (`functions/pivot.ts`): fields and items, grand totals, subtotals, several values, items that are dates or numbers, groups of dates, numbers and items. What the pivot
  table does not show is `#REF!`. It follows edits in the pivot table, in xls too
- [~] GETPIVOTDATA in a pivot table of OpenDocument goes by the cells that are shown, as it is not computed anew. If fields of numbers are among its rows, they are taken for data
- [~] GETPIVOTDATA, not proven by a file of Excel's: an inner item that is in several lines is `#REF!`; hours, minutes and seconds are asked for by their number; groups of numbers by their lower bound
- [x] TEXT with all number formats, TEXTSPLIT, REGEXTEST, REGEXEXTRACT, REGEXREPLACE
- [~] Regular expressions are JavaScript's, not PCRE2: possessive quantifiers and recursion are missing. A bad pattern can take long
- [~] In Calc COUNTIF and single-condition COUNTIFS, `.*`, `.+` and literal words with `(?-i)` and `(?i)` switches
  follow the document's search settings. Other regular expressions still have no general translation.
- [x] Partial-cell COUNTIF distinguishes a text fragment such as `"5"` from the number 5 in mixed columns.
  In a matrix formula COUNTIF and COUNTIFS can test an IF array against a number (AOO#65866).
- [~] CELL("filename") has the title of the document, INFO says what Excel for Windows would
- [-] PHONETIC gives the text itself: the reading is not among the values
- [-] WEBSERVICE, STOCKHISTORY, IMAGE, TRANSLATE, COPILOT, FILTERXML, CALL: `#BLOCKED!`. CUBE functions, RTD, DDE, SQL.REQUEST: `#N/A`. Nothing here asks the outside world

## For editors (`index.ts`, `typing.ts`, `several.ts`, `metadata/`)

- [x] `evaluate` for a formula in no cell: conditional formats, validations, names. Its places move with the cell
- [x] What a cell uses and what uses it (`precedents`, `dependents`), cells that a formula fills (`filled`), cells that changed (`takeChanges`)
- [x] In a half-typed formula: the function and argument at the cursor, what a name could go on with (functions, names, tables, columns), the places to be colored
- [x] On the first edit, formulas that give several values are marked as spilling even before their functions have loaded
- [x] Names, arguments and a few words about each function, without loading the functions. English only
- [x] What users call "Formula Auditing" and "What-If Analysis", as an entry of its own (`analysis/`): what a cell uses and is used by, level by level, also as arrows (`arrowsTo`, `arrowsFrom`, `arrowsOfError`); where an error comes from; a
  formula evaluated step by step (`stepsOf`); goal seek (`seekGoal`); making a data table (`insertDataTable`); error checking with Excel's rules over a whole workbook (`findProblems`)
- [ ] Scenarios, a forecast sheet and a solver (simplex, branch and bound, smooth nonlinear): not begun. They are to be pure functions in `analysis/`, with commands in `edit/`, and
  scenarios need a place in the model and in reading and writing xlsx

## Large workbooks

`tools/bench/large.ts`, processor time on a busy server, highest memory in brackets. The sheet has numbers, dates, texts and, in every fifth cell or so, a formula.

| XML of the sheet | cells | opening | preparing formulas | first screen | a value typed | a row inserted at the top | saving | opens with a heap of |
| --- | --- | --- | --- | --- | --- | --- | --- | --- |
| 10 MB | 200,000 | 1.5 s (155 MB) | 0.5 s | 0.2 s | 20 ms | 1.1 s (230 MB) | 1.2 s (236 MB) | 35 MB |
| 50 MB | 1 million | 2.7 s (223 MB) | 1.4 s | 0.2 s | 20 ms | 3.5 s (395 MB) | 3.8 s (422 MB) | 59 MB |
| 300 MB | 6 million | 14 s (490 MB) | 10 s (822 MB) | 0.3 s | 10 ms | 20 s (1.4 GB) | 29 s (1.3 GB) | 304 MB |

- [x] Sheets are read from the file in pieces, row by row, without a tree of the XML, and written that way. Cells are kept in columns (`grid.ts`), values and the graph in blocks (`cells.ts`)
- [x] Empty stretches of a column need no list of blocks. Recalculating after pasting into rows 771223 and 771224 across all columns
  passed with a 512 MB heap limit (`sheets-editing.corpus.ts`, `16602__Positions.xlsx`, 25 steps from seed 41)
- [~] A row inserted above more than a million formulas took 20 s, as in the table, when all was set up anew. Since then formulas are moved where they are (`rearrange.ts`), and the grid writes
  their texts only when asked. That has not been measured: `./dev light env RUNS=1 node test/formulas.speed.ts`. Before: 22.8 s for all, 5.6 s until what is in sight was right. The aim is 1 s
- [ ] Typing into a cell that 100,000 formulas use, until it is seen in a browser: not measured, the aim is 50 ms. `test/sheets-typing.browser.ts` has the way to do it, but no such formulas
