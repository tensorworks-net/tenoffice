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

Of these 975 documents none crashed. One holds no presentation, and two took longer than the comparison allows but come to an end:
`attack_text_s_count.ods` (12 s to a PDF, made to be slow) and `OpenDocument-v1.1.odt` (15 s, the whole standard).

Of 12 million formulas in real workbooks 99.4 % give what the file says. Documents that are opened and saved unchanged lose nothing
that anybody would see, as far as `test/losses.corpus.ts` has looked (300 of each kind).

**Word, Excel and PowerPoint 2021 open what we write** (2026-12-26, on Evan's computer, see "In real Office" in `development.md`): 96 examples in
11 formats; real documents of the corpus, each as it was and after 25 random edits (seeds 7001 to 7004); each kind of edit by itself; and all 60
kinds of charts with one to three series in .pptx, .ppt, .docx, .doc, .xlsx, .xlsb and .xls. Before that they refused every .doc, half of the .xls and
.ppt, and some of each other format but .rtf, .odt and .ods. What they made of the examples is in `test/office`, and the tests hold us to it without them.

**Charts look as in PowerPoint 2021**, compared picture by picture: the kinds since 2016, flat ones, pies of pies (to half a point), 3-D ones (their
corners 3 to 9 points off), surfaces and contours (also their light). Open: the connecting lines of a waterfall are a little darker there.
What they still show otherwise:

- .odp in PowerPoint: of 310 kinds of animations 85 are lost, and text along a path, in columns or upright, which PowerPoint's own .odp loses too.
- .ppt in PowerPoint: text has no glow (`neon`). Letter spacing, capitals and highlighting are lost, for they stand in a part whose checksum we do not know.
- PowerPoint does not draw PICT pictures (`pictures.ppt`), and without a window no table styles of a presentation's own, so those were not compared.
- Not as in PowerPoint yet: text spread over the line, the corners of outlines of bodies, letters filled with a picture.
- Word documents: 1,051 features one by one in .docx, .doc, .rtf and .odt, and 1,318 documents after random edits: Word 2021 opens all of them. In .docx 964 features are what was meant;
  of the other 87 most are kinds of controls that Word does not count and descriptions that it reads but does not report.
- An East Asian font that is missing: PowerPoint 2021 goes by the letters in .pptx (simplified Chinese gets Microsoft YaHei, traditional JhengHei, Japanese Yu Gothic, Korean Malgun Gothic) and by the
  language in .ppt (SimSun, PMingLiU, MS PGothic, Gulim). Ours takes what is alike, so such a line may stand up to 4 pt off (1 of 116 documents).
- .odt from Word: engraved letters, shadows, kerning and some borders are lost on reading. Hebrew that is typed outside of marked text gets no mark yet, and Word goes by marks.

The last complete run of the suite, on 2026-12-26: all 7,986 tests passed; no type errors. Every commit since the repo is on GitHub had such a run.

## Known faults

- Of 20,000 random formulas 178 give something else than Excel 2021 (seed 77, never used for a correction before it was counted; 1,189 more are
  left out for a reason that `excelsWay` in `test/formulas-random.corpus.ts` names). Most are which of two errors comes first. Numbers that differ:
  `ACCRINT` over several periods, `ODDLPRICE`, bonds with dates near 1900, `BINOM.INV` where the sum is exactly the share asked for.
  `RATE` and `XIRR` find a rate in some cases where Excel gives up with `#NUM!`: that is meant.
- Excel opens .xlsx, .xlsb, .xls and .ods with any formula that we write, also with those that it cannot read and those that have the name of an old
  macro function (asked with 1,391 special ones and 5,000 random ones a format). Of the 5,000 it calculates 66 (.xls), 42 (.xlsb) and 140 (.ods)
  otherwise than we do, more than half of those in .ods because it does not accept them. Every function that Excel has is written into .ods under a name that
  both Excel and LibreOffice read (asked for 430 of them). An array that nobody has calculated has zeros in .ods: Excel drops it, or ends, without values.
- ods loses the font of a page's header without a warning (40 of 175 files).
- `LOOKUP` in a range that is not sorted gives something else after rows are deleted: `FUZZ=1 SEED=249`, `src/sheets/formula/rearrange.fuzz.test.ts`.
- A shared document, 50 people writing: the slowest letters take 200 to 600 ms to the others, not 100.

- docx: whether a frame without `w:vAnchor` goes by the text (Microsoft's notes) or the margin (the binary format) is not settled.
- Written odt: styles with the same name twice and names that are too long (`checklist/docx.md`, strict check).
- Pages: pictures on covers and drawings on later pages are placed by estimate (`checklist/iwork.md`). Neither it nor Numbers and EPUB
  are in `tools/fuzz.ts` and `test/hostile` yet.

## Not measured since the last change

- Inserting a row above a million formulas (23 s before; formulas are moved in place now).
- Typing on a slow processor or a phone, zooming, memory of canvases: nothing of the round "how it feels" has begun (`checklist/paint.md`).
- What LibreOffice makes of edited Word documents (`test/word-saved.corpus.ts` never came to its end).
- 30 of 41 conversions from one format to another (`checklist/converted.md`).
- `test/media.browser.ts` in Firefox, on a quiet server.
- `test/merge.fuzz.ts 10000 30001`; the xls corpus by the strict rules (three quarters of it).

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
