# Where it stands

Updated 2026-12-31. This says what works, what is open and what to do next. The details are in
`docs/checklist/*.md` (`[ ]` open, `[~]` partly), the rules for working with several agents in `docs/agents.md`, the tools in
`docs/development.md`.

## What there is

Word documents, spreadsheets, presentations and drawings are read, laid out, drawn, edited (alone and together) and written, without dependencies.

| | read and write | alike to LibreOffice, 0 to 100 (2026-12-26, 100 documents each, before the latest fixes) |
| --- | --- | --- |
| Word | docx, doc, odt, rtf, html, Markdown, text, EPUB; Pages is read | docx 84, doc 87, odt 85, rtf 78 |
| Sheets | xlsx, xlsb, xls, ods, csv, SYLK, DIF, dBase, Excel 2003 XML, html; Numbers, Lotus 1-2-3, Quattro Pro, SocialCalc and prn are read | xlsx 84, xls 77, ods 89 |
| Slides | pptx, ppt, odp; Keynote is recognized, not read (a plan is in `checklist/iwork.md`) | pptx 78, ppt 80, odp 92; pptx against PowerPoint's own thumbnails 0.85 of at most 0.92 |
| Drawings | vsdx, vstx, vssx and those with macros, vdx, vsx, vtx, Excalidraw; vsd, vss, vst are read; Mermaid's flowcharts can be put in | not measured |
| all | PDF, SVG and pictures out; printing; old and new passwords in | |

**Drawings** (`visio`, `ui/visio`; what there is and what is open is in `checklist/visio.md`). Of 351 real files of Visio in the lab 349 open, and come back from vsdx and vdx with
as many pages, shapes and masters; 698 public drawings of Excalidraw come back unchanged. Nothing has been opened in Visio itself, for there is none here: whether it takes our themes and
our stencils is not known. Visio's own stencils are not in here and may not be: the libraries are ours.
What Visio saved in its own drawings is compared with ours by `test/visio.native.ts`: formulas, connectors and their jumps, data graphics, the place of letters and lines in turned,
mixed and vertical text, and 25 drawings for each of Union, Combine, Intersect, Subtract, Join, Fragment, Trim and Offset. All that it compares agrees but five connector angles of exactly 45 degrees, where Visio's
own answer goes either way.

**Against Office 2021 itself**, whose PDFs of real documents are on server1 (`tools/compare/run.ts <word|sheets|slides> --office`, 0 to 100, 2026-12-27)

| | documents | score | by format |
| --- | --- | --- | --- |
| Word | 200 | 95.6 | docx 97, doc 96, rtf 94. All have the right number of pages |
| Sheets | 241 | 93.6 | xlsx 96, xlsb 93, xls 92. All have the right number of pages |
| Slides | 116 | 96.7 | pptx 97, ppt 96. All have the right number of pages |

All 557 scored documents had the expected page count and dimensions. The visual comparison classified
281 as the same and 267 as near. It flagged eight spreadsheets and one presentation. In `PPTX_Group.pptx`, PowerPoint drew
two rotated labels as outlines in its PDF, which kept the text comparison from finding them.
In `Presentation%20Schedu#A7C79.xls`, the Office PDF uses 0.96 pt letters. The usual extractor
missed many of them. An independent extraction with `pdftotext -raw` matched all 18,364 non-space
characters in the TenOffice scene. The score still includes that discrepancy.

The Office comparison now uses the Windows font inventory with lab substitutes. The fourth page
of `forcepoint-3.rtf` now has the right dimensions. The full run scored `tdf91687.doc` at 90.1 and
`forcepoint-105.rtf` at 79.5. Word's outlined watermark and some RTF footer text still differ.
This run included the chart and pattern corrections. It preceded the final changes to Symbol substitution,
Arial wrapping, Word indents and relative sizes, fraction formatting, nested PPT groups and EMF labels.
Eight additional spreadsheets vary with time or random numbers and are excluded.
The last 102 spreadsheets scored 86.6 before anyone examined them. Current scores include cases used to guide fixes.

Of the 975 documents of the first table none crashed. One holds no presentation, and two took longer than the comparison allows but come to an end:
`attack_text_s_count.ods` (12 s to a PDF, made to be slow) and `OpenDocument-v1.1.odt` (15 s, the whole standard).

Of 12 million formulas in real workbooks 99.4 % give what the file says. Documents that are opened and saved unchanged lose nothing
that anybody would see, as far as `test/losses.corpus.ts` has looked (300 of each kind).

**Word, Excel and PowerPoint 2021 open what we write** (2026-12-26, on a Windows computer, see "In real Office" in `development.md`): 96 examples in
11 formats; real documents of the corpus, each as it was and after 25 random edits (seeds 7001 to 7004); each kind of edit by itself; and all 60
kinds of charts with one to three series in .pptx, .ppt, .docx, .doc, .xlsx, .xlsb and .xls. Before that they refused every .doc, half of the .xls and
.ppt, and some of each other format but .rtf, .odt and .ods. What they made of the examples is in `test/office`, and the tests hold us to it without them.

**Charts look as in PowerPoint 2021**, compared picture by picture: the kinds since 2016, flat ones, pies of pies (to half a point), 3-D ones (their
corners 3 to 9 points off), surfaces and contours (also their light). Open: the connecting lines of a waterfall are a little darker there.
What they still show otherwise:

- .odp in PowerPoint: of 310 kinds of animations 85 are lost, and text along a path, in columns or upright, which PowerPoint's own .odp loses too.
- .ppt in PowerPoint: text has no glow (`neon`). Letter spacing, capitals and highlighting are lost, for they stand in a part whose checksum we do not know.
- PowerPoint does not draw PICT pictures (`pictures.ppt`), and without a window no table styles of a presentation's own, so those were not compared picture by picture. With a window it does draw the one that we
  write: `n-own-red.pptx` was opened on 2026-12-26 and its table is orange, as meant. A plain grid in a PDF or picture that PowerPoint made unseen is therefore no fault of the file.
- Open in PowerPoint comparisons are justification on mixed Thai and Latin lines, corners of outlines and letters filled with a picture.
- Word documents: 1,051 features one by one in .docx, .doc, .rtf and .odt, and 1,318 documents after random edits: Word 2021 opens all of them. In .docx 964 features are what was meant;
  of the other 87 most are kinds of controls that Word does not count and descriptions that it reads but does not report.
- An East Asian font that is missing: PowerPoint 2021 goes by the letters in .pptx (simplified Chinese gets Microsoft YaHei, traditional JhengHei, Japanese Yu Gothic, Korean Malgun Gothic) and by the
  language in .ppt (SimSun, PMingLiU, MS PGothic, Gulim). Ours takes what is alike, so such a line may stand up to 4 pt off (1 of 116 documents).
- .odt from Word: engraved letters, shadows, kerning and some borders are lost on reading. Hebrew that is typed outside of marked text gets no mark yet, and Word goes by marks.

Further checks on 2026-12-27

- Word 2021 opened generated DOC, DOT, DOCX and RTF files with two frames and kept both settings for
  suppressing overlap. Flat DOCX also passed a TenOffice round trip.
- Word 2021 retained the body, headers, footers and linked sections after a DOCX round trip with a header named
  `document.xml` in another folder. Saving a DOC with headers, footers or notes also preserves the formatting
  on its final paragraph. A missing page break there had turned 12 pages into 11.
- A bookmark ending after the last paragraph of a content control no longer adds a blank paragraph on save.
  Word 2021 opened, saved and reopened four generated examples in the body and in table cells. Of 145 sampled
  DOCX files, 142 round-tripped unchanged and three required passwords.
- Excel 2021 opened, saved and reopened 22 generated XLSX and XLSB workbooks with slicers or timeline tests.
  A date filter had been written with four bytes for a one-byte flag in XLSB, making Excel reject four cases.
- In 12 generated XLS files Excel 2021 kept the hidden filter buttons separate from the filter criteria.
  With no active criteria, rows hidden by hand stayed hidden. Excel and TenOffice agreed on the formula references
  in 51,589 examples of moving ranges, counting 104 equivalent spellings of whole rows or columns.
- PowerPoint 2021 opened 388 of 388 generated files in three sets after fixes, up from 307. It also opened 12 more
  chart files and 59 chart kinds in both PPT and PPTX. This checks opening and chart structure. Transition playback
  and map charts still need separate tests.
- Of 59 further PPTX files that exercise limits on IDs, sections, guides and page sizes, 32 opened in PowerPoint
  before the fixes and 31 kept every slide. All 59 now open, save and reopen with all slides in order.
  Links to repeated slide IDs go to the first occurrence. A link to a missing slide still has no destination.
- PowerPoint 2021 saved and reopened seven decks with custom shows. Repeated slides now play in order
  in TenOffice, checked with 1,944 combinations of slide order and visibility. In ten more files PowerPoint
  kept distinct themes with the same filename in different folders and the custom XML parts.
- When the main document is in another folder, a custom XML part can occupy its usual path. Word and
  PowerPoint opened generated files after two TenOffice saves. Package checks confirmed that private links
  back to the main document still reached it. Excel reopened 21 generated workbooks with all 33 custom XML
  payloads, and TenOffice kept private links to a worksheet distinct from links to the custom XML.
- The Excel editing run at seed 41 covered 844 workbooks. Four were refused, 23 left out, eight repaired. The remaining
  817 went through 9,474 commands with no crashes, wrong results or failures to save and reopen as XLSX.
  The earlier run had one crash and 18 wrong results. In a second sample at seed 83, 457 files yielded 5,200 commands
  with no failures. Two files were refused, 12 left out and two repaired. Explicit empty rows now carry `hidden: false`
  so undo can restore them.
- Spreadsheet input and undo passed 720 seeds from 9000, including 9115 and 9244. When every row was hidden, a drag
  could fill over a million cells, and moving the pointer could measure a million hidden rows. Spreadsheet input and
  clipboard tests passed in Chromium, Firefox and WebKit. A further 900 seeds from 7,402,270 passed with one
  and two editors. All three browsers completed the typing and editing benchmark on a million cells.

Random sessions on 2026-12-26: 613,688 good ones over 24 files, 11,000 damaged files (one crash, corrected), 10,000 merges, random edits of 598 real files.

Further checks on 2026-12-26

- Excel 2021 agreed with the spill flags and saved results of 60 formulas entered before their function modules had loaded.
  The date and bond fixes agree with 7,849 distinct ACCRINT formulas from Excel.
- The sheet-edge move at seed 3400374 passes alone and in 400 editing sessions in both modes. Pasting a whole row near the
  bottom of a sheet used to exhaust a 2 GB heap. The original workbook now passes under 512 MB, and the last 60 files of
  the sample passed 664 edits with saving and reopening. The whole sample has yet to run again with the memory fix.
- Inserting a row above a million formulas took 720 ms of processor time on server2, the median of three runs of
  `test/formulas.speed.ts 'a row above a million formulas'`. That is still a long pause.
- Word 2021 places frames with no `w:vAnchor` relative to the margin. The printed FILENAME field in `913180.rtf` now
  leaves all 6,897 words on the right line. A deleted cell-end paragraph in `TC-table-rowDND.docx` uses the default spacing.
- The media and Word input checks passed in Chromium, Firefox and WebKit. Of 955 OpenDocument presentations and templates,
  all 954 readable ones kept slide order, comments and replies after editing. PowerPoint itself ignored comments in the generated .odp.
- Two editors reconnected after network loss and server restarts in Chromium, Firefox and WebKit. All three recovered the
  Word document, spreadsheet and presentation in `test/together.browser.ts`.

On 2026-12-31 all 10,325 tests in 803 files passed on server2, and type checking. The browser tests passed 425 checks in Chromium
and 417 each in Firefox and WebKit.

The [historical compatibility suite](interop.md) includes 10,665 paths and tests 20 specific error responses.
The 10,645 readable inputs completed 17,336 save-and-reopen cycles.
On 2026-12-31 its 898 specific cases passed 2,268 checks across import, saving and conversion. All 79 historical documents with
Office 2021 PDF measurements matched the page count and size. The 33 runner tests and ten validator tests passed separately.
The full run applied 17,638 independent checks to 5,811 Word, 3,652 Excel and 1,182 PowerPoint packages. The report
lists three findings that also occurred in the original packages and one empty stock chart verified against Excel 2021.
There were no other findings.

On the Calc-only diagnostic, 817 of 1,169 workbooks returned a successful B3 aggregate at every stage.
The remaining 352 include differences in Excel and Calc behavior, unsupported formulas and calculation errors.
For example, Excel rejected multi-cell arguments to BIN2DEC in an array formula where Calc returned numbers.
The release suite checks that result against generated Excel 2021 examples.

## Remaining Office compatibility work

- **Word**. [tdf#116501](https://bugs.documentfoundation.org/show_bug.cgi?id=116501) goes from two pages to
  three on ODT to DOCX conversion. [tdf#46441](https://bugs.documentfoundation.org/show_bug.cgi?id=46441)
  changes the amount of painted text. Compare the page breaks and list positions before adding visual
  expectations. Linked VML boxes with text in a continuation still have separate stories, and Writer's
  `loext:word-spacing` is only partly supported. See [DOCX](checklist/docx.md).
- **Excel**. `pwpSurveyResults.xls` still has 11 pages, but a paragraph prints on page three instead of four.
  The fallback for a missing Symbol font draws the intended Greek letters. Excel's PDF exposes older Latin
  codes when copying the same text. See [spreadsheet rendering](checklist/sheets-rendering.md).
- **PowerPoint**. In legacy PPT, text marked upright can still turn with a nested group.
  In 29 controls with ordinary text, the maximum position error fell from 25.7 pt to 0.1 pt.
  PowerPoint 2021 opened, saved and reopened all 118 [generated decks](../tools/office/slides.ts).
  See [OfficeArt](checklist/office-art.md).
- **PowerPoint, East Asian text**. With 20 more font families 88 of 9,600 line breaks differ, all of them in DFKai-SB. That font
  was missing where PowerPoint was measured, so its own widths are not known. The other 19 families agree.
- **Visio**. Of 527 drawings and stencils none is drawn differently after saving as VSDX. As VDX 108 are, only in what Visio
  did not have before 2013, and each time with a warning. Offsets of intricate curves and ellipses crossed right beside
  a touching point can differ from Visio. See [Visio](checklist/visio.md).
- **Formula results**. Of 60,000 additional generated formulas, 56,983 matched Excel 2021, 3,719 fell into
  the comparison tool's known categories and 298 still differed outside those categories. Of those 298,
  291 are nested expressions. The seven direct calls involve OFFSET, MATCH, YIELD, SORTBY, GAMMA.INV,
  T.INV and BESSELJ. See [seeds and calculation settings](checklist/formulas.md).
- **Visual comparisons**. The eight spreadsheet flags were `testEXCEL_diagramData.xlsb`, `BYCOL_BYROW.xlsx`,
  `xls_cov2_shapes.xlsb`, `TestIssueI4YCLQ_2.xlsx`, `2002copurlist.xls`, `moduleDBdataAttributes.xls`,
  `TIMSS_to_NCTM_5-8.xls` and `Presentation%20Schedu#A7C79.xls`. The presentation was `PPTX_Group.pptx`.
  Check the rendered page alongside the PDF text, especially when the reference uses outlined glyphs.
- **Historical coverage**. The [release inventory](interop.md#where-the-examples-came-from) identifies
  21 older Word attachments still needing issue-specific assertions. The shared comparisons can miss a
  problem already present on the first read.

## Known faults

- Of 60,000 random formulas tested against Excel 2021 (seeds 21, 77 and 101), 56,334 agree and 3,494 differences have known causes.
  The other differences fell from 290 to 172. Of these, 96 could be reproduced by treating functions missing from Excel 2021
  as unavailable. On another 8,500 formulas (seed 617), 7,993 agree and 489 differences have known causes. The remaining
  differences fell from 38 to 18. Of those, 14 involve unavailable functions and four involve the last digits of numbers in text.
  `RATE` and `XIRR` find a rate in some cases where Excel gives up with `#NUM!`: that is meant.
- Excel opens .xlsx, .xlsb, .xls and .ods with any formula that we write, also with those that it cannot read and those that have the name of an old
  macro function (asked with 1,391 special ones and 5,000 random ones a format). Of the 5,000 it calculates 66 (.xls), 42 (.xlsb) and 140 (.ods)
  otherwise than we do, more than half of those in .ods because it does not accept them. Every function that Excel has is written into .ods under a name that
  both Excel and LibreOffice read (asked for 430 of them). An array that nobody has calculated has zeros in .ods: Excel drops it, or ends, without values.
- A shared document, 50 people writing: the slowest letters take 200 to 600 ms to the others, not 100.
- Of 7,605 rewritten .xls files, 7,600 passed the record checker. Five still lack records that were absent in the
  inputs as well (`checklist/xls.md`). Another 33 were refused. No crashes.

- Pages: pictures on covers and drawings on later pages are placed by estimate (`checklist/iwork.md`). Neither it nor Numbers and EPUB
  are in `tools/fuzz.ts` and `test/hostile` yet.

- Word layout still differs in `forcepoint-3.rtf` (82.7), `tdf91687.doc` (90.1) and `forcepoint-105.rtf` (79.5).
  DejaVu Serif was present on the server and missing on the Office host. The first two files are sensitive to that difference.
- Sheets still differ in `jp.xls` and `cell-justify-distributed.xls`. Column fonts,
  including the XLS last-column marker, now contribute to row heights. `kluwer.xls` rose from 26.1 to 77.1 and prints
  39 pages. The Office host had no A3 paper for `0334-xls.xls` and Excel 2021 lacks the functions in `BYCOL_BYROW.xlsx`.
  On the meeting schedule printed at 10 %, the reference PDF text extractor drops parts of words visible on the page.

- Lost between formats of sheets: in .ods pivot tables of other programs become plain cells (31 files), titles that repeat in print, filters with more than two values; LAMBDA in .xlsb, LET and LAMBDA in .xls;
  queries between .xlsx and .xlsb. All 1,284 single edits (seeds 3 to 6) open in Excel. Of the edited workbooks with the seeds 7005 to 7036 two were refused; the causes are corrected, but those two whole files were not opened again.

## Not measured since the last change

- Zooming and memory on a physical phone. Typing in long documents on a slowed processor is still above the target (`checklist/paint.md`).
- The conversions that are not among the 28 pairs drawn on 2026-12-26, and those to odp and of sheets since their corrections (`checklist/converted.md`).

## Next, in this order

1. The whole suite, the browser scripts and the corpora once, on quiet servers; the faults above.
2. How it feels: the five points in `checklist/paint.md`.
3. Fonts: most of what keeps slides from PowerPoint's pictures is Calibri Light and others that nobody may ship; better stand-ins
   (`tools/fonts/stand-ins.ts`).
4. The missing conversions, then pivot tables of OpenDocument, advanced filter, consolidation, scenarios, forecast sheet, solver.
5. The interface (`ui`): several sheets selected at once, custom shows, a pane that lists what is on a slide,
   and buttons for what the library does already: a formula step by step (`stepsOf`), error checking (`findProblems`), goal seek and data tables.

## The servers

server1 has the whole corpus (47,579 documents) and all references, and a faulty spot in its memory: two pages have to be taken out of use
again after each restart. server2 is faster and has the documents up to 500 KB; since the film has left it (2026-12-26), it has room for the other 2,930
(copy them and `index.json`, then empty `~/.cache/tenoffice/closed-server2` on the computer that has the source).
`tools/reference/service.sh start` goes on making LibreOffice's pictures.
