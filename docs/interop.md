# Historical Office compatibility tests

The regular tests (`./dev test` or `npm test`) run independently. They never load the historical documents.
Run the comprehensive suite explicitly on a release candidate, from the tenoffice directory.

```sh
./dev comprehensive
```

The full run goes through the server1 queue. It uses the lab's files and fonts and makes no requests to bug trackers.
It runs independently of `npm test`, builds and packing. On a provisioned Linux lab with Node 22.18 or newer,
`npm run test:comprehensive` runs the same program. Both commands set `--strict --all-schemas`.
For diagnostics use `npm run test:interop --` followed by the filters and flags below.
The lab root defaults to `~/tenoffice`. Use `LAB` to
change it or `--root` for a single directory containing the five source trees and the 30 release directories.
[Prepare the historical versions](#updating-the-inventory) once on a new lab. Layout checks use the [lab fonts](../tools/lab-fonts.ts)
and the [hyphenation patterns](../tools/fonts/hyphens.ts) installed by the lab's font pack. Package validation
requires the lab's Python environment with lxml and the ECMA-376 schemas under `~/tenoffice/specs/ecma-376/xsd`.

To save a complete JSON report on server1, use a fresh directory. The command prints its name.

```sh
./dev long bash -c 'dir=$(mktemp -d "$HOME/tenoffice/tmp/interop-XXXXXX") && echo "$dir" && node test/interop.corpus.ts --strict --all-schemas --report "$dir/results.json"'
```

A nonzero exit blocks the release. The runner reports missing or altered files, incorrect import or save results,
failed assertions, worker crashes and timeouts. An empty selection is an error. Strict mode also verifies the inventory
sizes and issue corrections against the reviewed revision. Calc's formula comparisons have a separate
diagnostic mode because some workbooks deliberately exercise differences with Excel.

## Finding a regression

```sh
./dev node test/interop.corpus.ts --list --only 'tdf#134455'
./dev node test/interop.corpus.ts --only 'attachment.cgi?id=162579'
./dev node test/interop.corpus.ts --examples --strict --schemas
./dev node test/interop.corpus.ts --attachments --app slides
./dev node test/interop.corpus.ts --references
./dev node test/interop.corpus.ts --only "Apache Calc"
./dev node test/interop.corpus.ts --only 'fc577bf99d46' --list
./dev node test/interop.corpus.ts --only 'LibreOffice Online'
./dev node test/interop.corpus.ts --only 'LibreOffice release' --strict --all-schemas
./dev node test/interop.corpus.ts --only 'libreoffice-7.3.7.2' --attachments
./dev node test/interop.corpus.ts --only '.py#' --strict --schemas
./dev node test/interop.corpus.ts --only '.java#' --strict --all-schemas
./dev node test/interop.corpus.ts --app sheets --format ods --only filesave
./dev small node test/interop.corpus.ts --sample 30 --format rtf
./dev light node --test test/interop/*.spec.ts
./dev light bash -c '"$HOME/tenoffice/venv/bin/python" -I test/interop/schemas.spec.py'
```

- `--list` emits one JSON object per selected file without opening documents. `--report` writes a summary and
  rows in inventory order, including the original file URL, issue links, upstream test location when available,
  matching attachments, specific expectations, planned and actual saves, and any failures.
- Retry the failing inputs with `./dev node test/interop.corpus.ts --strict --failed /path/to/results.json`.
  This matches file paths and hashes against the current inventory, repeats failed optional checks and
  rejects an empty selection. Review the new report, then run the complete release check again.
- `--only` searches filenames, hashes, source collections, upstream tests, issue labels, attachment links, years, tags and case titles by substring.
  Combine it with `--app word|sheets|slides`, `--format`, `--examples` for hand-checked behavior or `--attachments`
  for exact public attachment matches. `--references` selects inputs with Office PDF measurements.
  `--sample N` selects evenly spaced entries after filtering.
- Two workers run by default with a 1 GB Node heap each and a 30 second CPU allowance per document.
  Seven [Calc performance workbooks](https://github.com/SheetJS/libreoffice_test-files/tree/5b50cc20b7b642a32b589e2366ee3a55451ce799/calc/perf)
  and 19 [OpenOffice performance documents](https://github.com/apache/openoffice/tree/085a44c2023a98250ef1ad97f49ab703c89f5773/test/testgui/data/pvt)
  get 90 seconds each. Use `--jobs` to change the worker count or `--timeout` in seconds to set a single limit for every document. The server2 sample lab has files up to 500 KB. A byte-identical
  indexed copy may supply a missing path on that lab. The report names the copy. An explicit `--root` disables this fallback.
  Use server1 for the complete set of examples. One PowerPoint text-fitting example exceeds the server2 cutoff.
- The `.spec.ts` and `.spec.py` files test the runner and validators with generated inputs. They check missing
  and damaged fixtures, markup extensions, changes to cells and misleading cached formula results.

## Coverage and interpretation

The December 2026 inventory has **10,665 paths** with **10,471 distinct file contents** in 32 formats.
Of these paths, 5,104 carry an issue reference, 7,641 point to an upstream C++ test, 352 to a Python test and 63 to a Java test.
The issue and test sets overlap. The Python search added 77 paths and located tests for 275 existing entries.

| Application | Paths | Reopens | Specific cases | Checks across stages | Attachment links |
| --- | ---: | ---: | ---: | ---: | ---: |
| Word | 5,823 | 9,080 | 252 | 619 | 816 |
| Sheets | 3,658 | 6,557 | 318 | 848 | 267 |
| Slides | 1,184 | 1,699 | 326 | 795 | 132 |
| Total | 10,665 | 17,336 | 896 | 2,262 | 1,215 |

Every file is checked against its SHA-256 and opened with TenOffice. Each readable input is saved and reopened in its own
format (XLT uses XLS). Non-OOXML inputs are also saved as DOCX, XLSX or PPTX and reopened. CSV uses full numeric values
to retain times with seconds.

[Twenty inputs](../test/interop/cases.ts) require a specific error class, reason and message. These include
an unclosed paragraph in [forcepoint108](https://github.com/LibreOffice/core/blob/3522c0c1d1b0d1ef3ab59d1e3b5622731611688c/sw/qa/extras/odfimport/odfimport.cxx#L1570),
a corrupt ZIP member in [ofz18563](https://github.com/LibreOffice/core/blob/3522c0c1d1b0d1ef3ab59d1e3b5622731611688c/sw/qa/extras/uiwriter/uiwriter10.cxx#L1596),
an incomplete document labeled as a spreadsheet in 7.2.7.2, five binary fragments without RTF headers, six damaged compound files, one unsupported Word for DOS file
and five BIFF password challenges. The last five are tested without a password. Their companion workbooks
using the built-in password must open. A missing input, a crash or a different error always fails.

[Common comparisons](../test/interop/compare.ts) cover Word body and table text, notes, active headers and
footers, sheet order and names, merged ranges, scalar values, formula locations, slide text and speaker notes.
They also check drawing text, chart series counts, comments and sheet or slide visibility. Extra formulas and
nonempty scalar cells fail the check, except for new cached results in an existing array formula's output range.
Text comparisons normalize Unicode and ignore whitespace and soft breaks.
For 103 macro-capable XML or binary packages, [the project check](../test/interop/projects.ts) verifies
that the main Office part still refers to any VBA project and compares its bytes. It found 37 projects
in 20 Word documents, 16 workbooks and one presentation. This is a preservation check only.

[Formula comparisons](../test/interop/expressions.ts) check parsed expressions when the spelling changes.
They distinguish a changed cell reference, string literal, operator or argument from formatting, case changes in
function names, equivalent ODF function names, explicit default bounds and Excel's whole-table brackets.
For Calc beta functions exported to Excel, the comparison checks the entire generated calculation
independently, including each input, omitted arguments and default bounds.
Generated workbooks verified that Excel 2021 drops the cell address after a deleted sheet's `#REF!` in
XLSX and keeps it in XLS and XLSB. A live reference becoming `#REF!` still fails.
A round trip can miss an issue that already occurred on import, and a matching formula can still give a wrong result.

[Specific cases](../test/interop/cases.ts) assert independently expected behavior on import and after saving.
Cases marked `office` repeat the check on conversion to modern Office XML. This stage still runs in TenOffice.
Some checks use page layout with a fixed clock or force formula recalculation. A case may check many cells or links.
The [archived Calc examples](../test/interop/sheets-releases.ts) repeat specific user actions such as
[undoing a cell merge](https://bugs.documentfoundation.org/show_bug.cgi?id=99386) and
[deleting 1,050 rows](https://bugs.documentfoundation.org/show_bug.cgi?id=91217).
They also verify that [nine protected ranges](https://bugs.documentfoundation.org/show_bug.cgi?id=123877)
survive an XLSX save and that the ODS exporter reports the limitations of its sheet protection.
The runner counts one passed check per case per applicable stage. Use the [Office reference tools](development.md)
for native rendering checks. Treat public files as untrusted data. Never execute macros or open them in desktop apps.

For 79 distinct documents, the runner also compares page counts and dimensions with 226 pages from the lab's
Office 2021 for Windows PDFs. One Writer document occurs under two paths. [office.tsv](../test/interop/office.tsv)
records the input and PDF hashes, PDF date and page sizes in points. These measurements cover 36 Word documents,
17 Excel workbooks and 26 PowerPoint presentations. The comparison uses the recorded clock, a Windows font
profile with lab substitutes, Word's print settings and Excel's available printer paper sizes.
A difference of one point or more in either dimension fails the check. Matching page boxes alone does not
establish visual fidelity. Four [Impress examples](https://github.com/LibreOffice/core/commit/9bfe698bbf02ddf8e91bb5473508768b206c88d9)
also provide PowerPoint overlays. The tests compare rendered letter positions with the ink in the embedded images.

The separate [Office comparison](state.md) examined text and appearance. Of the 79 historical documents,
57 were classified as the same and 21 as near. The damaged RTF `forcepoint-105.rtf` now has the expected
page count and improved column positions. Some footer and metadata text still differs. One workbook, `pagesettings_import_biff12_12.xlsb`, varies with time or random
numbers and was omitted from visual scoring. Its page dimensions were checked at the recorded export time.

### Package validation

`--all-schemas` checks all 10,645 Office XML saves, including templates and macro-enabled formats. The faster
`--schemas` option limits validation to the 895 packages with specific expectations. Two cases share the SORT
workbook. Use `--examples --schemas` to run only the specific cases and expected rejections. Both modes validate
the exact bytes reopened, then delete the staged copies. The validator isolates large packages in smaller batches.
For worksheets larger than 32 MB it checks the complete XML stream against the schema, releasing each
row after checking its references. A schema error triggers the full diagnostic pass. The checks cover XML schemas and relationships,
as well as extra Word and PowerPoint constraints. Select at least one applicable package when using these flags.

New findings fail the run. For files without a specific case, the runner rechecks flagged input packages in
the same format. Only a matching validator, diagnostic and package part with no increase in occurrences can
qualify as `inherited`. Missing reports and validator exceptions fail. The JSON includes inherited findings
so the team can investigate input defects that survive saving. Conversion from another format has no such allowance.

The three inherited findings in the December run were an invalid namespace URI in the custom XML of
[tdf#89927](https://bugs.documentfoundation.org/show_bug.cgi?id=89927) and an empty `cryptAlgorithmSid`
in the Word settings of [tdf#120852](https://bugs.documentfoundation.org/show_bug.cgi?id=120852) and
[tdf#151548](https://bugs.documentfoundation.org/show_bug.cgi?id=151548). All three appeared in the source files.

One [empty chart case](https://github.com/LibreOffice/core/blob/3522c0c1d1b0d1ef3ab59d1e3b5622731611688c/chart2/qa/extras/chart2export3.cxx#L739-L761)
requires five empty plots. The schema requires series for stock charts. [Excel 2021](../tools/office/charts.ps1)
writes an empty stock plot with high-low lines and two axis IDs after deleting its final series. The runner
records this specific diagnostic under `officeExceptions` only after verifying the part and plot structure.
The other checks on that package still run.

When a documented expectation differs from Microsoft Office, the case records which behavior it checks. For
[tdf#162093](https://github.com/LibreOffice/core/blob/3522c0c1d1b0d1ef3ab59d1e3b5622731611688c/sc/qa/unit/subsequent_filters_test4.cxx#L149)
Calc expects an empty string in H15. The file's cached result and an independent Excel 2021 workbook both gave zero.
For [tdf#153255](https://bugs.documentfoundation.org/show_bug.cgi?id=153255), generated examples confirmed that
Word's repair mode keeps the numbering of unmatched footnote references and leaves their text blank.

### Calc formula comparisons

The [upstream function tests](https://github.com/LibreOffice/core/blob/3522c0c1d1b0d1ef3ab59d1e3b5622731611688c/sc/qa/unit/functions_test.cxx#L22-L31)
use B3 of the first sheet to summarize checks in the workbook. The release run clears cached formula and array
results in memory and recalculates all 1,169 workbooks on import and after each save. The JSON report records the
actual B3 values at each stage and counts workbooks returning TRUE or 1 throughout. A lost B3 formula,
failed calculation run or change from success to failure on save blocks a release.
[371 current workbooks](../test/interop/calc-expected.txt) and [438 older versions](../test/interop/calc-release-expected.txt)
have established agreement and must pass from the first read. The aggregate count includes two versions of
`fake_test_file.fods`, which compare blank cells. Both are outside the required set.

The [array cases](../test/interop/sheets-arrays.ts) also check 814 individual Boolean results across 20 workbooks,
including formulas with Calc's infix AND syntax. The [Excel cases](../test/interop/sheets-excel.ts) and
[add-in cases](../test/interop/sheets-addin.ts) record results verified in generated Excel workbooks.
The Unicode tests compare 17 results from current Calc with both [Excel compatibility versions](https://support.microsoft.com/en-us/excel/compatibility-versions)
in Excel 16.0 build 20326. For example, `LEN("A😂B")` gives 4 in Version 1 and 3 in Version 2.
The add-in tests check both the converted formula and the unchanged Excel expression on the original data.
For instance, Calc's matrix `BIN2DEC(G1:G2)` gives 7 and 5 for 111 and 101. Excel returns `#VALUE!`
unless the range is passed as values, as in `BIN2DEC(+G1:G2)`.
For [tdf#165777](https://www.mail-archive.com/libreoffice-bugs%40lists.freedesktop.org/msg1082402.html),
the [forecast tests](../src/sheets/formula/functions/forecast.test.ts) check the two applications' results
on the same monthly observations. The generated XLSX uses Excel's native formula. The
[round-trip tests](../src/sheets/ods/ods.test.ts) also edit that formula to verify that a change supersedes
the original Calc interpretation.
Calc and Excel return different positions for FIND after a character outside the Basic Multilingual Plane.
The [database examples](../test/interop/sheets-database.ts) exercise 12 functions with both the original Calc
regular expressions and an edited Excel wildcard. In the DSUM workbook, the translated formula gives 75 for
`[E,I].*` as in Calc. The same expression used as an ordinary Excel database condition finds no names.
Changing the criterion to `E*` selects Eva and gives 33. All three results are checked again after each save.
Excel treats a tilde literally in criteria without `*` or `?`. The same DSUM example tests a prefix,
an exact match and an escaped wildcard against Excel's results of 75, 33 and 36.
The [EASTERSUNDAY example](../test/interop/sheets-openformula.ts) follows [Calc's year range](https://help.libreoffice.org/latest/en-US/text/scalc/01/func_eastersunday.html).
Excel 2021 without add-ins has no equivalent function.

The same cache clearing applies to the spreadsheet formula examples. It exposed an import error in
[tdf#141495](https://github.com/LibreOffice/core/blob/3522c0c1d1b0d1ef3ab59d1e3b5622731611688c/sc/qa/unit/subsequent_filters_test3.cxx#L792-L801).
The original workbook already held 44926 in L7. The check requires the Excel formula `EOMONTH(L5,12)` and the
recomputed result, so an unrecognized Calc service name cannot pass on the strength of the stored number.
A new Excel 2021 workbook starting at 31 January 2021 reproduced 44255 in B5, 44561 in L5 and 44926 in L7.

Use `./dev node test/interop.corpus.ts --require-calc` to select these workbooks and fail on **any** disagreement
with Calc, including on initial import. This diagnostic intentionally reports differences. Some tests use Basic,
regular expressions, dates before 1900 or conventions that differ from Excel. The aggregate only covers the cells
the author's formula references. A passing B3 cannot establish that every calculation agrees.

The latest run returned TRUE throughout on 811 workbooks. For the other 358 the first result was FALSE
in 247, `#NUM!` in 49, `#VALUE!` in 22, `#N/A` in 16, `#NAME?` in 11, `#REF!` in 6,
`#DIV/0!` in 6 and `#CALC!` in 1.
The workbook-level JSON includes the result for every stage. Review these differences against Excel before
changing formula behavior.

## Optional checks in Microsoft Office

These commands are separate from both test suites. Use WSL with Office 2021 installed, close the relevant Office
application first and use only the generated examples below. Each probe removes its temporary files.

```sh
set -o pipefail
powershell.exe -NoProfile -NonInteractive -Command "$(cat tools/office/word-limits.ps1)"
powershell.exe -NoProfile -NonInteractive -Command "$(cat tools/office/spreadsheetml.ps1)"
powershell.exe -NoProfile -NonInteractive -Command "$(cat tools/office/database.ps1)"
powershell.exe -NoProfile -NonInteractive -Command "$(cat tools/office/complex.ps1)" | ./dev node tools/office/complex.ts
./dev light node tools/office/slides.ts | powershell.exe -NoProfile -NonInteractive -Command "$(cat tools/office/slides.ps1)"
./dev node tools/office/deleted-sheets.ts | powershell.exe -NoProfile -NonInteractive -Command "$(cat tools/office/deleted-sheets.ps1)"
./dev node tools/office/formula-length.ts | powershell.exe -NoProfile -NonInteractive -Command "$(cat tools/office/formula-length.ps1)" | ./dev node tools/office/formula-length.ts --check
./dev node tools/office/cached-strings.ts | powershell.exe -NoProfile -NonInteractive -Command "$(cat tools/office/cached-strings.ps1)" | ./dev node tools/office/cached-strings.ts --check
```

The Word checks exercise content controls, table grids, styles and section columns. Unequal widths require
one entry per column. Omitting a width differs from setting it to zero. The PowerPoint
checks cover binary and XML presentations, including transitions, SmartArt, connector endpoints, embedded workbooks without a preview and
scatter charts converted from OpenDocument. The [Apache benchmark](https://github.com/apache/openoffice/blob/085a44c2023a98250ef1ad97f49ab703c89f5773/test/testgui/source/pvt/gui/Benchmark.java#L280)
has two three-dimensional scatter charts. Office accepts two axes for each. The original ODP retains the third.
Seven generated XML Spreadsheet 2003 files test how Excel handles broken formulas. For
[rhbz#1390776](https://github.com/LibreOffice/core/blob/3522c0c1d1b0d1ef3ab59d1e3b5622731611688c/sc/qa/unit/subsequent_filters_test3.cxx#L1792),
Excel drops an unterminated SUM and retains the cached value 10. Calc completes the formula and calculates 6.
The [XML examples](../test/interop/sheets-xml.ts) also check encoding, filtering and named ranges.
The Excel probes compare deleted-sheet references with native saves and exercise a generated counterpart to
[tdf#139974](https://github.com/LibreOffice/core/blob/3522c0c1d1b0d1ef3ab59d1e3b5622731611688c/sc/qa/uitest/calc_tests3/tdf139974_more_16367_chars_in_cell_edit_mode.py#L19-L47).
Excel cannot calculate expressions beyond [its length limit](https://support.microsoft.com/en-gb/excel/excel-specifications-and-limits).
TenOffice retains the original source in an XLSX cell extension and can display a cached scalar answer in Excel.
The probe checks that recalculation keeps the displayed answer and that editing the cell replaces the original.
It also checks a [65,534-character cell](https://github.com/SheetJS/libreoffice_test-files/commit/5cac1b07defa4ce239e28d9c6f0d7e57e7815672).
Excel sees at most 32,767 UTF-16 units. An XLSX extension stores the entire value. TenOffice uses it only
when the visible text has not changed. Excel can leave the extension in the file after an edit.
The [complex number probe](../tools/office/complex.ts) compares 26 results from an [Apache spreadsheet](../test/interop/sheets-uno.ts)
and 7,200 divisions. Of the divisions, 7,198 coincide with Excel's exact strings. Two results with opposite
signs differ in the last decimal of the imaginary component. The probe checks both values explicitly.
The [binary Excel checks](../tools/office/cached-strings.ts) cover seven formula results in one- and two-byte text,
including emoji split across records by Excel. A deliberately stale number distinguishes the first read from recalculation.
The deleted-sheet probe also opens a generated ODS for [fdo#31741](https://bugs.documentfoundation.org/show_bug.cgi?id=31741).
Excel keeps the stored number when a reference loses just its row or column, and calculates `[.#REF!]` as a formula.

## Where the examples came from

[history.tsv](../test/interop/history.tsv) starts with source URLs and commit IDs. Its data columns are SHA-256,
application, detected format, issue labels, search tags, QA source location and corpus path. For the two
archive sources the final two columns give the date and ID of the last commit touching the path.
Both fields are searchable with `--only`. A dash means absent.
The sources are pinned in [sources.json](../tools/corpus/sources.json).
[releases.tsv](../test/interop/releases.tsv) adds a tag and commit for each of 30 LibreOffice versions from
[3.5.7.2](https://github.com/LibreOffice/core/tree/3215f8976aa1692834cc8fc73f58995637e5e6f1) to
[26.8.4.1](https://github.com/LibreOffice/core/tree/5c56e20be6e87f32decd2f2b2a1193561a2fb49b).
It covers 1,118 older documents whose contents no longer appear in the surveyed QA directories at the pinned
main revision. For identical bytes we keep one path in the last surveyed tag with those bytes. Of these
files, 204 name an issue and 46 match a public bug attachment. The selection includes 649 versions of Calc
function tests. Each report points back to the corresponding revision of the upstream B3 check.

Of the 46 exact matches from release tags, 25 have additional assertions in the [Word](../test/interop/word-releases.ts),
[Sheets](../test/interop/sheets-releases.ts) and [Slides](../test/interop/slides-releases.ts) cases. The other 21
are Word documents with common import, save and conversion checks. To find those that still need a specific
expectation, list the archive and select rows with no examples using `jq`.

```sh
./dev node test/interop.corpus.ts --only 'LibreOffice release' --attachments --list | jq -r 'select(.examples | length == 0) | .file'
```

- The discovery tool scanned 544 C++ and 662 Python QA files at the [LibreOffice revision](https://github.com/LibreOffice/core/tree/3522c0c1d1b0d1ef3ab59d1e3b5622731611688c).
  It matched document references within their module and recognized issue numbers in filenames and test names.
  Public Bugzilla metadata for 3,994 reports supplied dates and search terms from 2010 through 2026.
  Discovery excluded 56 paths marked `encrypted` or `expected-fail` in the corpus index. The five early BIFF
  files that request passwords are unflagged in that index. Directory-based tests also include 220 filter
  inputs and the [Calc function workbooks](https://github.com/LibreOffice/core/tree/3522c0c1d1b0d1ef3ab59d1e3b5622731611688c/sc/qa/unit/data/functions).
- Across both inventories 4,173 issue labels resolve to 4,169 tracker URLs. Some old fdo and tdf numbers refer to the same report.
  An issue label describes upstream attribution. A QA example may be a reduced or adapted reproduction.
  [Reviewed exceptions](../test/interop/origins.ts) record the original commits when names are misleading.
- [attachments.tsv](../test/interop/attachments.tsv) records SHA-256, report number and attachment ID for 1,215 byte-for-byte
  matches across 1,155 public reports and 1,202 distinct files. For example, [tdf#134455](https://bugs.documentfoundation.org/show_bug.cgi?id=134455)
  has [attachment 162579](https://bugs.documentfoundation.org/attachment.cgi?id=162579). The test checks elapsed minutes in TIMEVALUE.
  Matching only considers public attachments of the same size as a fixture, up to 2 MB.
- The [LibreOffice test-files mirror](https://github.com/SheetJS/libreoffice_test-files/tree/5b50cc20b7b642a32b589e2366ee3a55451ce799)
  supplies 293 examples from 2009 to 2014. The [Online archive](https://github.com/LibreOffice/online/tree/d0edfeabbdc969a9a66cf90976a63c2f4403a6d3)
  supplies 55 browser test paths and 27 document tests from 2016 to 2020. A total of 163 commits identify
  the revisions behind these examples. For instance, [fdo#67303](https://bugs.documentfoundation.org/show_bug.cgi?id=67303)
  matches [attachment 82998](https://bugs.documentfoundation.org/attachment.cgi?id=82998).
  The 2014 workbooks and presentations in `ooxml-strict` use Transitional markup. Separate generated
  files cover Strict XML, including preservation of a visible note without duplicate shapes.
- Apache examples include 271 [Calc test documents](https://github.com/apache/openoffice-org/tree/b5b515c1facf4994f92e6f0544459c895bd595e5/assets/sc/testdocs),
  two [array calculation workbooks](https://github.com/apache/openoffice-org/tree/b5b515c1facf4994f92e6f0544459c895bd595e5/assets/specs/calc/compatibility/cac)
  and 64 [Writer filter documents](https://github.com/apache/openoffice/tree/085a44c2023a98250ef1ad97f49ab703c89f5773/main/writerfilter/qa/documents).
  Eight more come from the [Writer OOXML loader](https://github.com/apache/openoffice/blob/085a44c2023a98250ef1ad97f49ab703c89f5773/main/writerfilter/qa/complex/ooxml/LoadDocuments.java#L49-L60)
  and [load and save tests](https://github.com/apache/openoffice/blob/085a44c2023a98250ef1ad97f49ab703c89f5773/main/sw/qa/complex/writer/LoadSaveTest.java#L264).
  A scan of 201 Java test sources located 53 explicit document references. The
  [directory-driven formulas test](https://github.com/apache/openoffice/blob/085a44c2023a98250ef1ad97f49ab703c89f5773/test/testuno/source/fvt/uno/sc/formula/TestFormulaDocs.java#L62)
  covers ten more. The [GUI and UNO suites](https://wiki.openoffice.org/wiki/Testtool)
  supply 65 paths, with four more from [filter detection](https://github.com/apache/openoffice/tree/085a44c2023a98250ef1ad97f49ab703c89f5773/main/filter/qa/complex/filter/detection/typeDetection/documents).
  The [Writer checks](../test/interop/word-uno.ts) follow the original procedures, including inserting page-count and page-number fields.
  The [Calc checks](../test/interop/sheets-uno.ts) read the ordinary worksheet functions in Apache's date workbook
  without running its Basic macros. The [AOO #117989](https://issues.apache.org/ooo/show_bug.cgi?id=117989) sheet in
  [LibreOffice's HOUR workbook](../test/interop/sheets-openformula.ts) supplies 25 more inputs across day zero.
  Additional OpenOffice issues are represented by fixtures preserved in LibreOffice.

## Updating the inventory

The release command never refreshes the inventory. The optional maintainer tools below contact public servers.
Provision a new lab with [the corpus tools](../tools/corpus/README.md) for `libreoffice openoffice openoffice-org sheetjs-libreoffice libreoffice-online` and
rebuild its index. Then provision the release archive once on server1. With all files present this command
verifies their checksums without network access. It refuses to overwrite a changed file.

```sh
./dev long bash -c 'dir=$(mktemp -d "$HOME/tenoffice/tmp/interop-pins-XXXXXX") && echo "$dir" && node test/interop/releases.ts "$dir"'
```

This puts about 188 MB of documents under `~/tenoffice/cache/interop`. Keep that directory and remove the
printed scratch directory after verification. Use `--root` for a combined corpus. The tool fetches Git objects
by ID, reads no working tree and never runs a checkout filter. The release suite itself remains offline.

To update the inventories use a fresh scratch directory for each new revision. Reuse it when resuming
interrupted discovery. The release discovery step reads the pinned main tree from the corpus Git cache.
Review the tag rows in `releases.tsv` first. Keep them in chronological order. Review the newly selected
documents and run the provisioning command again before matching attachments.

```sh
./dev long bash -c 'node test/interop/discover.ts "$HOME/tenoffice/tmp/interop-refresh"'
./dev pull tenoffice/tmp/interop-refresh/history.tsv test/interop/
./dev long bash -c 'node test/interop/releases.ts "$HOME/tenoffice/tmp/interop-refresh" --discover'
./dev pull tenoffice/tmp/interop-refresh/releases.tsv test/interop/
./dev long bash -c 'node test/interop/attachments.ts "$HOME/tenoffice/tmp/interop-refresh/attachments.tsv"'
./dev pull tenoffice/tmp/interop-refresh/attachments.tsv test/interop/
./dev bash -c 'node test/interop/measurements.ts "$HOME/tenoffice/tmp/interop-refresh/office.tsv"'
./dev pull tenoffice/tmp/interop-refresh/office.tsv test/interop/
```

The last two commands extract measurements from the existing lab reference set. No PDFs enter the repository.
Review the TSV differences and update the expected counts in [the release runner](../test/interop.corpus.ts).
When a Calc aggregate starts passing consistently, review its formulas and add the relative path under
`sc/qa/unit/data/functions/` to `calc-expected.txt` or the complete path with tag to `calc-release-expected.txt`.
Never drop a failing expectation without investigating it.
Only use completed runs. Check changed paths and tracker IDs against the original QA source or commit.
Add an expectation to an application module, with a source URL and issue or QA identifier.
For a production fix add a small generated regression beside the code as well.
Run the runner tests and full strict command, then remove the lab scratch directory.
Keep upstream documents, attachment contents and downloaded metadata outside this repository.
