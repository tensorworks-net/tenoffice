# Where it stands

Paused on 2026-12-26 to stay within the week's budget. This says what works, what is open and what to do next. The details are in
`docs/checklist/*.md` (`[ ]` open, `[~]` partly), the rules for working with several agents in `docs/agents.md`, the tools in
`docs/development.md`.

## What there is

Word documents, spreadsheets and presentations are read, laid out, drawn, edited (alone and together) and written, without dependencies.

| | read and write | alike to LibreOffice, 0 to 100 (2026-12-26, 100 documents each, final code) |
| --- | --- | --- |
| Word | docx, doc, odt, rtf, html, Markdown, text, EPUB; Pages is read | docx 84, doc 87, odt 85, rtf 78 |
| Sheets | xlsx, xlsb, xls, ods, csv, SYLK, DIF, dBase, Excel 2003 XML, html; Numbers is read | xlsx 84, xls 77, ods 89 |
| Slides | pptx, ppt, odp; Keynote is recognized, not read (a plan is in `checklist/iwork.md`) | pptx 78, ppt 80, odp 92; pptx against PowerPoint's own thumbnails 0.85 of at most 0.92 |
| all | PDF, SVG and pictures out; printing; old and new passwords in | |

**Against Office 2021 itself**, whose PDFs of real documents are on server1 (`tools/compare/run.ts <word|sheets|slides> --office`, 0 to 100, 2026-12-26):

| | documents | score | by format |
| --- | --- | --- | --- |
| Word | 200 | 92.4 | docx 95, doc 93, rtf 90 |
| Sheets | 241 | 89.5 | xlsx 92, xlsb 89, xls 87; 97 % have the right number of pages |
| Slides | 116 | 96.2 | pptx 97, ppt 95; all have the right number of pages |

Of the last 102 spreadsheets, which nobody had looked at before they were measured, the score was 86.6: that is what to expect of new ones.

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
- Not as in PowerPoint yet: text spread over the line, the corners of outlines of bodies, letters filled with a picture.
- Word documents: 1,051 features one by one in .docx, .doc, .rtf and .odt, and 1,318 documents after random edits: Word 2021 opens all of them. In .docx 964 features are what was meant;
  of the other 87 most are kinds of controls that Word does not count and descriptions that it reads but does not report.
- An East Asian font that is missing: PowerPoint 2021 goes by the letters in .pptx (simplified Chinese gets Microsoft YaHei, traditional JhengHei, Japanese Yu Gothic, Korean Malgun Gothic) and by the
  language in .ppt (SimSun, PMingLiU, MS PGothic, Gulim). Ours takes what is alike, so such a line may stand up to 4 pt off (1 of 116 documents).
- .odt from Word: engraved letters, shadows, kerning and some borders are lost on reading. Hebrew that is typed outside of marked text gets no mark yet, and Word goes by marks.

Random sessions on 2026-12-26: 613,688 good ones over 24 files, 11,000 damaged files (one crash, corrected), 10,000 merges, random edits of 598 real files.

The last complete run of the suite, on 2026-12-26: all 8,298 tests passed; no type errors. Every push since the repo is on GitHub had such a run, but in that of `c5db60c3` a
process was killed on the busy server and two tests did not run; they passed in the next.

## Known faults

- Of 20,000 random formulas 112 give something else than Excel 2021 (seed 101; 203 before the last corrections, and 8 of the difference are now counted as a known way of Excel). 979 more use functions that Excel
  2021 does not have. Open: `ACCRINT` at the ends of months, dates around February 1900. Of what programs saved in real workbooks 16 results are newly different, all in files of LibreOffice; those looked at follow Excel's `#NUM!`.
  `RATE` and `XIRR` find a rate in some cases where Excel gives up with `#NUM!`: that is meant.
- Excel opens .xlsx, .xlsb, .xls and .ods with any formula that we write, also with those that it cannot read and those that have the name of an old
  macro function (asked with 1,391 special ones and 5,000 random ones a format). Of the 5,000 it calculates 66 (.xls), 42 (.xlsb) and 140 (.ods)
  otherwise than we do, more than half of those in .ods because it does not accept them. Every function that Excel has is written into .ods under a name that
  both Excel and LibreOffice read (asked for 430 of them). An array that nobody has calculated has zeros in .ods: Excel drops it, or ends, without values.
- A range that is pushed to the edge of the sheet is not settled: `FUZZ=1 SEED=3400374`, `src/sheets/edit/commands.fuzz.test.ts`. `UserSView` records come in another order in `pfs.xls`.
- A shared document, 50 people writing: the slowest letters take 200 to 600 ms to the others, not 100.

- docx: whether a frame without `w:vAnchor` goes by the text (Microsoft's notes) or the margin (the binary format) is not settled.
- Pages: pictures on covers and drawings on later pages are placed by estimate (`checklist/iwork.md`). Neither it nor Numbers and EPUB
  are in `tools/fuzz.ts` and `test/hostile` yet.

- Word layout, the worst: `forcepoint-105.rtf` (23 pages for 2), `forcepoint-3.rtf`, `913180.rtf` (a FILENAME field), `0330-doc.doc` (autofit). Two changes wait on the branch
  `open/word-page-bottom` for their measurement: drawings that hang into the bottom margin, and a page break on a full page (`0527-doc.doc` goes from 22 to 89).
- Sheets, the worst: `kluwer.xls` (Korean font), `jp.xls`, `xls_cov_drawings.xlsb`, `xls_cov_features.xlsb`, `cell-justify-distributed.xls`, `0189-xlsx.xlsx`, `7_gradebook_xls.xls` (16 pages for 22). The letters of columns count for the height of rows in Excel: a first try helps one
  workbook and harms seven, so it waits on the branch `open/sheets-column-letters`. Documents for paper that the printer of that Windows computer does not have (A3: `0334-xls.xls`) say nothing, nor do functions newer than Excel 2021 (`BYCOL_BYROW.xlsx`).

- Lost between formats of sheets: in .ods pivot tables of other programs become plain cells (31 files), titles that repeat in print, filters with more than two values; LAMBDA in .xlsb, LET and LAMBDA in .xls;
  queries between .xlsx and .xlsb. All 1,284 single edits (seeds 3 to 6) open in Excel. Of the edited workbooks with the seeds 7005 to 7036 two were refused; the causes are corrected, but those two whole files were not opened again.
- `isForSeveral` is only right once the category of a function is loaded.

## Not measured since the last change

- Inserting a row above a million formulas (23 s before; formulas are moved in place now).
- Typing on a slow processor or a phone, zooming, memory of canvases: nothing of the round "how it feels" has begun (`checklist/paint.md`).
- The conversions that are not among the 28 pairs drawn on 2026-12-26, and those to odp and of sheets since their corrections (`checklist/converted.md`).
- `test/media.browser.ts` in Firefox, on a quiet server.
- The xls corpus by the strict rules (three quarters of it).

## Next, in this order

1. The whole suite, the browser scripts and the corpora once, on quiet servers; the faults above.
2. How it feels: the five points in `checklist/paint.md`.
3. Fonts: most of what keeps slides from PowerPoint's pictures is Calibri Light and others that nobody may ship; better stand-ins
   (`tools/fonts/stand-ins.ts`).
4. The missing conversions, then pivot tables of OpenDocument, advanced filter, consolidation, scenarios, forecast sheet, solver.
5. The interface in the Svelte app: `examples/svelte` and `examples/together` show how the parts go together.

## The servers

server1 has the whole corpus (47,579 documents) and all references, and a faulty spot in its memory: two pages have to be taken out of use
again after each restart. server2 is faster and has the documents up to 500 KB; since the film has left it (2026-12-26), it has room for the other 2,930
(copy them and `index.json`, then empty `~/.cache/tenoffice/closed-server2` on the computer that has the source).
`tools/reference/service.sh start` goes on making LibreOffice's pictures.
